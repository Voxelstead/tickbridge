import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,writeFileSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { attachConfig,parseArgs,driver } from '../src/config.mjs'
import { authorize } from '../src/contracts.mjs'
import { Admission,events,fence,effect } from '../src/evidence.mjs'
import { Player } from '../src/player.mjs'
import { Journal,Failure } from '../src/core.mjs'
import { scenario } from '../src/scenario.mjs'
import { eula } from '../src/fixtures.mjs'

const connection={host:'127.0.0.1',players:['LabAlice'],auth:'offline',version:'1.21.11'}

test('attach validates the selected registry, protocol and authority before joining',()=>{
  const cfg=attachConfig(connection)
  assert.equal(cfg.protocol,774)
  assert.equal(cfg.managed,false)
  for(const op of ['walk','chat','inventory','activate','shop','dig','build','command','craft'])
    assert.throws(()=>authorize(cfg,{op,text:'/labshop'}),{code:'NOT_ALLOWED'})
  assert.throws(()=>attachConfig({...connection,driver:'263'}),{code:'DRIVER_MISMATCH'})
  assert.throws(()=>attachConfig({...connection,version:'26.3',driver:'261'}),{code:'DRIVER_MISMATCH'})
  assert.throws(()=>attachConfig({...connection,version:'26.4',driver:'263'}),{code:'DRIVER_MISMATCH'})
  assert.throws(()=>driver({...cfg,protocol:775}),{code:'DRIVER_MISMATCH'})
  assert.throws(()=>attachConfig({...connection,observer:true}))
  assert.throws(()=>attachConfig({...connection,host:'public.example.org'}))
  const file=join(mkdtempSync(join(tmpdir(),'attach-')),'target.json')
  writeFileSync(file,JSON.stringify(connection))
  assert.throws(()=>parseArgs(['--attach',file,'--studio']),{code:'NOT_MANAGED'})
  assert.throws(()=>parseArgs(['--attach',file,'--profile','261']),{code:'CONFLICTING_MODES'})
})

test('matrix never creates consent without an explicit valid input',()=>{
  const dir=mkdtempSync(join(tmpdir(),'operator-'))
  const file=join(dir,'operator.txt')
  writeFileSync(file,'eula=false')
  for(const source of [undefined,file])assert.throws(()=>eula(dir,source),{code:'EULA_REQUIRED'})
  assert.equal(readFileSync(file,'utf8'),'eula=false')
})

test('a late read cannot cross any world, backend, life or connection boundary',async()=>{
  for(const change of ['respawn','backend','dimension','reconnect']){
    const p=new Player('LabAlice',{observer:true})
    p.bot={game:{dimension:'overworld'}}
    p.connected=true
    const reply=Promise.withResolvers()
    p.observer={read:()=>reply.promise}
    const pending=p.inspect()
    const guard=fence(p)
    if(change==='reconnect')p.bot={game:{dimension:'overworld'}}
    else if(change==='dimension')p.bot.game.dimension='the_nether'
    else p.invalidate(change)
    reply.resolve({blocks:[]})
    assert.throws(guard,{code:'STALE_OBSERVATION'})
    await assert.rejects(pending,{code:'STALE_OBSERVATION'})
  }
})

test('a wrapped journal supplies a fresh snapshot without fabricating historical evidence',async()=>{
  const journal=new Journal(2)
  const p={journal,state:()=>({marker:journal.mark(),inventory:['stone']})}
  const mark=journal.mark()
  for(let i=0;i<4;i++)journal.append('message',{text:String(i)})
  const result=await events(p,mark)
  assert.equal(result.gap,true)
  assert.equal(result.historyComplete,false)
  assert.deepEqual(result.resynchronized.inventory,['stone'])
  assert.deepEqual(result.events,[])
  journal.append('message',{text:'next'})
  assert.equal((await events(p,result.resynchronized.marker)).events[0].text,'next')
})

test('a shared concurrency and rate ceiling leaves status and cancellation available',()=>{
  let t=0
  const gate=new Admission({limit:2,rate:2,burst:2,now:()=>t})
  const done=[gate.enter('wait'),gate.enter('wait')]
  assert.throws(()=>gate.enter('act'),{code:'OVERLOADED'})
  gate.enter('status')()
  gate.enter('cancel')()
  done.forEach(f=>f())
  assert.throws(()=>gate.enter('act'),{code:'OVERLOADED'})
  t=500
  gate.enter('act')()
  assert.equal(gate.active,0)
})

test('accepted input alone cannot confirm a game effect',()=>{
  for(const op of ['chat','command','use','select','click','activate','interact'])
    assert.equal(effect({op},{}).status,'unconfirmed')
  assert.equal(effect({op:'buy'},{receipt:{action:'SOLD_OUT'}}).status,'rejected')
})

test('a parallel failure retains each earlier effect and does not start later lanes',async()=>{
  const called=[]
  const players=['A','B'].map((name,i)=>({name,connected:true,journal:new Journal(),state:()=>({inventory:[]}),
    async act(action){called.push(name);if(i)throw new Failure('PARTIAL');return {state:{},before:this.journal.mark()}}}))
  const step=i=>({player:players[i].name,together:'wave',action:{op:'jump'}})
  await assert.rejects(scenario({allow:['move']},key=>players.find(p=>p.name===key),[
    step(0),step(1),{player:'A',action:{op:'jump'}}]),error=>{
      assert.equal(error.detail.index,1)
      assert.equal(error.detail.done[0].player,'A')
      assert.equal(error.detail.reason.error,'PARTIAL')
      return true
    })
  assert.deepEqual(called,['A','B'])
  assert(players.every(p=>!p.plan))
})
