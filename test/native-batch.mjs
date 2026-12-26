// Real two-player checks. Contrast an earlier native executable by setting
// TICKBRIDGE_BATCH_CONTROL. This measures client predicates, not Paper reads.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join,relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Fixture,digest } from '../src/fixtures.mjs'
import { root } from '../src/config.mjs'
import { connectCommand,executable } from './client.mjs'
import { fingerprint } from '../src/verification.mjs'
import { sampler } from './process-sample.mjs'

const fixture=new Fixture('vanilla','26.4.1')
const control=process.env.TICKBRIDGE_BATCH_CONTROL
const folder=fixture.dir,config=join(folder,'attach.json'),path=join(folder,'batches.json')
const players=['LabAlice','LabBob']
const sample=sampler()
const report={source:fingerprint(),binary:digest(executable),platform:process.platform,version:fixture.version,arms:[]}
const trials=process.argv.includes('--quick')?132:512
console.log(relative(root,path))
const save=()=>writeFileSync(path,JSON.stringify(report,null,2))
const time=()=>performance.now()
const round=n=>+n.toFixed(4)
const conditions=[{op:'dimension',name:'overworld'},{op:'health',min:1},{op:'inventory',item:'stone',count:0}]
function group(expect,together='pair'){return players.map(player=>({player,expect,together}))}
function quantify(values){
  const sorted=values.toSorted((a,b)=>a-b)
  const p=q=>round(sorted[Math.ceil(sorted.length*q)-1])
  return {n:values.length,p50:p(.5),p95:p(.95),p99:p(.99),max:p(1)}
}
async function run(kind){
  const bin=kind==='control'?control:executable
  const {client,transport,call}=await connectCommand(bin,['--attach',config])
  const row={kind,binary:digest(bin),trials}
  report.arms.push(row)
  try{
    await call('scenario',{join:true,steps:group({op:'ticks',count:3})})
    const [player,b]=players
    const healthy=()=>call('scenario',{steps:group({op:'health',min:1})})
    const noStone=()=>call('scenario',{steps:group({op:'inventory',item:'stone',count:0})})
    await healthy()
    await noStone()
    const active='long'
    const pending=call('scenario',{requestId:active,steps:group({op:'health',min:100})},'CANCELLED')
    let busy=false
    for(let i=0;i<100&&!busy;i++){
      busy=(await call('status')).players.every(p=>p.busy)
      if(!busy)await sleep(5)
    }
    assert.ok(busy)
    await call('scenario',{steps:group({op:'health',min:1})},'PLAYER_BUSY')
    await call('cancel',{player:b,target:active})
    const cancelled=await pending
    assert.deepEqual(cancelled.completed,[])
    assert.equal(cancelled.effect.rollback,false)
    assert.ok((await call('status')).players.every(p=>p.connected&&!p.busy))
    const failure=await call('scenario',{steps:[
      ...group(conditions[0]),
      {player,together:'denied',expect:{op:'health',min:100},timeoutMs:75},
      {player:b,together:'denied',expect:{op:'ticks',count:80}},
      {player,action:{op:'command',text:'/list'}}
    ]},'TIMEOUT')
    assert.deepEqual(failure.completed,[0,1])
    assert.equal(failure.step,2)
    assert.ok((await call('status')).players.every(p=>p.connected&&!p.busy))
    await healthy()
    await noStone()
    console.log('PASS cancellation from either lane, partial progress and immediate reuse')
    const steps=Array.from({length:12},(_,i)=>group(conditions[i%conditions.length],'g'+i)).flat()
    const batch=i=>({requestId:'batch-'+i,details:true,steps})
    for(let i=0;i<16;i++)await call('scenario',{steps})
    // Bracket only the measured scenarios. Login, cancellation and deliberate
    // failures otherwise dominate the cumulative handler clock.
    const handler=async()=>(await call('status',{metrics:true})).metrics.tools.mc_scenario
    function delta(a,b,n){
      assert.equal(b.calls-a.calls,n)
      assert.equal(b.errors,a.errors)
      return {us:b.totalUs-a.totalUs,textBytes:b.textBytes-a.textBytes}
    }
    const first=await handler()
    const before=await sample.read(transport.pid)
    const latency=[],replay=[]
    let last
    const t=time()
    for(let i=0;i<trials;i++){
      const start=time()
      last=await call('scenario',batch(i))
      latency.push(time()-start)
      assert.equal(last.completed,24)
      assert.ok(last.steps.every(s=>s.matched))
    }
    row.elapsedMs=round(time()-t)
    const after=await sample.read(transport.pid)
    if(after)Object.assign(row,{initialRss:before.rss,finalRss:after.rss,cpuMs:round(after.cpuMs-before.cpuMs)})
    const mid=await handler()
    for(let i=0;i<64;i++){
      const start=time()
      const result=await call('scenario',batch(trials-1))
      replay.push(time()-start)
      assert.deepEqual(result,{...last,replayed:true})
    }
    row.handler={new:delta(first,mid,trials),replay:delta(mid,await handler(),64)}
    await call('scenario',{...batch(trials-1),details:false},'REQUEST_ID_CONFLICT')
    await call('scenario',batch(0),'RETRY_EXPIRED')
    row.batch=quantify(latency)
    row.replay=quantify(replay)
    row.metrics=(await call('status',{metrics:true})).metrics.tools.mc_scenario
    row.samples={latency:latency.map(round),replay:replay.map(round)}
    console.log('PASS',kind,trials,'x 24 predicates',row.batch.p95,row.replay.p95,row.finalRss)
    for(const player of players)await call('session',{op:'leave',player})
    row.status='pass'
  }finally{
    await client.close()
    save()
  }
}
try{
  await sample.read(process.pid)
  await fixture.prepare()
  await fixture.start()
  writeFileSync(config,JSON.stringify({host:'127.0.0.1',port:fixture.port,auth:'offline',version:fixture.version,
    players,commands:['/list'],marker:fixture.marker}))
  for(const kind of control?['control','current','current','control']:['current']){
    await run(kind)
    await sleep(350)
  }
  report.finished=new Date().toISOString()
  report.status='pass'
  save()
}finally{
  sample.close()
  await fixture.stop()
}
