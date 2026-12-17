import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { execFileSync } from 'node:child_process'
import { existsSync,readFileSync,writeFileSync,unlinkSync } from 'node:fs'
import { join,relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { root } from '../src/config.mjs'
import { scratch } from '../src/fixtures.mjs'
import { launch,players,provision } from '../fixtures/baseline.mjs'

const builds=await provision()
const folder=scratch('load')
const report=join(folder,'measurements.json')
const output={node:process.version,platform:process.platform,java:25,version:'26.3',build:277,
  sha256:builds.B.config.sha256,readsPerSecond:20,seconds:6,runs:[]}
const save=()=>writeFileSync(report,JSON.stringify(output,null,2))
const stats=values=>{
  const ordered=values.toSorted((a,b)=>a-b)
  const p=q=>+ordered[Math.ceil(q*ordered.length)-1].toFixed(2)
  return {n:ordered.length,p50:p(.5),p95:p(.95),max:p(1)}
}
const time=()=>performance.now()
async function waitFile(path){
  for(let i=0;i<100&&!existsSync(path);i++)await sleep(25)
  assert(existsSync(path),'No measurement '+path)
}
function resident(pid){
  const cmd=process.platform==='win32'?join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'):'ps'
  const args=process.platform==='win32'?['-NoProfile','-NonInteractive','-Command','(Get-Process -Id '+Number(pid)+').WorkingSet64']:
    ['-p',String(pid),'-o','rss=']
  const result=execFileSync(cmd,args,{encoding:'utf8',timeout:8000,windowsHide:true})
  const bytes=Number(result)*(process.platform==='win32'?1:1024)
  assert(bytes>0)
  return bytes
}

async function start(build,group,name){
  const prefix=join(folder,name)
  const file=prefix+'.local.json'
  writeFileSync(file,JSON.stringify({host:'127.0.0.1',port:build.config.port,auth:'offline',players:group,allow:['move'],observer:true}))
  const client=new Client({name:'tickbridge-load',version:'1.0'})
  const transport=new StdioClientTransport({command:process.execPath,env:{TICKBRIDGE_MONITOR:prefix},
    args:['--import',pathToFileURL(join(root,'fixtures/load-monitor.mjs')).href,join(build.dir,'server.mjs'),
      '--profile','263','--target',file],stderr:'inherit'})
  await client.connect(transport)
  return {client,prefix}
}

async function trial(build,paper,arm,n,run){
  const bots=players.slice(0,n),shards=[]
  let requests=0,totalBytes=0,measure=false,sequence=0
  const samples={cache:[],fresh:[],effect:[],render:[],cancel:[],status:[]}
  const answers=[]
  const row={n,arm,run,revision:build.revision,observer:build.observer,runId:paper.runId,
    calls:0,bytes:0,wrong:0,errors:0,overloaded:0,unverified:0}
  const call=async(index,tool,args={},expectError=false)=>{
    const client=shards[Math.floor(index/4)].client
    const input=tool==='status'?{}:{player:bots[index],...args}
    if(['session','act','cancel'].includes(tool))input.requestId='load-'+(++sequence)
    const start=time(),count=measure
    const reply=await client.callTool({name:'mc_'+tool,arguments:input},undefined,{timeout:35000})
    const data=reply.structuredContent
    if(count){
      requests++
      totalBytes+=Buffer.byteLength(JSON.stringify(reply))
    }
    if(!expectError&&(!data||reply.isError))throw Error(tool+' '+reply.content[0]?.text.slice(0,200))
    return {duration:time()-start,data}
  }
  try{
    for(let i=0;i<n;i+=4)shards.push(await start(build,bots.slice(i,i+4),[arm,run,n,i].join('-')))
    // Join and establish known loaded cells outside the measured interval.
    for(let i=0;i<n;i+=2)
      await Promise.all(bots.slice(i,i+2).map((_,j)=>call(i+j,'session',{op:'join'})))
    const ground=bots.map((_,i)=>[i*4,-61,0])
    for(const [i,name] of bots.entries())paper.proc.stdin.write('tp '+name+' '+(i*4+.5)+' -60 0.5 0 0\n')
    for(const [i,at] of ground.entries()){
      await call(i,'wait',{expect:{op:'position',at:[i*4,-60,0],radius:1}})
      await call(i,'wait',{expect:{op:'block',at,expected:'grass_block'}})
      assert.equal((await call(i,'inspect',{at})).data.block,'minecraft:grass_block')
    }
    const model=(await call(0,'model',{example:'lodge',at:[17,-60,0]})).data
    const render=()=>call(0,'view',{ref:model.ref,width:720,view:'se'})
    await render()
    const pos=async()=> (await call(0,'inspect')).data.position
    let previous=await pos()
    for(const {prefix} of shards)writeFileSync(prefix+'.run','1')
    for(const {prefix} of shards)await waitFile(prefix+'.ready')
    async function move(index){
      const start=time()
      const a=await call(0,'act',{action:{op:'walk',direction:index%2?'back':'forward',ms:300},brief:true})
      const actual=await pos()
      const dz=(actual[2]-previous[2])*(index%2?-1:1)
      if(dz<.5||dz>2.6){
        row.unverified++
        if(a.data.ok)row.wrong++
      }
      previous=actual
      samples.effect.push(time()-start)
    }
    async function read(i){
      const fresh=i%2===1,idx=Math.floor(i/2)%n,at=ground[idx]
      const {duration,data}=fresh?await call(idx,'inspect',{at}):await call(idx,'scan',{kind:'block',at})
      samples[fresh?'fresh':'cache'].push(duration)
      if((fresh?data.block:data.block.name)!==(fresh?'minecraft:grass_block':'grass_block'))row.wrong++
    }
    const track=task=>answers.push(task.catch(error=>{row.errors++;row.failure??=error.message}))
    row.start=Date.now()
    const base=time()
    measure=true
    for(let i=0;i<120;i++){
      await sleep(Math.max(0,base+50*i-time()))
      track(read(i))
      if(i%20===3)track(move(Math.floor(i/20)))
      if(i%20===8)track(render().then(r=>samples.render.push(r.duration)))
    }
    await Promise.all(answers)
    row.end=Date.now()
    measure=false
    row.calls=requests
    row.bytes=totalBytes
    for(const {prefix} of shards)unlinkSync(prefix+'.run')
    for(const {prefix} of shards)await waitFile(prefix+'.json')
    const metrics=shards.map(({prefix})=>JSON.parse(readFileSync(prefix+'.json')))
    for(const metric of metrics){
      assert.equal(metric.threadId,0,'Only the MCP main thread can report dispatch latency')
      assert(metric.dispatch.n>=100&&Number.isFinite(metric.dispatch.p95))
    }
    assert.equal(new Set(metrics.map(m=>m.pid)).size,shards.length)
    row.meterThreads=metrics.map(m=>m.threadId)
    row.timerP95Ms=Math.max(...metrics.map(m=>m.p95Ms))
    row.loopP95Ms=Math.max(...metrics.map(m=>m.dispatch.p95))
    row.loopSamples=metrics.map(m=>m.dispatch)
    row.mcpPeakRss=metrics.reduce((v,m)=>v+m.peakRss,0)
    row.paperRss=resident(paper.proc.pid)
    // Saturation is separate from the fixed-rate workload. Verify cancellation
    // of a real operation while the read slots are full.
    const action=call(0,'act',{action:{op:'walk',direction:'left',ms:3000}},true)
    await sleep(70)
    const polls=Array.from({length:40},()=>call(0,'wait',{expect:{op:'health',min:100},timeoutMs:800},true))
    const status=await call(0,'status')
    samples.status.push(status.duration)
    assert(status.data.players[0].busy)
    const result=await call(0,'cancel')
    samples.cancel.push(result.duration)
    assert.equal(result.data.interrupted,'walk')
    assert.equal((await action).data.error,'CANCELLED')
    const settled=await Promise.all(polls)
    row.overloaded=settled.filter(r=>r.data?.error==='OVERLOADED').length
    if(arm==='B')assert(row.overloaded>0)
    row.samples=samples
    for(const [key,values] of Object.entries(samples))if(values.length)row[key]=stats(values)
    console.log(arm,run,n,JSON.stringify({errors:row.errors,wrong:row.wrong,effect:row.effect?.p95,cache:row.cache?.p95,
      fresh:row.fresh?.p95,loop:row.loopP95Ms,cancel:row.cancel.p95,rejected:row.overloaded,failure:row.failure}))
    return row
  }finally{await Promise.allSettled(shards.map(s=>s.client.close()))}
}

console.log(relative(root,report))
const quick=process.argv.includes('--smoke')
for(const [index,arm] of (quick?['B']:['A','B','B','A']).entries()){
  const build=builds[arm],paper=launch(build),batch=[]
  try{
    await paper.start()
    for(const n of quick?[1]:[1,4,8]){
      const row=await trial(build,paper,arm,n,index+1)
      batch.push(row)
      output.runs.push(row)
      save()
    }
  }finally{await paper.stop()}
  const ticks=readFileSync(join(build.config.home,'ticks.csv'),'utf8').trim().split('\n').map(l=>l.split(',').map(Number))
  for(const row of batch)row.tickMs=stats(ticks.filter(([t])=>t>=row.start&&t<=row.end).map(([,value])=>value))
  save()
}
for(const row of output.runs){
  assert.equal(row.errors,0,row.failure)
  assert.equal(row.wrong,0)
  assert.equal(row.fresh.n+row.cache.n,120)
  assert(row.tickMs.n>50)
}
