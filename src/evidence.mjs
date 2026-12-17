import { performance } from 'node:perf_hooks'
import { requireThat } from './core.mjs'

// One budget per MCP process, shared by every player. Never wait behind a
// long poll to ask about status or to interrupt an operation.
export class Admission {
  constructor({limit=32,rate=80,burst=192,now=()=>performance.now()}={}){
    Object.assign(this,{limit,rate,burst,now,active:0,rejected:0,tokens:burst,at:now()})
  }
  enter(key){
    if(['status','cancel','metrics'].includes(key))return ()=>{}
    const now=this.now()
    this.tokens=Math.min(this.burst,this.tokens+(now-this.at)*this.rate/1000)
    this.at=now
    const cost=['view','construct','scenario','survey','model'].includes(key)?4:1
    if(this.active>=this.limit||this.tokens<cost){
      this.rejected++
      requireThat(false,'OVERLOADED','Retry reads after a short delay. No operation was started.')
    }
    this.active++
    this.tokens-=cost
    return ()=>{this.active--}
  }
  status(){return {active:this.active,limit:this.limit,rate:this.rate,rejected:this.rejected}}
}

export function evidence(source,coverage,observedAt=Date.now(),extra={}){
  return {source,coverage,observedAt,ageMs:Math.max(0,Date.now()-observedAt),...extra}
}

export function fence(p){
  const bot=p.bot, epoch=p.epoch, session=p.journal.session, dimension=bot?.game?.dimension
  return ()=>requireThat(p.bot===bot&&p.epoch===epoch&&p.journal.session===session&&
    bot?.game?.dimension===dimension,'STALE_OBSERVATION','Refresh state in the current world before continuing.')
}

export async function events(p,args,signal){
  const check=fence(p)
  try{
    const page=await p.journal.read(args,args.kinds?e=>args.kinds.includes(e.kind):null,signal)
    check()
    return page
  }catch(error){
    if(error.code!=='TRACE_GAP')throw error
    check()
    const state=p.state()
    return {session:state.marker.session,cursor:state.marker.after,events:[],more:false,
      gap:true,historyComplete:false,resynchronized:state}
  }
}

// A completed transport operation is distinct from an observed game result.
export function effect(action,result){
  if(result.receipt)return {status:['DENIED','SOLD_OUT'].includes(result.receipt.action)?'rejected':'confirmed',
    evidence:evidence('server',result.receipt.action,result.receipt.time)}
  if(result.verified)return {status:'confirmed',evidence:evidence('server',action.op)}
  if(['chat','command','interact','activate','use','select','click','consume'].includes(action.op))
    return {status:'unconfirmed',next:'Use mc_wait with the intended postcondition before retrying.'}
  return {status:'observed',evidence:evidence('bot',action.op)}
}
