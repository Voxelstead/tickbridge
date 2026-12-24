// Real isolated Paper run, including lifecycle, pinned third-party deployment
// and actual plugin side effects. Run after operator EULA consent + preparation.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs,root } from '../src/config.mjs'
import { sha } from '../src/core.mjs'
import { stage } from '../tools/native-prepare.mjs'
import { connectNative,executable } from './client.mjs'
import { digest,java,scratch } from '../src/fixtures.mjs'
import { compileProbe } from '../src/platforms.mjs'

const id=process.argv[2]??'263'
const args=['--profile',id]
const cfg=parseArgs(args,{native:true}), item=cfg.item, player=cfg.players[0]
const project=process.argv.includes('--project')
const studio=process.argv.includes('--studio')
if(studio)args.push('--studio','--static-plot')
if(project){
  const file=join(cfg.home,'bin','LabShop.jar')
  const config=join(mkdtempSync(join(root,'runtime','plugin-')),'project.json')
  const deps=join(cfg.home,'libraries')
  const cp=readdirSync(deps,{recursive:true}).filter(x=>x.endsWith('.jar')).sort().map(x=>join(deps,x)).join(delimiter)
  const jar=compileProbe({dir:dirname(config),jdk:java(25)},cp,'diagnostics','plugins')
  writeFileSync(config,JSON.stringify({shop:false,plugins:[{name:'LabShop',file,sha256:sha(readFileSync(file))},
    {name:'TickbridgeDiagnostics',file:jar,sha256:digest(jar)}],commands:['/labshop','/labbalance','/labdiagnose']}))
  args.push('--project',config)
}
const path=stage(args)
const {client,call}=await connectNative('--lab',path)
const steps=cfg.players.map(player=>({player,together:'ready',expect:{op:'paper_plugin',plugin:'LabShop'}}))
const checks=[]
function pass(s){checks.push(s);console.log('PASS',s)}
try{
  assert.equal((await call('status')).lab.phase,'stopped')
  assert.equal((await client.listTools()).tools.some(t=>t.name==='mc_purchase'),!project)
  await call('session',{player,op:'join'},'LAB_NOT_READY')
  const unexpected=join(dirname(path),'plugins','unlisted.JAR')
  const properties=join(dirname(path),'server.properties')
  const original=readFileSync(properties)
  writeFileSync(unexpected,'invalid fixture',{flag:'wx'})
  try { await call('lab',{op:'start'},'UNEXPECTED_PLUGIN') }
  finally { unlinkSync(unexpected) }
  try {
    writeFileSync(properties,'# modified after staging\n')
    await call('lab',{op:'start'},'HASH_MISMATCH')
  } finally { writeFileSync(properties,original) }
  assert.equal((await call('status')).lab.phase,'stopped')
  assert.equal(existsSync(join(cfg.home,'owner.lock')),false)
  pass('rejected extra plugin and changed configuration before JVM spawn, released ownership')
  const {lab}=await call('lab',{op:'start'})
  assert.equal(lab.phase,'ready')
  assert.equal(lab.boot,1)
  assert.ok(lab.plugins.includes(project?'project-0':'LabShop'))
  assert.equal((await call('lab',{op:'start'})).lab.boot,1)
  const other=await connectNative('--lab',path)
  try {
    await other.call('lab',{op:'start'},'PROFILE_BUSY')
    assert.equal((await other.call('status')).lab.phase,'stopped')
  }finally{await other.client.close()}
  assert.ok((await call('logs',{after:0,limit:2})).more)
  const found=await call('logs',{contains:'observer_ready'})
  assert.ok(found.lines.length>0&&found.lines.every(l=>l.text.includes('OBSERVER_READY')))
  const diag=await call('logs',{diagnose:true})
  assert.equal(diag.boot,lab.boot)
  assert.equal(diag.pinnedJars.Observer,digest(join(cfg.home,'bin','Observer.jar')))
  assert.equal(diag.incidents.length,0,JSON.stringify(diag.incidents))
  pass('owned Paper run, readiness, coexisting profile lock and paginated logs')
  const bad=await call('scenario',{join:true,steps:[...steps,{player,action:{op:'command',text:'/not-granted'}}]},'NOT_ALLOWED')
  assert.equal(bad.step,2)
  assert.ok((await call('status')).players.every(p=>!p.connected))
  const team=await call('scenario',{join:true,steps})
  assert.equal(team.completed,2)
  assert.deepEqual(team.steps,['paper','paper'])
  pass('preflight before join and independent proof for both players')
  if(project){
    for(let i=0;i<2;i++){
      const sent=await call('act',{player,action:{op:'command',text:'/labdiagnose'}})
      assert.equal(sent.effect.status,'unconfirmed')
    }
    let rows
    for(let i=0;i<50;i++){
      rows=(await call('logs',{diagnose:true,after:diag.cursor,contains:'Invalid widget size'})).incidents
      if(rows[0]?.count===2)break
      await sleep(100)
    }
    assert.equal(rows.length,1,JSON.stringify(rows))
    assert.equal(rows[0].count,2)
    assert.match(rows[0].cause,/IllegalArgumentException: Invalid widget size/)
    assert.match(rows[0].frame,/Probe\.onCommand\(Probe\.java:\d+\)/)
    const raw=await call('logs',{after:diag.cursor,limit:64})
    assert(raw.lines.some(v=>v.text==='[sensitive log line withheld]'))
    assert(!JSON.stringify(raw).includes('synthetic-redaction-canary'))
    pass('real Paper command exceptions grouped with root cause, source frame and synthetic token redaction')
  }
  const region=await call('survey',{player,size:[3,3,3],waitMs:7000})
  assert.equal(region.unknown,0)
  if(studio){
    const [x,y,z]=(await call('snapshot',{player,include:['pose']})).pose.server.map(Math.floor)
    // Both spawns are random. Prove a blocked edit fails, then build
    // on the side away from the second player, still in Observer range.
    const unsafe=await call('model',{player,live:true,waitMs:3500,origin:[x,y+1,z],size:[1,1,1],
      pieces:[{from:[0,0,0],block:'stone'}]})
    await call('construct',{player,ref:unsafe.ref,op:'apply'},'PLAYER_IN_CELL')
    const other=await call('snapshot',{player:cfg.players[1],include:['pose']})
    const origin=[x+(other.pose.server[0]>x+0.5?-6:3),y+1,z]
    const survey=await call('survey',{player,origin,size:[4,3,4],waitMs:7000})
    assert.equal(survey.unknown,0)
    const plan=await call('model',{player,ref:survey.ref,pieces:[
      {from:[0,0,0],to:[3,2,3],shape:'shell',block:'stone'},
      {from:[0,1,1],to:[3,1,1],shape:'line',block:'oak_log[axis=x]'}
    ]})
    assert.equal(plan.source,'simulation')
    assert.equal(plan.plan.diff.missing,46)
    assert.equal(plan.plan.outsideStudioPalette,0)
    const preview=await call('view',{player,ref:plan.ref,mode:'iso'})
    assert.equal(preview.render.clientPixels,false)
    const attempt={player,ref:plan.ref,op:'apply',requestId:'place'}
    const result=await call('construct',attempt)
    assert.equal(result.verified,46)
    assert.equal(result.changed,46)
    assert.equal(result.synced,true)
    assert.equal((await call('construct',attempt)).replayed,true)
    await call('construct',{player,ref:plan.ref,op:'apply'},'STALE_EDIT')
    const built=await call('compare',{player,ref:plan.ref})
    assert.equal(built.equal,true)
    assert.deepEqual(built.sources,['simulation','client'])
    const evidence=await call('snapshot',{player,include:['blocks'],blocks:[origin,[origin[0],y+2,z+1]]})
    assert.equal(evidence.blocks[0].server,'minecraft:stone')
    assert.equal(evidence.blocks[1].server,'minecraft:oak_log')
    assert.equal((await call('construct',{player,ref:plan.ref,op:'undo'})).changed,46)
    assert.equal((await call('compare',{player,ref:survey.ref})).equal,true)
    pass('signed Studio apply, stale preview and replay checks, independent verification and undo')
  }
  await call('act',{player,action:{op:'command',text:'/labshop'},expect:{op:'menu',item,slot:4}})
  await call('wait',{player,expect:{op:'menu',item}},'AMBIGUOUS_MENU_ITEM')
  await call('wait',{player,expect:{op:'menu',item,slot:4,title:'Wrong shop'},timeoutMs:100},'TIMEOUT')
  const {ref}=await call('observe',{player,fields:['menu']})
  assert.ok(ref)
  const purchaseProof={op:'paper_all',checks:[
    {op:'paper_event',action:'click',target:'4:LEFT',cancelled:true},
    {op:'paper_inventory',item,count:4}
  ]}
  const checkout={player,requestId:'checkout',action:{op:'click',ref,slot:4,expected:item},
    expect:purchaseProof}
  const checked=await call('act',checkout)
  assert.equal(checked.effect.status,'serverObserved')
  const [click,amount]=checked.condition.observed
  assert.equal(click.target,'4:LEFT')
  assert.equal(click.cancelled,true)
  assert.ok(click.tick<=checked.condition.tick)
  assert.equal(amount,4)
  await call('wait',{player,expect:purchaseProof,timeoutMs:250},'TIMEOUT')
  pass('one Observer snapshot checks a fresh cancelled menu click and the resulting inventory')
  assert.equal((await call('act',checkout)).replayed,true)
  await call('act',{...checkout,requestId:'new-checkout'},'STALE_WINDOW')
  await call('act',{...checkout,action:{...checkout.action,slot:1}},'REQUEST_ID_CONFLICT')
  await call('wait',{player,expect:{op:'inventory',item,count:4}})
  await call('act',{player,action:{op:'command',text:'/labbalance'},expect:{op:'response',contains:'LAB STATE balance=80 count=4'}})
  const snapshot=await call('snapshot',{player,include:['inventory','events','performance']})
  assert.equal(snapshot.inventory.server['minecraft:'+item],4)
  assert.ok(snapshot.inventory.matches)
  const balance={op:'command',text:'/labbalance'}
  const clock={op:'ticks',source:'paper',count:3}
  const paced=await call('act',{player,action:balance,expect:clock})
  assert.equal(paced.effect.status,'unconfirmed')
  assert.equal(paced.condition.source,'paperClock')
  assert.equal(paced.condition.tick-paced.condition.fromTick,paced.condition.observed)
  assert.ok(paced.condition.observed>=3)
  await call('wait',{player,expect:{...clock,count:180},timeoutMs:100},'TIMEOUT')
  pass('Paper tick boundaries, timeout and no clock-based effect confirmation')
  const same=await call('act',{player,action:balance,expect:{op:'paper_inventory',item,count:4}})
  assert.deepEqual(same.effect,{status:'unconfirmed',alreadyMatched:true})
  const since=same.condition.paperMarker
  const command={op:'paper_event',since,action:'command',target:'/labbalance',cancelled:false}
  await call('act',{player,action:balance,expect:{...command,since:{...since,after:since.after+500}}},'STALE_MARKER')
  const record=await call('act',{player,action:balance,expect:command})
  assert.equal(record.effect.status,'serverObserved')
  assert.ok(record.condition.observed.seq>since.after)
  const previous=await call('act',{player,action:balance,expect:command})
  assert.deepEqual(previous.effect,{status:'unconfirmed',alreadyMatched:true})
  pass('pre-existing Paper conditions, old events and future cursors cannot prove an action')
  pass('plugin GUI, stale click rejection, exact retry, independent balance and inventory')
  const secondPlayer=cfg.players[1]
  await call('scenario',{steps:[{player:secondPlayer,action:{op:'click',ref:'$menu',slot:4,expected:item}}]},'MENU_EXPECTATION_REQUIRED')
  const checkoutFlow={requestId:'gui',steps:[
    {player:secondPlayer,action:{op:'command',text:'/labshop'},expect:{op:'menu',item,title:'Lab Shop',slot:4,count:4}},
    {player:secondPlayer,action:{op:'click',ref:'$menu',expected:item},expect:purchaseProof},
    {player:secondPlayer,action:{op:'command',text:'/labbalance'},expect:{op:'response',contains:'LAB STATE balance=80 count=4'}}
  ]}
  assert.equal((await call('scenario',checkoutFlow)).completed,3)
  assert.equal((await call('scenario',checkoutFlow)).replayed,true)
  pass('one-call menu purchase with revision guard and server check')
  if(id==='263'&&!project){
    // Exceed the burst with equivalent read-only commands in a single
    // workflow. Require a distinct server event for every step.
    const expect={op:'paper_event',action:'command',target:'/labbalance',cancelled:false}
    const steps=Array.from({length:18},()=>({player,action:balance,expect}))
    const series=await call('scenario',{steps,details:true})
    assert.equal(series.completed,steps.length)
    const ids=series.steps.map(s=>s.condition.observed.seq)
    assert(ids.every((v,i)=>Number.isInteger(v)&&(i===0||v>ids[i-1])))
    const last=series.steps.at(-1).condition.paperMarker
    const waiting=await call('observe',{player,fields:['metrics']})
    assert(waiting.metrics.messageWaitTicks>0)
    const target='paced-command'
    const parked=call('act',{player,action:balance,requestId:target},'CANCELLED')
    for(let i=0;i<50;i++){
      if((await call('status')).players.find(p=>p.name===player).busy)break
      await sleep(5)
    }
    await call('cancel',{player,target})
    assert.equal((await parked).effect.status,'unconfirmed')
    await call('act',{player:secondPlayer,action:balance,expect})
    await call('wait',{player,expect:{...expect,since:last},timeoutMs:1500},'TIMEOUT')
    assert((await call('status')).players.every(p=>p.connected&&!p.busy))
    pass('paced command sequence, cancellation before send and independent player progress')
  }
  const buy={player,order:'persistentOrder1',requestId:'desk'}
  if(!project){
    await call('purchase',{player,order:'invalid/command'},'INVALID_ORDER_ID')
    const paid=await call('purchase',buy)
    assert.deepEqual([paid.reconciled,paid.units,paid.balance,paid.debits],[false,8,60,2])
    assert.equal((await call('purchase',buy)).replayed,true)
    assert.equal((await call('purchase',{...buy,requestId:'again'})).reconciled,true)
  }
  const second=await call('lab',{op:'restart'})
  assert.equal(second.lab.runId,lab.runId)
  assert.equal(second.lab.boot,2)
  if(project)assert.deepEqual((await call('logs',{diagnose:true,contains:'Invalid widget size'})).incidents,[])
  assert.ok((await call('status')).players.every(p=>!p.connected))
  if(!project){
    // Exercise the first order after spawn. No intervening read or tick
    // delay. Other players' paid orders must not claim this player's key.
    await call('session',{op:'join',player:secondPlayer})
    const immediate={player:secondPlayer,order:buy.order,requestId:'spawn-order'}
    const paid=await call('purchase',immediate)
    assert.deepEqual([paid.reconciled,paid.units,paid.balance,paid.debits],[false,8,60,2])
    assert.equal((await call('purchase',immediate)).replayed,true)
    const inventory=(await call('snapshot',{player:secondPlayer,include:['inventory']})).inventory
    assert.equal(inventory.server['minecraft:'+item],8)
    assert(inventory.matches)
    pass('immediate post-login order confirmed once with a player-scoped receipt')
  }
  await call('session',{op:'join',player})
  await call('survey',{player,ref:region.ref},'STALE_REGION')
  await call('act',{player,marker:team.markers[player],action:{op:'command',text:'/labbalance'}},'STALE_MARKER')
  await call('wait',{player,expect:{op:'paper_inventory',item,count:project?4:8}})
  if(!project){
    const receipt=await call('purchase',{...buy,requestId:'recover'})
    assert.deepEqual([receipt.reconciled,receipt.units,receipt.balance,receipt.debits],[true,8,60,2])
    pass('persisted order recovered after Paper restart with no duplicate debit')
  }
  pass('world and inventory survive restart while older markers and surveys expire')
} catch(error){
  for(const name of cfg.players)console.error(name,JSON.stringify((await call('events',{player:name,limit:10,kinds:['inventory','menu','inventoryUnknown']})).events))
  console.error((await call('logs',{limit:16})).lines.map(l=>l.text).join('\n'))
  throw error
} finally {
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
assert.ok(!existsSync(join(cfg.home,'owner.lock')))
pass('clean shutdown and release')
const proof=join(scratch('lab-'+id),'lab.json')
writeFileSync(proof,
  JSON.stringify({profile:id,project,studio,binary:digest(executable),checks,finished:new Date().toISOString()},null,2)+'\n')
console.log(relative(root,proof))
