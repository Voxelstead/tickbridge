// Real stdio and game sockets, one fresh private Paper run, paired clients.
// node tools/baseline-2.mjs && cargo build --release --locked && node test/crossover.mjs
import assert from 'node:assert/strict'
import { writeFileSync,statSync } from 'node:fs'
import { join,relative,resolve } from 'node:path'
import { createRequire } from 'node:module'
import { createConnection,createServer } from 'node:net'
import { cpus,totalmem } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { baseline,revision,validate } from '../tools/baseline-2.mjs'
import { Paper } from '../src/paper.mjs'
import { loadConfig,root } from '../src/config.mjs'
import { digest,scratch,freePort } from '../src/fixtures.mjs'
import { connectCommand,executable } from './client.mjs'
import { fingerprint } from '../src/verification.mjs'
import { sampler } from './process-sample.mjs'

const quick=process.argv.includes('--quick')
const sustained=process.argv.includes('--sustained')
const connections=process.argv.includes('--connections')
assert([quick,sustained,connections].filter(Boolean).length<=1)
const count=(n)=>quick?Math.max(1,Math.ceil(n/10)):sustained?Math.max(100,n):n
// The 2.0 server admits 80 weighted calls/s with a burst of 192. Keep
// sustained reads below its budget on both sides. Count only the call in
// each latency sample. Bursts of status requests remain unpaced.
// Leave the server's command spam protection enabled on both clients.
const spacingMs=sustained?{survey:60,path:15,compare:15,view:60,model:60,pair:30,workflow:1250}:{}
const now=()=>performance.now()
const round=n=>+n.toFixed(4)
const player='LabAlice',second='LabBob'
const config=loadConfig('263')
config.port=await freePort()
const paper=new Paper(config)
const folder=scratch('crossover')
const file=join(folder,'report.json')
const bytes=v=>Buffer.byteLength(JSON.stringify(v))
const encoderDir=process.env.TICKBRIDGE_TOKENIZER
const tokenizer=encoderDir?createRequire(resolve(encoderDir,'package.json'))('gpt-tokenizer/encoding/o200k_base'):null
const tokens=v=>tokenizer?tokenizer.encode(JSON.stringify(v)).length:undefined
const sample=sampler()
const data={source:fingerprint(),baseline:revision,platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model,ram:totalmem(),
  node:process.version,executable:{bytes:statSync(executable).size,sha256:digest(executable)},quick,
  tokenizer:tokenizer?'o200k_base':null,sustained,connections,spacingMs,arms:[],started:new Date().toISOString()}
const save=()=>writeFileSync(file,JSON.stringify(data,null,2))
const log=(...args)=>console.log(...args)
log(relative(root,file))
validate()

