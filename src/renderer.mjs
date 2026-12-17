import { Worker } from 'node:worker_threads'
import { Failure,requireThat } from './core.mjs'

// A single worker owns its registry. Never queue large grid copies behind a
// stalled render. An aborted render cannot publish a late frame to another call.
export class Renderer {
  constructor({id,client}){this.config={id,client}}
  close(){
    const worker=this.worker
    this.worker=undefined
    return worker?.terminate()
  }
  render(grid,args,signal){
    requireThat(!this.busy,'RENDER_BUSY')
    requireThat(!signal?.aborted,'CANCELLED')
    if(!this.worker){
      const worker=new Worker(new URL('./render-worker.mjs',import.meta.url),{workerData:this.config,
        resourceLimits:{maxOldGenerationSizeMb:384}})
      worker.on('error',()=>{if(this.worker===worker)this.worker=undefined})
      worker.on('exit',()=>{if(this.worker===worker)this.worker=undefined})
      this.worker=worker
    }
    const worker=this.worker
    this.busy=true
    return new Promise((resolve,reject)=>{
      const abort=()=>stop('CANCELLED')
      const timer=setTimeout(()=>stop('RENDER_TIMEOUT'),10000)
      const exited=()=>stop('RENDER_FAILED')
      const cleanup=()=>{
        clearTimeout(timer)
        worker.off('message',receive)
        worker.off('exit',exited)
        signal?.removeEventListener('abort',abort)
        this.busy=false
      }
      const stop=code=>{
        cleanup()
        if(worker===this.worker)this.close()
        reject(new Failure(code))
      }
      const receive=({result,failure})=>{
        cleanup()
        if(failure)reject(new Failure(failure.error,failure.message,failure.detail))
        else resolve({...result,image:Buffer.from(result.image)})
      }
      signal?.addEventListener('abort',abort,{once:true})
      worker.once('exit',exited)
      worker.once('message',receive)
      try{worker.postMessage({grid,args})}catch{stop('RENDER_FAILED')}
    })
  }
}
