// Compare identical live path and volume queries against a second native
// build. The wall forces a route outside a small local search window.
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join,relative} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {Fixture,digest} from '../src/fixtures.mjs'
import {sha} from '../src/core.mjs'
import {root} from '../src/config.mjs'
import {fingerprint} from '../src/verification.mjs'
import {connectCommand,executable} from './client.mjs'
import {sampler} from './process-sample.mjs'

const control=process.env.TICKBRIDGE_QUERY_CONTROL
const quick=process.argv.includes('--quick')
const player='LabAlice'
const fixture=new Fixture('vanilla','26.4.1')
const config=join(fixture.dir,'paths.local.json'),file=join(fixture.dir,'queries.json')
const sample=sampler()
const report={source:fingerprint(),binary:digest(executable),version:fixture.version,platform:process.platform,
  quick,hashes:{},arms:[]}
const save=()=>writeFileSync(file,JSON.stringify(report,null,2))
console.log(relative(root,file))
const cases=[
  ['open',[-6,-60,-4]],['slab',[-2,-59.5,2]],['rise',[-4,-59,1]],['detour',[8,-60,2]],
  ['far',[-24,-60,-10]],['local',{origin:[-8,-64,-8],size:[16,8,16]}],
  ['region',{origin:[-16,-64,-16],size:[32,12,32]}],['large',{origin:[-32,-64,-32],size:[64,16,64]}]
]
const round=n=>+n.toFixed(4)
function stats(values){
  const sorted=values.toSorted((a,b)=>a-b)
  const p=q=>round(sorted[Math.ceil(sorted.length*q)-1])
  return {n:values.length,p50:p(.5),p95:p(.95),p99:p(.99),samples:values.map(round)}
}
// Build the obstacles outside every timed process, so all four players
// receive the resulting sections as palettes on login.
async function prepareSite(){
  const {client,call}=await connectCommand(executable,['--attach',config])
  try{
    await call('session',{player,op:'join'})
    fixture.send('tp LabAlice 0.5 -60 0.5 0 0')
    await call('wait',{player,expect:{op:'position',at:[0,-60,0],radius:.1}})
    fixture.send('fill 4 -60 -12 4 -58 12 stone')
    fixture.send('setblock -2 -60 2 oak_slab[type=bottom,waterlogged=false]')
    fixture.send('setblock -4 -60 1 stone')
    for(const [at,expected] of [[[4,-58,12],'stone'],[[-2,-60,2],'oak_slab'],[[-4,-60,1],'stone']])
      await call('wait',{player,expect:{op:'block',at,expected}})
    await call('session',{player,op:'leave'})
  }finally{await client.close()}
  await sleep(350)
}
async function run(kind){
  const binary=kind==='control'?control:executable
  const {client,transport,call}=await connectCommand(binary,['--attach',config])
  const row={kind,binary:digest(binary),cases:{}}
  report.arms.push(row)
  try{
    await call('session',{player,op:'join'})
    fixture.send('tp LabAlice 0.5 -60 0.5 0 0')
    await call('wait',{player,expect:{op:'position',at:[0,-60,0],radius:.1}})
    const site=await call('survey',{player,...cases.at(-1)[1],waitMs:8000})
    assert.equal(site.unknown,0)
    const cost=async tool=>(await call('status',{metrics:true})).metrics.tools['mc_'+tool]
    for(const [name,input] of cases){
      const path=Array.isArray(input),tool=path?'path':'survey'
      const args=path?{player,at:input,radius:0}:{player,...input}
      const check=result=>{
        if(path){
          assert.deepEqual(result.path.at(-1),input)
          if(name==='detour')assert(result.path.some(([, ,z])=>Math.abs(z)>=13))
          assert(!result.path.some(([x,,z])=>x===4&&Math.abs(z)<=12))
        }else{
          assert.equal(result.unknown,0)
          assert.equal(result.known,input.size.reduce((a,b)=>a*b))
        }
        // Earlier controls returned every cell on open routes. Check
        // their exact paths separately from the verified direct segment.
        const level=name==='open'||name==='far'
        if(level&&kind==='current'){
          assert.deepEqual(result.path,[input])
          assert.equal(result.expanded,0)
        }
        const key=level&&result.path.length>1?name+'Cells':name
        const hash=sha(JSON.stringify(path?result.path:result.palette))
        report.hashes[key]??=hash
        assert.equal(hash,report.hashes[key],key+' output changed')
      }
      for(let i=0;i<5;i++)check(await call(tool,args))
      const before=await cost(tool),cpu=await sample.read(transport.pid),times=[]
      for(let i=0;i<(quick?10:400);i++){
        const start=performance.now()
        const result=await call(tool,args)
        times.push(performance.now()-start)
        check(result)
      }
      const after=await sample.read(transport.pid),end=await cost(tool)
      assert.equal(end.calls-before.calls,times.length)
      assert.equal(end.errors,before.errors)
      const data=row.cases[name]={...stats(times),handlerUs:round((end.totalUs-before.totalUs)/times.length)}
      if(cpu)data.cpuMs=round(after.cpuMs-cpu.cpuMs)
      console.log(kind,name,data.n,data.p50,data.p95,data.handlerUs)
    }
    await call('session',{player,op:'leave'})
    row.status='pass'
  }finally{await client.close();save()}
}
try{
  await sample.read(process.pid)
  await fixture.prepare()
  await fixture.start()
  // Keep grass underneath the new obstacles from changing between
  // captures. This measures client queries, never server TPS.
  fixture.send('tick freeze')
  for(let i=0;i<100&&!fixture.lines.some(l=>/frozen/i.test(l));i++)await sleep(50)
  assert(fixture.lines.some(l=>/frozen/i.test(l)),'expected a frozen game')
  writeFileSync(config,JSON.stringify({host:'127.0.0.1',port:fixture.port,auth:'offline',version:fixture.version,
    players:[player],marker:fixture.marker}))
  await prepareSite()
  for(const kind of control?['control','current','current','control']:['current']){
    await run(kind)
    await sleep(350)
  }
  report.finished=new Date().toISOString()
  report.status='pass'
  save()
}finally{sample.close();await fixture.stop()}
