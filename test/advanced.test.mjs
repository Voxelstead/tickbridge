import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { setImmediate as flush } from 'node:timers/promises'
import { Changes, Journal } from '../src/core.mjs'
import { loadConfig,root } from '../src/config.mjs'
import { loadSuite,junit,runCase } from '../src/suite.mjs'
import { Observer,paperEvents } from '../src/observer.mjs'
import { plain, matching, screen, Screens, unique } from '../src/menu.mjs'
import { Metrics } from '../src/catalog.mjs'
import { action, authorize, scenarioStep } from '../src/contracts.mjs'
import { scenario } from '../src/scenario.mjs'
import { connect } from './client.mjs'
import { diagnose } from '../src/diagnostics.mjs'

test('change waiters handle events during an async check and remove all listeners',async()=>{
  const changes=new Changes()
  let reads=0,release
  const started=Promise.withResolvers()
  const pending=changes.wait(async()=>{
    if(++reads===1){
      started.resolve()
      await new Promise(done=>{release=done})
      return false
    }
    return 'ready'
  },500)
  await started.promise
  for(let i=0;i<100;i++)changes.notify()
  release()
  assert.equal(await pending,'ready')
  assert.equal(reads,2)
  assert.equal(changes.listeners.size,0)
})

test('idle waits make a single read and cancellation interrupts a stalled read',async()=>{
  const changes=new Changes()
  let count=0
  await assert.rejects(changes.wait(()=>{count++;return false},100),{code:'CONDITION_TIMEOUT'})
  assert.equal(count,1)
  const abort=new AbortController()
  let cancelled=false
  const stalled=changes.wait(signal=>{
    signal.addEventListener('abort',()=>{cancelled=true})
    return new Promise(()=>{})
  },5000,abort.signal)
  await flush()
  abort.abort()
  await assert.rejects(stalled,{code:'CANCELLED'})
  assert.ok(cancelled)
  assert.equal(changes.listeners.size,0)
})

test('observer merges duplicate cells without sharing stale results with later reads',async()=>{
  const packets=[]
  const reader=new Observer(data=>packets.shift().resolve(data.toString('ascii').split(' ')))
  const packet=Promise.withResolvers()
  packets.push(packet)
  const a=reader.read([[1,2,3],[2,2,3],[1,2,3]]),b=reader.read([[2,2,3]])
  const [nonce,...rest]=await packet.promise
  assert.deepEqual(rest,['b','1','2','3','2','2','3'])
  const next=Promise.withResolvers()
  packets.push(next)
  const later=reader.read([[2,2,3]])
  reader.receive({nonce:'wrong',blocks:[]})
  reader.receive({nonce,blocks:['minecraft:stone','minecraft:dirt']})
  assert.deepEqual((await a).blocks,['minecraft:stone','minecraft:dirt','minecraft:stone'])
  assert.equal((await b).block,'minecraft:dirt')
  const [n]=await next.promise
  assert.notEqual(n,nonce)
  reader.receive({nonce:n,block:'minecraft:air'})
  assert.equal((await later).block,'minecraft:air')
  assert.deepEqual(reader.stats,{requests:3,packets:2,merged:1,retries:0})
  reader.close()
})

test('one aborted observer client cannot cancel another and disconnect releases remaining requests',async()=>{
  const sent=Promise.withResolvers()
  const reader=new Observer(data=>sent.resolve(data.toString('ascii')))
  const c=new AbortController()
  const a=reader.read([],c.signal),b=reader.read()
  const nonce=await sent.promise
  c.abort()
  await assert.rejects(a,{code:'CANCELLED'})
  reader.receive({nonce,tick:7})
  assert.equal((await b).tick,7)
  const pending=reader.read()
  reader.close()
  await assert.rejects(pending,{code:'DISCONNECTED'})
  assert.equal(reader.active,null)
})

test('the observer validates the number of blocks and splits batches above 32 cells',async()=>{
  const reader=new Observer(buffer=>{
    const [nonce]=buffer.toString('ascii').split(' ')
    reader.receive({nonce,blocks:[],block:'minecraft:air'})
  })
  const a=reader.read(Array.from({length:32},(_,i)=>[i,0,0]))
  const b=reader.read([[33,0,0]])
  await assert.rejects(a,{code:'INVALID_OBSERVATION'})
  assert.equal((await b).block,'minecraft:air')
  assert.equal(reader.stats.packets,2)
  reader.close()
})

