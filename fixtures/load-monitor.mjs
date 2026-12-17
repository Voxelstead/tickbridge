// Node workers inherit --import. Only the main MCP event loop may own the
// sampler or publish results. RSS still includes all threads in this process.
import { Worker, isMainThread, threadId } from 'node:worker_threads'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { existsSync,renameSync,writeFileSync } from 'node:fs'

if(isMainThread&&process.env.TICKBRIDGE_MONITOR)monitor(process.env.TICKBRIDGE_MONITOR)

function monitor(prefix){
  const hist=monitorEventLoopDelay({resolution:1})
  // Keep the raw timer and the time from an actual post to main-thread
  // dispatch. Both measurements use the same code in the baseline and candidate.
  const posts=[]
  const probe=new Worker(`
    const {parentPort}=require('node:worker_threads')
    setInterval(()=>parentPort.postMessage(process.hrtime.bigint()),5)
  `,{eval:true,execArgv:[]})
  let active=false,peak=0
  probe.on('message',sent=>{if(active)posts.push(Number(process.hrtime.bigint()-sent)/1e6)})
  probe.unref()
  const poll=setInterval(()=>{
    const measuring=existsSync(prefix+'.run')
    if(measuring&&!active){
      hist.reset()
      hist.enable()
      writeFileSync(prefix+'.ready','1',{flag:'wx'})
    }
    if(measuring)peak=Math.max(peak,process.memoryUsage.rss())
    if(active&&!measuring){
      clearInterval(poll)
      hist.disable()
      posts.sort((a,b)=>a-b)
      const dispatch={n:posts.length,p95:posts[Math.ceil(posts.length*.95)-1],max:posts.at(-1)}
      writeFileSync(prefix+'.tmp',JSON.stringify({threadId,pid:process.pid,peakRss:peak,p95Ms:hist.percentile(95)/1e6,
        maxMs:hist.max/1e6,dispatch}),{flag:'wx'})
      renameSync(prefix+'.tmp',prefix+'.json')
      probe.terminate()
    }
    active=measuring
  },40)
  poll.unref()
}
