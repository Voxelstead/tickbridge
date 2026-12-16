import { createHmac,randomUUID } from 'node:crypto'
import { Failure,requireThat } from './core.mjs'
import { capture,compare,voxels } from './terrain.mjs'

const channel='tickbridge:studio'
export function encodeEdit(paper,p,g,nonce,undo){
  const b=p.live
  requireThat(paper?.cfg.studio&&p.cfg.managed&&paper.studioKey&&p.cfg.allow.includes('build'),'STUDIO_DISABLED')
  requireThat(g.kind==='model'&&g.baseline,'UNBUILDABLE_MODEL','Review mc_model.diff and create a valid plan.')
  const head=Buffer.alloc(113)
  head.writeInt32BE(++paper.sequence)
  head.write(b.player.uuid,4,36,'ascii')
  head.write(nonce,40,36,'ascii')
  head.write(g.ref,76,36,'ascii')
  head[112]=Number(undo)
  const parts=[head]
  if(!undo){
    const diff=compare(p,g,{limit:4})
    requireThat(diff.ready,'STALE_EDIT','Review conflicts and recompile the model.',diff)
    const current=capture(p,g)
    const palette=new Map(),rows=[]
    for(const {at,state} of voxels(b.registry,g,true)){
      const index=(at[1]*g.size[2]+at[2])*g.size[0]+at[0]
      const existing=current.ids[index]===state.id
      requireThat(!diff.totals.missing||g.baseline[index]===current.ids[index],'STALE_EDIT','The preview changed. Recompile.')
      if(!palette.has(state.key))palette.set(state.key,palette.size)
      rows.push(...at,palette.get(state.key)+(existing?128:0))
    }
    const meta=Buffer.alloc(15)
    g.origin.forEach((v,i)=>meta.writeInt32BE(v,i*4))
    meta.writeUInt16BE(rows.length/4,12)
    meta[14]=palette.size
    parts.push(meta)
    for(const name of palette.keys()){
      requireThat(name.length<=255,'STUDIO_LIMIT')
      parts.push(Buffer.from([name.length]),Buffer.from(name,'ascii'))
    }
    parts.push(Buffer.from(rows))
  }
  const bytes=Buffer.concat(parts)
  requireThat(bytes.length+32<=32766,'STUDIO_LIMIT','Use a smaller palette or region.')
  return Buffer.concat([createHmac('sha256',paper.studioKey).update(bytes).digest(),bytes])
}

export async function construct(paper,p,g,op,signal){
  const b=p.live,nonce=randomUUID(),undo=op==='undo'
  const data=encodeEdit(paper,p,g,nonce,undo)
  const reply=await new Promise((resolve,reject)=>{
    const cancel=()=>end(new Failure('CANCELLED'))
    const disconnected=()=>end(new Failure('DISCONNECTED','Reconcile the world before another edit.'))
    const timer=setTimeout(()=>end(new Failure('TIMEOUT_UNKNOWN_OUTCOME','Read mc_compare before retrying.')),5000)
    function end(error,result){
      b._client.off('custom_payload',receive)
      b.off('end',disconnected)
      signal?.removeEventListener('abort',cancel)
      clearTimeout(timer)
      if(error)reject(error)
      else resolve(result)
    }
    function receive(packet){
      if(packet.channel!==channel||packet.data?.length>1024)return
      try{
        const result=JSON.parse(packet.data.toString('utf8'))
        if(result.nonce!==nonce||result.uuid!==b.player.uuid)return
        if(result.error)end(new Failure(result.error))
        else end(null,result)
      }catch{}
    }
    b._client.on('custom_payload',receive)
    b.once('end',disconnected)
    signal?.addEventListener('abort',cancel,{once:true})
    if(signal?.aborted)return cancel()
    try{b._client.write('custom_payload',{channel,data})}catch(e){end(e)}
  })
  const {tick,changed,verified,undoable,serverMicros}=reply
  const expected=undo?g.baseline:g.ids
  let synced=false
  try{
    await p.changes.wait(()=>{
      if(p.bot!==b)throw new Failure('DISCONNECTED')
      const current=capture(p,g)
      return g.ids.every((id,i)=>id<0||current.ids[i]===expected[i])
    },2000,signal)
    synced=true
  }catch(e){if(e.code!=='CONDITION_TIMEOUT')throw e}
  return {op,ref:g.ref,changed,verified,tick,serverMicros,undoable,synced}
}