test('an oversized observer reply fails closed and the next read can be narrower',async()=>{
  const flags=[]
  const reader=new Observer(buffer=>{
    const [nonce,mask]=buffer.toString('ascii').split(' ')
    flags.push(mask)
    reader.receive({nonce,select:1,overflow:flags.length===1})
  })
  await assert.rejects(reader.read([]),{code:'OBSERVER_LIMIT'})
  assert.equal((await reader.read([],undefined,1)).overflow,false)
  assert.deepEqual(flags,[undefined,'s1'])
  reader.close()
})

test('Paper event cursors detect gaps, reconnects and restarts',()=>{
  const mark={session:'a',generation:'g',after:4}
  const snapshot={events:[{seq:4},{seq:6}],paperMarker:{...mark,after:8},droppedThrough:3}
  assert.deepEqual(paperEvents(snapshot,mark),[{seq:6}])
  for(const bad of [{session:'x'},{generation:'other'},{after:9}])
    assert.throws(()=>paperEvents(snapshot,{...mark,...bad}),{code:'STALE_CURSOR'})
  assert.throws(()=>paperEvents(snapshot,{...mark,after:2}),{code:'TRACE_GAP'})
})

test('menu locators read bounded NBT text, exclude player inventory, and require an unambiguous target',()=>{
  assert.equal(plain({type:'compound',value:{text:{type:'string',value:'Shop'}}}),'Shop')
  const stack=slot=>({slot,name:'stone',count:2,customName:'{"text":"Buy"}',customLore:[{text:'Price 3'}]})
  const w={id:5,inventoryStart:3,title:{text:'Daily',extra:[{text:' shop'}]},slots:[stack(0),null,stack(2),stack(3)]}
  const current=screen(w,'ref')
  const q={title:'Daily shop',item:'stone',display:'Buy',lore:'Price',count:2}
  assert.equal(matching(current,q).length,2)
  assert.throws(()=>unique(matching(current,q)),{code:'AMBIGUOUS_ITEM'})
  assert.equal(unique(matching(current,{...q,nth:1})).slot,2)
  assert.equal(matching(current,{...q,slot:3}).length,0)
  const past=new Screens()
  for(let i=0;i<20;i++){past.record(w,'a'+i,false);past.record(w,'b'+i,true)}
  assert.equal(past.history.length,12)
  assert.ok(past.history.every(row=>row.closed))
})

test('new inventory actions stay behind owner permissions and strict input validation',()=>{
  for(const op of ['transfer','open_container']){
    for(const allow of [[],['inventory'],['interact']])
      assert.throws(()=>authorize({allow},{op}),{code:'NOT_ALLOWED'})
  }
  for(const a of [{op:'select',selector:{},ref:'x'},{op:'transfer',count:-1},
    {op:'build',blocks:[]},{op:'use',expected:'stone',ms:40000}])
    assert.equal(action.safeParse(a).success,false)
})

test('parallel groups preflight all lanes, drain started steps and never start a failed successor',async()=>{
  const cfg=loadConfig()
  const ran=[]
  const users=['LabAlice','LabBob'].map(name=>({name,connected:true,journal:new Journal(),
    state:()=>({inventory:[]}),act:async a=>{
      ran.push(name)
      if(name==='LabBob')throw Error('rejected')
      await flush()
      return {state:{menu:null},action:a.op}
    }}))
  const get=n=>users.find(u=>u.name===n)
  const group=users.map(({name})=>scenarioStep.parse({player:name,together:'g',action:{op:'home'}}))
  await assert.rejects(scenario(cfg,get,[group[0],group[0]]),{code:'DUPLICATE_LANE'})
  await assert.rejects(scenario(cfg,get,[...group,{player:'LabAlice',expect:{op:'elapsed_ticks',count:1}}]),
    {code:'MISSING_CHECKPOINT'})
  assert.equal(ran.length,0)
  await assert.rejects(scenario(cfg,get,[...group,{player:'LabAlice',action:{op:'home'}}]),e=>
    e.code==='STEP_FAILED' && e.detail.index===1 && e.detail.done.length===1)
  assert.deepEqual(ran,['LabAlice','LabBob'])
  assert.ok(users.every(p=>!p.plan))
})