// Count bytes without logging raw traffic or modifying either executable.
const network={rx:0,tx:0}
const relay=createServer(source=>{
  const target=createConnection({host:'127.0.0.1',port:config.port})
  for(const s of [source,target])s.setNoDelay(true).on('error',()=>{source.destroy();target.destroy()})
  target.on('data',v=>network.rx+=v.length)
  source.on('data',v=>network.tx+=v.length)
  source.pipe(target).pipe(source)
})
const delta=start=>({rx:network.rx-start.rx,tx:network.tx-start.tx})
function summary(samples){
  const sorted=samples.toSorted((a,b)=>a-b)
  const p=q=>round(sorted[Math.ceil(sorted.length*q)-1])
  return {n:samples.length,median:p(0.5),p95:p(0.95),p99:p(0.99),samples:samples.map(round)}
}
async function arm(kind){
  const native=kind==='native'
  const cfg={host:'127.0.0.1',port:relay.address().port,auth:'offline',observer:true,
    players:config.players,allow:['move'],commands:['/labbalance']}
  const settings=join(folder,kind+'.local.json')
  writeFileSync(settings,JSON.stringify(native?{...cfg,version:config.server,marker:config.marker,observerBuild:config.build}:cfg))
  const command=native?executable:process.execPath
  const args=native?['--target',settings]:[join(baseline,'server.mjs'),'--compact','--profile','263','--target',settings]
  const row={kind,times:{},rss:{},calls:0,errors:0,at:'connect'}
  data.arms.push(row)
  save()
  const t0=now()
  const {client,transport}=await connectCommand(command,args)
  let serial=0
  const pid=transport.pid
  const proc=()=>sample.read(pid)
  const serverCpu=async()=>(await sample.read(paper.proc.pid))?.cpuMs
  const timing=async(key,n,fn)=>{
    row.at=key
    const elapsed=[]
    const gap=spacingMs[key]??0
    let next=0
    let result
    for(let i=0;i<n;i++){
      if(gap&&next>now())await sleep(Math.ceil(next-now()))
      const before=now()
      next=before+gap
      result=await fn(i)
      elapsed.push(now()-before)
    }
    row.times[key]=summary(elapsed)
    save()
    return result
  }
  let record,wire
  async function call(key,args={},wantError=false){
    row.calls++
    const input={name:'mc_'+key,arguments:args}
    const result=await client.callTool(input,undefined,{timeout:60000})
    const value=result.structuredContent
    if(record){
      record.push([input,value])
      wire.push([input,result])
    }
    if(!value||(!wantError&&(result.isError||!value.ok))||(wantError&&!result.isError)){
      row.errors++
      throw Error(key+' '+result.content[0]?.text.slice(0,320))
    }
    return value
  }
  const id=()=>kind+'-'+(++serial)
  const session=(name,op)=>call('session',{player:name,op,requestId:id()})
  const observe=()=>call('observe',{player})
  const snapshot=(include,blocks=[])=>call('snapshot',{player,include,blocks})
  const beginTrace=()=>{record=[];wire=[]}
  const endTrace=()=>{
    const result={calls:record.length,bytes:bytes(record),tokens:tokens(record),
      inputTokens:tokens(record.map(([req])=>req)),outputTokens:tokens(record.map(([,reply])=>reply)),
      sdkBytes:bytes(wire),sdkTokens:tokens(wire)}
    record=wire=null
    return result
  }
  const consoleCommand=cmd=>paper.proc.stdin.write(cmd+'\n')
  // Isolate Observer batching within the same native process. The JS
  // baseline can already collect a snapshot for manual interpretation.
  async function paperChecks(){
    row.at='paper checks'
    const startCalls=row.calls
    consoleCommand('tp LabAlice 8.5 -60 3.5 0 0')
    const position={op:'paper_position',at:[8.5,-60,3.5],radius:.05}
    await call('wait',{player,expect:position})
    const checks=[position,{op:'paper_block',at:[8,-61,3],expected:'grass_block'},
      {op:'paper_plugin',plugin:'LabShop'},{op:'paper_inventory',item:'stone',count:0},
      {op:'paper_block',at:[8,-60,3],expected:'air'}]
    const expected=[position.at,'minecraft:grass_block',true,0,'minecraft:air']
    const runs={sequential:[],grouped:[]},traffic={sequential:0,grouped:0},traces={}
    const wait=expect=>call('wait',{player,expect})
    const trials=count(10)
    for(let i=0;i<trials;i++){
      for(const mode of i%2?['grouped','sequential']:['sequential','grouped']){
        if(i===trials-1)beginTrace()
        const before={...network},start=now()
        const actual=[]
        if(mode==='grouped'){
          const result=await wait({op:'paper_all',checks})
          actual.push(...result.observed)
          assert(Number.isInteger(result.tick))
        }else{
          for(const check of checks)actual.push((await wait(check)).observed)
        }
        runs[mode].push(now()-start)
        const {rx,tx}=delta(before)
        traffic[mode]+=rx+tx
        assert.deepEqual(actual,expected)
        if(i===trials-1)traces[mode]=endTrace()
      }
    }
    row.paperChecks={trials,traffic,traces,calls:row.calls-startCalls}
    row.times.paperSeparate=summary(runs.sequential)
    row.times.paperGrouped=summary(runs.grouped)
  }
  try{
    row.initializeMs=round(now()-t0)
    const tools=(await client.listTools()).tools
    const status=await call('status')
    row.readyMs=round(now()-t0)
    assert.equal(status.mode,'target')
    row.catalog={tools:tools.length,bytes:bytes(tools),tokens:tokens(tools)}
    row.rss.idle=(await proc())?.rss
    row.at='join'
    const begin={...network}
    const t=now()
    const first=await session(player,'join')
    row.joinMs=round(now()-t)
    assert.equal(first.connected,true)
    const [x,,z]=first.position.map(Math.floor)
    const initial={player,origin:[x-8,-64,z-8],size:[16,8,16]}
    row.coverageCalls=0
    const deadline=now()+8000
    for(;;){
      const box=await call('survey',native&&connections?{...initial,waitMs:8000}:initial)
      if(native&&connections)assert.equal(box.unknown,0)
      row.coverageCalls++
      if(box.unknown===0)break
      assert(now()<deadline,'incomplete starting columns')
      await sleep(50)
    }
    row.coverageMs=round(now()-t)
    await sleep(Math.max(0,1200-(now()-t-row.joinMs)))
    row.joinWire=delta(begin)
    if(native){
      const {metrics}=await call('observe',{player,fields:['metrics']})
      row.chunkDecode=metrics.chunks
    }
    row.rss.one=(await proc())?.rss
    const beginIdle=await proc()
    await sleep(1000)
    const endIdle=await proc()
    if(beginIdle)row.idleCpuMs=endIdle.cpuMs-beginIdle.cpuMs
    row.at='normalize'
    consoleCommand('tp LabAlice 8.5 -60 3.5 0 0')
    await call('wait',{player,expect:{op:'position',at:[8,-60,3],radius:1.2}})
    await sleep(500)
    let proof=await snapshot(['pose','inventory','performance'])
    assert(Math.abs(proof.pose.server[0]-8.5)<0.05)
    if(connections){
      // Same destination and independent end condition for both physics engines.
      row.at='destination'
      const {server:from}=proof.pose
      const home=([x,y,z])=>Math.hypot(x-8.5,y+60,z-3.5)<.05
      assert(home(from))
      const at=[14,-60,7],calls=row.calls,start=now()
      await call('act',{player,requestId:id(),action:{op:'goto',at,radius:0}})
      const confirm=async test=>{
        const limit=now()+1500
        for(;;){
          const {server}=(await snapshot(['pose'])).pose
          if(test(server))return server
          assert(now()<limit,'Paper did not confirm the requested position')
          await sleep(25)
        }
      }
      const to=await confirm(point=>at.every((v,i)=>Math.floor(point[i])===v))
      row.destination={from,at,to,ms:round(now()-start),calls:row.calls-calls}
      // Avoid changing the initial position for the next process.
      consoleCommand('tp LabAlice 8.5 -60 3.5 0 0')
      await confirm(home)
      await session(player,'leave')
      row.at='passed'
      log(kind,'ready',row.readyMs,'join',row.joinMs,'destination',row.destination.ms)
      return
    }
    row.before=proof.performance
    await timing('status',count(300),()=>call('status'))
    await timing('observe',count(100),observe)
    const cpu0=await proc()
    const latency=[]
    await timing('status16',count(64),()=>Promise.all(Array.from({length:16},async()=>{
      const start=now()
      await call('status')
      latency.push(now()-start)
    })))
    row.times.concurrent=summary(latency)
    row.burstPerSecond=round(latency.length*1000/row.times.status16.samples.reduce((a,b)=>a+b))
    const cpu1=await proc()
    if(cpu0)row.burstCpuMs=cpu1.cpuMs-cpu0.cpuMs
    await sleep(1100)
    const jvmStart=await serverCpu()
    const workloadStart=now()
    const beforeObserver={...network}
    const blocks=[[8,-61,3],[8,-60,3],[9,-61,3],[10,-61,3]]
    proof=await timing('observer',count(24),()=>snapshot(['pose','performance'],blocks))
    row.observerWire=delta(beforeObserver)
    assert(proof.blocks.every(b=>b.matches===true))
    const region={player,origin:[-8,-64,-12],size:[32,12,32]}
    const survey=await timing('survey',count(12),()=>call('survey',region))
    assert.equal(survey.unknown,0)
    const route=await timing('path',count(12),()=>call('path',{player,at:[14,-60,7],radius:0}))
    assert(native?route.path.length>0:route.reachable)
    const diff=await timing('compare',count(6),()=>call('compare',{player,ref:survey.ref}))
    assert.equal(native?diff.changed:diff.differences,0)
    const renderCPU=await proc()
    const view=async()=>{
      const reply=await client.callTool({name:'mc_view',arguments:{player,ref:survey.ref,width:320,...(native?{mode:'iso'}:{view:'se'})}})
      row.calls++
      assert(!reply.isError,reply.content[0]?.text.slice(0,200))
      const image=reply.content.find(v=>v.type==='image')
      assert.equal(image.mimeType,'image/png')
      return Buffer.byteLength(image.data,'base64')
    }
    await timing('viewCold',1,view)
    row.pngBytes=await timing('view',count(8),view)
    const rendered=await proc()
    row.rss.rendered=rendered?.rss
    if(renderCPU)row.renderCpuMs=rendered.cpuMs-renderCPU.cpuMs
    const shape={player,origin:[12,-60,2],size:[12,8,12]}
    const from=[0,0,0],to=shape.size.map(n=>n-1),cells=12*8*12-10*6*10
    const build=native?
      {...shape,live:true,pieces:[{shape:'shell',block:'stone',from,to}]}:
      {player,at:shape.origin,spec:{steps:[{op:'box',fill:'shell',paint:'stone',from,to}]}}
    const model=await timing('model',count(16),()=>call('model',build))
    assert.deepEqual(model.size,shape.size)
    assert.equal(native?model.plan.targeted:model.blocks,cells)
    assert.equal(native?model.plan.diff.missing:model.diff.totals.missing,cells)
    row.modelCells=cells
    const request={name:'mc_model',arguments:build}
    row.modelTrace={bytes:bytes([[request,model]]),tokens:tokens([[request,model]]),
      inputTokens:tokens([request]),outputTokens:tokens([model])}
    await sleep(1200)
    const secondJoin=now()
    await session(second,'join')
    row.joinSecondMs=round(now()-secondJoin)
    await sleep(1000)
    row.rss.twoRendered=(await proc())?.rss
    await timing('pair',count(32),()=>Promise.all([observe(),call('observe',{player:second})]))
    const workflows=[],displacement=[]
    // Measure timer drift across the whole run, including the pacing gaps.
    // The two diagnostic reads are outside both task traces and timings.
    const clock=async()=>native?(await call('observe',{player,fields:['metrics']})).metrics:null
    const clockStart=await clock()
    await timing('workflow',count(4),async i=>{
      const command={op:'command',text:'/labbalance'}
      const response={op:'response',contains:'LAB STATE'}
      const action={op:'walk',direction:i%2?'back':'forward',ms:400}
      beginTrace()
      const start=(await snapshot(['pose'])).pose.server
      const scenario=await call('scenario',{requestId:id(),steps:native?
        [{player,action:command,expect:response},{player,action}]:
        [{player,action:command},{player,expect:response},{player,action}]})
      assert(scenario.ok)
      const end=await snapshot(['pose','inventory'])
      const distance=(end.pose.server[2]-start[2])*(i%2?-1:1)
      assert(distance>0.6&&distance<2.6,'movement not confirmed by server')
      displacement.push(distance)
      assert.equal(record.length,3)
      workflows.push([record,wire])
      record=wire=null
    })
    if(native){
      const end=await clock()
      const ticks=end.clientTick-clockStart.clientTick,ms=end.elapsedMs-clockStart.elapsedMs
      assert(ticks>0&&ms>0)
      row.workflowClock={ticks,ms,hz:round(ticks*1000/ms),messageWaitTicks:end.messageWaitTicks}
    }
    row.movedBlocks=summary(displacement)
    row.after=(await snapshot(['performance'])).performance
    row.mixedWindowMs=round(now()-workloadStart)
    if(jvmStart!==undefined)row.paperCpuMs=round((await serverCpu())-jvmStart)
    // Encode only after closing the measured CPU and time window. Keep
    // the final example and the distribution, never the game text.
    const totals=workflows.map(([requests,sdk])=>{
      record=requests
      wire=sdk
      return endTrace()
    })
    row.workflow=totals.at(-1)
    row.workflowCost=Object.fromEntries(Object.keys(row.workflow)
      .filter(k=>Number.isFinite(row.workflow[k])).map(k=>[k,summary(totals.map(r=>r[k]))]))
    row.at='cancel'
    const target=id()
    const pending=call('act',{player,action:{op:'walk',direction:'forward',ms:3000},requestId:target},true)
    await sleep(180)
    const at=now()
    await call('cancel',{player,requestId:id(),...(native?{target}:{})})
    const cancelled=await pending
    row.cancelMs=round(now()-at)
    row.cancelCode=cancelled.error
    assert.match(cancelled.error,/CANCEL|INTERRUPT|DISCONNECT/)
    await session(second,'leave')
    await session(player,'leave')
    await sleep(500)
    row.at='team'
    const teamStart=now()
    beginTrace()
    if(!native)await Promise.all(config.players.map(p=>session(p,'join')))
    const steps=config.players.map(p=>({player:p,together:'check',expect:{op:'paper_plugin',plugin:'LabShop'}}))
    await call('scenario',{steps,requestId:id(),...(native?{join:true}:{})})
    row.team={elapsedMs:round(now()-teamStart),...endTrace()}
    if(native)await paperChecks()
    await Promise.all(config.players.map(p=>session(p,'leave')))
    row.at='passed'
    log(kind,'passed',row.readyMs,row.joinMs,row.catalog,row.workflow)
  }finally{
    await client.close()
    save()
  }
}
try{
  await sample.read(process.pid)
  paper.build()
  await paper.start()
  data.paper={version:config.server,build:config.build,readyMs:paper.readyMs,observer:paper.artifacts.Observer}
  await new Promise((ok,fail)=>relay.once('error',fail).listen(0,'127.0.0.1',ok))
  // Alternate which driver goes first on the same freshly started JVM.
  const pair=['baseline','native','native','baseline']
  const order=connections?Array(5).fill([...pair,'native','baseline','baseline','native']).flat():
    quick?pair.slice(0,2):pair
  for(const kind of order){
    await arm(kind)
    await sleep(800)
  }
  data.status='pass'
  data.finished=new Date().toISOString()
}finally{
  save()
  relay.close()
  sample.close()
  await paper.stop()
}
