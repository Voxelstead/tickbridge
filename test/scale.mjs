// Compare one process per arm under a scheduled workload. An isolated
// Paper plugin records individual tick times outside the MCP process.
import assert from 'node:assert/strict'
import { copyFileSync,cpSync,mkdirSync,readFileSync,readdirSync,writeFileSync } from 'node:fs'
import { delimiter,join,relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { baseline,revision,validate } from '../tools/baseline-2.mjs'
import { loadConfig,root } from '../src/config.mjs'
import { digest,eula,freePort,java,scratch } from '../src/fixtures.mjs'
import { compileProbe } from '../src/platforms.mjs'
import { Paper } from '../src/paper.mjs'
import { connectCommand,executable } from './client.mjs'
import { fingerprint } from '../src/verification.mjs'
import { sampler } from './process-sample.mjs'

const quick=process.argv.includes('--quick')
const sustained=process.argv.includes('--sustained')
const allPlayers=sustained||process.argv.includes('--all-players')
assert(!(quick&&sustained))
const folder=scratch('scale'),file=join(folder,'report.json')
console.log(relative(root,file))
validate()
const profile=loadConfig('263')
const players=Array.from({length:8},(_,i)=>'LabPerf'+i)
const home=join(folder,'paper')
mkdirSync(join(home,'cache'),{recursive:true})
eula(home,process.env.TICKBRIDGE_EULA_FILE)
for(const [path,hash] of [['paper.jar',profile.sha256],['cache/mojang_26.3.jar',profile.vanillaSha256]]){
  assert.equal(digest(join(profile.home,path)),hash)
  copyFileSync(join(profile.home,path),join(home,path))
}
cpSync(join(profile.home,'libraries'),join(home,'libraries'),{recursive:true})
const cp=readdirSync(join(home,'libraries'),{recursive:true}).filter(x=>x.endsWith('.jar')).sort()
  .map(x=>join('libraries',x)).join(delimiter)
const meter=compileProbe({dir:home,jdk:java(25)},cp,'ticks','meter')
const cfg={...profile,home,players,shop:false,port:await freePort(),
  plugins:[{name:'TickbridgeTicks',file:meter,sha256:digest(meter)}]}
const paper=new Paper(cfg)
const sample=sampler()
const seconds=quick?2:sustained?60:6
const rate=20
// At 20 Hz every read could land at the same point in a Paper tick.
// Spread 1,200 deadlines across 13 triangular 50 ms sweeps. Requests
// 20 slots apart then cover each 5 ms phase bin six times in one minute.
const phaseCycles=sustained&&!process.argv.includes('--fixed-phase')?13:0
const report={source:fingerprint(),baseline:revision,binary:digest(executable),platform:process.platform,node:process.version,
  paper:cfg.server,build:cfg.build,meter:digest(meter),seconds,rate,phaseCycles,quick,allPlayers,runs:[]}
const save=()=>writeFileSync(file,JSON.stringify(report,null,2))
const time=()=>performance.now()
const round=n=>+n.toFixed(4)
function stats(values){
  assert(values.length>0&&values.every(Number.isFinite))
  const sorted=values.toSorted((a,b)=>a-b)
  const p=q=>round(sorted[Math.ceil(sorted.length*q)-1])
  return {n:sorted.length,p50:p(.50),p95:p(.95),p99:p(.99),max:p(1)}
}

async function trial(kind,n){
  const native=kind==='native'
  const group=players.slice(0,n)
  const config=join(folder,'target.local.json')
  const target={host:'127.0.0.1',port:cfg.port,auth:'offline',observer:true,allow:['move'],players:group}
  if(native)Object.assign(target,{version:cfg.server,marker:cfg.marker,observerBuild:cfg.build})
  writeFileSync(config,JSON.stringify(target))
  const row={n,kind,calls:0,errors:0,wrong:0,bytes:0,phase:'starting'}
  report.runs.push(row)
  save()
  const t0=time()
  const {client,transport}=await connectCommand(native?executable:process.execPath,
    native?['--target',config]:[join(baseline,'server.mjs'),'--compact','--profile','263','--target',config])
  const pid=transport.pid
  let seq=0,measure=false
  const samples={cache:[],fresh:[],effect:[],movedBlocks:[],scheduledRead:[],scheduledEffect:[],render:[],status:[],scheduler:[]}
  const id=()=>'scale-'+(++seq)
  async function call(tool,args={},expectedError=false){
    const count=measure
    const input={name:'mc_'+tool,arguments:args}
    const response=await client.callTool(input,undefined,{timeout:35000})
    const data=response.structuredContent
    if(count){
      row.calls++
      row.bytes+=Buffer.byteLength(JSON.stringify(response))
    }
    if(!data||Boolean(response.isError)!==expectedError)throw Error(tool+' '+response.content[0]?.text.slice(0,200))
    return data
  }
  const session=(player,op)=>call('session',{player,op,requestId:id()})
  const snap=(player,include=[],blocks=[])=>call('snapshot',{player,include,blocks})
  const player=group[0]
  const movers=allPlayers?group:[player]
  const pos=async name=>(await snap(name,['pose'])).pose.server
  const ground=i=>[i*4,-61,0]
  try{
    await client.listTools()
    assert.equal((await call('status')).mode,'target')
    row.readyMs=round(time()-t0)
    row.idleRss=(await sample.read(pid))?.rss
    row.phase='joining'
    const joinStart=time()
    for(let i=0;i<n;i+=2)await Promise.all(group.slice(i,i+2).map(p=>session(p,'join')))
    row.allJoinedMs=round(time()-joinStart)
    for(const [i,p] of group.entries())paper.proc.stdin.write('tp '+p+' '+(i*4+.5)+' -60 0.5 0 0\n')
    await Promise.all(group.map(async(p,i)=>{
      await call('wait',{player:p,expect:{op:'position',at:[i*4,-60,0],radius:1},timeoutMs:8000})
      await call('wait',{player:p,expect:{op:'block',at:ground(i),expected:'grass_block'},timeoutMs:8000})
      // Rejoins can land within a block of the previous trial's target.
      // Wait outside the timed interval for the exact reset on both sides.
      const deadline=time()+5000
      const reset=([x,y,z])=>Math.hypot(x-i*4-.5,y+60,z-.5)<.05
      for(;;){
        const check=await snap(p,['pose'],[ground(i)])
        if(check.blocks[0].matches&&reset(check.pose.client)&&reset(check.pose.server))break
        assert(time()<deadline,'Incomplete fixture reset '+JSON.stringify(check.pose))
        await sleep(50)
      }
    }))
    await sleep(1200)
    row.loadedRss=(await sample.read(pid))?.rss
    const region=await call('survey',{player,origin:[-8,-64,-8],size:[32,12,32]})
    assert.equal(region.unknown,0)
    async function render(){
      const start=time()
      await call('view',{player,ref:region.ref,width:320,...(native?{mode:'iso'}:{view:'se'})})
      if(measure)samples.render.push(time()-start)
    }
    await render()
    // Measure the same connected players and JVM without MCP work before
    // each sustained trial. The in-game tick probe keeps recording.
    if(sustained){
      const mcp=await sample.read(pid),server=await sample.read(paper.proc.pid)
      const idle=row.idle={start:Date.now()}
      await sleep(10000)
      idle.end=Date.now()
      if(mcp){
        idle.mcpCpuMs=round((await sample.read(pid)).cpuMs-mcp.cpuMs)
        idle.paperCpuMs=round((await sample.read(paper.proc.pid)).cpuMs-server.cpuMs)
      }
    }
    const last=await Promise.all(movers.map(pos))
    async function move(i,index,due){
      const player=movers[index]
      const start=time()
      await call('act',{player,requestId:id(),action:{op:'walk',direction:i%2?'back':'forward',ms:300}})
      const next=await pos(player)
      const directed=(next[2]-last[index][2])*(i%2?-1:1)
      if(directed<.5||directed>2.6){
        row.wrong++
        row.firstMismatch??={player,i,previous:last[index],next,directed}
      }
      last[index]=next
      const end=time()
      samples.movedBlocks.push(directed)
      samples.effect.push(end-start)
      samples.scheduledEffect.push(end-Math.min(start,due))
    }
    async function read(i,due){
      const fresh=i%2===1,idx=Math.floor(i/2)%n,at=ground(idx),p=group[idx]
      const start=time()
      const data=fresh?await snap(p,['pose'],[at]):native?await call('survey',{player:p,points:[at]}):
        await call('scan',{player:p,kind:'block',at})
      const end=time()
      samples[fresh?'fresh':'cache'].push(end-start)
      // An early timer contributes no queue delay. Retain its signed offset.
      samples.scheduledRead.push(end-Math.min(start,due))
      const block=fresh?data.blocks[0].server:native?data.states[0]:data.block.name
      const expected=fresh?'minecraft:grass_block':native?'grass_block[snowy=false]':'grass_block'
      if(block!==expected){row.wrong++;row.firstMismatch??={at,block,expected}}
    }
    row.before=(await snap(player,['performance'])).performance
    const cpu0=await sample.read(pid),server0=await sample.read(paper.proc.pid)
    const requests=[]
    const track=task=>requests.push(task.catch(error=>{row.errors++;row.firstFailure??=error.message}))
    row.phase='load'
    if(cpu0)row.rssEvery5s=[]
    measure=true
    row.start=Date.now()
    const base=time()
    const count=seconds*rate
    for(let i=0;i<count;i++){
      const phase=50-Math.abs(50-(i*phaseCycles%count)*100/count)
      const target=base+1000*i/rate+phase
      await sleep(Math.max(0,target-time()))
      samples.scheduler.push(time()-target)
      track(read(i,target))
      if(i%rate===3)for(let k=0;k<movers.length;k++)track(move(Math.floor(i/rate),k,target))
      if(i%rate===8)track(render())
      if(i%rate===9)track((async()=>{const t=time();await call('status');samples.status.push(time()-t)})())
      if(cpu0&&(i+1)%(rate*5)===0)track(sample.read(pid).then(r=>row.rssEvery5s.push(r.rss)))
    }
    await Promise.all(requests)
    measure=false
    row.end=Date.now()
    row.elapsedMs=round(time()-base)
    row.readsPerSecond=round(samples.scheduledRead.length*1000/row.elapsedMs)
    row.verifiedMovesPerSecond=round(samples.scheduledEffect.length*1000/row.elapsedMs)
    const cpu1=await sample.read(pid),server1=await sample.read(paper.proc.pid)
    if(cpu1){
      row.mcpCpuMs=round(cpu1.cpuMs-cpu0.cpuMs)
      row.paperCpuMs=round(server1.cpuMs-server0.cpuMs)
      row.warmRss=cpu1.rss
      row.paperRss=server1.rss
    }
    row.after=(await snap(player,['performance'])).performance
    for(const [key,values] of Object.entries(samples))if(values.length)row[key]=stats(values)
    row.samples=Object.fromEntries(Object.entries(samples).map(([k,a])=>[k,a.map(round)]))
    assert.equal(row.errors,0,row.firstFailure)
    assert.equal(row.wrong,0,JSON.stringify(row.firstMismatch))
    assert.equal(row.fresh.n+row.cache.n,seconds*rate)
    assert.equal(row.effect.n,seconds*movers.length)
    assert.equal(row.calls,seconds*(rate+2+2*movers.length))
    row.phase='overload'
    const target=id()
    const action=call('act',{player,action:{op:'walk',direction:'left',ms:3000},requestId:target},true)
    await sleep(90)
    const parked=Promise.all(Array.from({length:40},()=>call('wait',{player,expect:{op:'health',min:100},timeoutMs:800},true)))
    let t=time()
    assert((await call('status')).players[0].busy)
    row.saturatedStatusMs=round(time()-t)
    t=time()
    await call('cancel',{player,requestId:id(),...(native?{target}:{})})
    assert.equal((await action).error,'CANCELLED')
    row.cancelMs=round(time()-t)
    const settled=await parked
    row.connectedAfterCancel=(await call('status')).players[0].connected
    row.waitOutcomes=Object.fromEntries(Object.entries(Object.groupBy(settled,r=>r.error)).map(([k,a])=>[k,a.length]))
    row.rejected=settled.filter(r=>['OVERLOADED','BACKPRESSURE'].includes(r.error)).length
    assert(row.rejected>0)
    // The pinned JS operation fence can tear down the socket on cancel.
    // Expose this cost separately from overload and observation timeouts.
    if(native)assert.equal(row.connectedAfterCancel,true)
    if(row.waitOutcomes.DISCONNECTED)assert.equal(row.connectedAfterCancel,false)
    assert(settled.every(r=>['OVERLOADED','BACKPRESSURE','TIMEOUT','WAIT_TIMEOUT','DISCONNECTED'].includes(r.error)),
      JSON.stringify([...new Set(settled.map(r=>r.error))]))
    if(row.connectedAfterCancel)assert.equal((await snap(player,['pose'],[ground(0)])).blocks[0].matches,true)
    await Promise.all(group.map(p=>session(p,'leave')))
    row.phase='passed'
    console.log(kind,n,row.loadedRss,row.fresh.p95,row.effect.p95,row.rejected,row.cancelMs)
  }finally{
    await client.close()
    save()
  }
}

try{
  await sample.read(process.pid)
  paper.build()
  await paper.start()
  report.observer=paper.artifacts.Observer
  const sizes=quick?[8]:[1,4,8]
  const corrections=()=>readFileSync(join(home,'logs','latest.log'),'utf8').match(/LabPerf\d+ moved (?:too quickly|wrongly)/g)?.length??0
  for(const n of sizes){
    for(const kind of quick?['baseline','native']:['baseline','native','native','baseline']){
      const before=corrections()
      await trial(kind,n)
      await sleep(800)
      report.runs.at(-1).movementWarnings=corrections()-before
    }
  }
}finally{
  sample.close()
  await paper.stop()
  save()
}
const ticks=readFileSync(join(home,'ticks.csv'),'utf8').trim().split('\n').map(l=>l.split(',').map(Number))
function inWindow(window){
  const values=ticks.filter(([t])=>t>=window.start&&t<=window.end).map(([,value])=>value)
  window.tickMs=stats(values)
  window.tps=round(values.length*1000/(window.end-window.start))
  return values.map(round)
}
for(const row of report.runs){
  row.samples.tickMs=inWindow(row)
  if(row.idle)row.samples.idleTickMs=inWindow(row.idle)
  assert(row.tickMs.n>seconds*10)
}
report.status='pass'
report.finished=new Date().toISOString()
save()
