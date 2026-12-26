import { randomUUID } from 'node:crypto'
import { Failure,requireThat } from './core.mjs'

export const channel='agentlab:inspect'

// One ordered lane per connection. Only unsent reads may share a packet.
// Never serve a snapshot taken before a later request was enqueued.
export class Observer {
  queue=[]
  active=null
  closed=false
  stats={requests:0,packets:0,merged:0,retries:0}

  constructor(send){
    this.send=send
  }

  read(blocks=[],signal,mask=15){
    requireThat(!this.closed,'DISCONNECTED')
    requireThat(blocks.length<=32,'TOO_MANY_BLOCKS')
    requireThat(this.queue.length<64,'OBSERVER_BUSY')
    if(signal?.aborted)throw new Failure('CANCELLED')
    this.stats.requests++
    return new Promise((resolve,reject)=>{
      const job={blocks,mask}
      const abort=()=>job.end(new Failure('CANCELLED'))
      const timer=setTimeout(()=>job.end(new Failure('OBSERVER_UNAVAILABLE',
        'Check the Observer version, permission and plugin messaging.')),3200)
      job.end=(error,value)=>{
        if(job.done)return
        job.done=true
        clearTimeout(timer)
        signal?.removeEventListener('abort',abort)
        if(error)reject(error)
        else resolve(value)
        if(this.active?.jobs.every(j=>j.done))this.release()
      }
      signal?.addEventListener('abort',abort,{once:true})
      this.queue.push(job)
      this.schedule()
    })
  }

  schedule(){
    if(!this.closed && !this.active && !this.next && this.queue.length){
      this.next=setTimeout(()=>{this.next=null;this.flush()},1)
    }
  }

  flush(){
    const coords=new Map(),jobs=[]
    while(this.queue.length){
      const job=this.queue[0]
      if(job.done){this.queue.shift();continue}
      const keys=job.blocks.map(pos=>pos.join(' '))
      if(new Set([...coords.keys(),...keys]).size>32)break
      job.index=keys.map(k=>{
        if(!coords.has(k))coords.set(k,coords.size)
        return coords.get(k)
      })
      jobs.push(this.queue.shift())
    }
    if(!jobs.length)return
    this.stats.merged+=jobs.length-1
    const nonce=randomUUID()
    const mask=jobs.reduce((bits,j)=>bits|j.mask,0)
    const flags=this.select&&mask!==15?['s'+mask]:coords.size>1?['b']:[]
    const wire=[nonce,...flags,...coords.keys()].join(' ')
    const batch={nonce,jobs,size:coords.size}
    this.active=batch
    const dispatch=()=>{
      if(this.active!==batch)return
      try{
        this.stats.packets++
        this.send(Buffer.from(wire,'ascii'))
      }catch(error){for(const j of jobs)j.end(error)}
    }
    batch.retry=setInterval(()=>{this.stats.retries++;dispatch()},350)
    dispatch()
  }

  receive(reply){
    const batch=this.active
    if(!batch || reply?.nonce!==batch.nonce)return
    if(reply.select===1)this.select=true
    const values=batch.size>1?reply.blocks:batch.size?[reply.block??null]:[]
    const valid=Array.isArray(values) && values.length===batch.size &&
      values.every(v=>v===null||typeof v==='string'&&v.length<=120)
    for(const job of batch.jobs){
      if(reply.overflow===true){job.end(new Failure('OBSERVER_LIMIT','Narrow the requested sections or coordinates.'));continue}
      if(!valid){job.end(new Failure('INVALID_OBSERVATION'));continue}
      const blocks=job.index.map(i=>values[i])
      job.end(null,{...reply,blocks,block:blocks[0]})
    }
  }

  release(){
    clearInterval(this.active.retry)
    this.active=null
    this.schedule()
  }

  close(){
    this.closed=true
    clearTimeout(this.next)
    for(const job of [...this.queue,...(this.active?.jobs||[])])job.end(new Failure('DISCONNECTED'))
    this.queue=[]
  }
}

export function markerFor(snapshot,session){
  if(typeof snapshot.generation!=='string' || !Number.isSafeInteger(snapshot.eventCursor))return undefined
  return {generation:snapshot.generation,session,after:snapshot.eventCursor}
}

export function paperEvents(snapshot,mark){
  const next=snapshot.paperMarker
  requireThat(next,'OBSERVER_UPGRADE_REQUIRED')
  requireThat(mark.session===next.session && mark.generation===next.generation &&
    mark.after<=next.after,'STALE_CURSOR','Read a new Paper marker after a restart or reconnect.')
  requireThat(mark.after>=snapshot.droppedThrough,'TRACE_GAP','The Paper event ring wrapped. Resume from the supplied snapshot.',
    {historyComplete:false,resynchronized:{...snapshot,events:[]}})
  return snapshot.events.filter(e=>e.seq>mark.after)
}