test('metrics keep bounded samples without request bodies',()=>{
  const m=new Metrics()
  for(let i=1;i<=200;i++)m.record('status',i,400,false,false)
  const info=m.summary().tools.mc_status
  assert.equal(info.calls,200)
  assert.equal(info.p50Ms,136)
  assert.equal(info.meanBytes,400)
  assert.equal(m.rows.get('status').samples.length,128)
})

test('filtered reads skip irrelevant rows, wake immediately and preserve pagination',async()=>{
  const log=new Journal(3)
  const pending=log.read({...log.mark(),waitMs:1200,limit:1},e=>e.kind==='click')
  log.append('health')
  log.append('click')
  log.append('click')
  const page=await pending
  assert.equal(page.cursor,2)
  assert.equal(page.more,true)
  assert.equal(log.updates.listeners.size,0)
  const expired=await log.read({...log.mark(),waitMs:10})
  assert.equal(expired.events.length,0)
  const waiting=log.read({...log.mark(),waitMs:500})
  log.reset()
  await assert.rejects(waiting,{code:'STALE_CURSOR'})
})

test('diagnostics group traces, report the cause and exclude previous boots',()=>{
  const log=new Journal()
  log.append('error',{text:'old',boot:1})
  for(const text of ['[12:00:00 ERROR]: Shop failed','java.lang.IllegalArgumentException',
    ' at sample.Shop.onEnable(Shop.java:6)','Caused by: java.io.IOException: missing file'])
    log.append('error',{text,boot:2})
  const result=diagnose({log,boots:2,cfg:{plugins:[]}},{limit:3})
  assert.equal(result.totalIncidents,1)
  assert.equal(result.incidents[0].applicationFrame,'sample.Shop.onEnable(Shop.java:6)')
  assert.match(result.incidents[0].cause,/missing file/)
})

test('operator cases are profile-specific, local only and checked before any launch',async()=>{
  const file=join(root,'examples','suite.json')
  for(const id of ['261','263']){
    const cfg=loadConfig(id)
    const suite=loadSuite(cfg,file)
    assert.equal(suite.cases[0].steps[2].expect.selector.item,cfg.item)
    assert.throws(()=>loadSuite({...cfg,managed:false},file),{code:'NOT_MANAGED'})
    assert.throws(()=>loadSuite({...cfg,commands:[]},file),{code:'NOT_ALLOWED'})
    await assert.rejects(runCase({id:'missing',suite,cfg}),{code:'UNKNOWN_CASE'})
  }
  const xml=junit([{profile:'263',results:[{id:'one',passed:false,error:'a<b',message:'bad & worse',totalMs:15}]}])
  assert.match(xml,/failures="1"/)
  assert.match(xml,/a&lt;b/)
  assert.match(xml,/bad &amp; worse/)
})

test('compact catalog is smaller and still enforces the full runtime contract',async()=>{
  const full=await connect()
  let original
  try{original=await full.client.listTools()}finally{await full.client.close()}
  const {client,call}=await connect('--compact')
  try{
    const compact=await client.listTools()
    assert.deepEqual(compact.tools.map(t=>t.name),original.tools.map(t=>t.name))
    assert.ok(JSON.stringify(compact).length<JSON.stringify(original).length*.6)
    const details=await call('describe',{kind:'action',op:'transfer'})
    assert.ok(details.schema.required.includes('ref'))
    await call('act',{player:'LabAlice',action:{op:'transfer'}},'INVALID_ARGUMENTS')
    await call('scenario',{steps:[{player:'LabAlice',action:{op:'chat',text:'/unknown'}}]},'INVALID_ARGUMENTS')
    const metrics=await call('metrics')
    assert.equal(metrics.tools.mc_act.errors,1)
  }finally{await client.close()}
})
