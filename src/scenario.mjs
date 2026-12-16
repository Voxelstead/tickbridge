import { Failure, failure, requireThat } from './core.mjs'
import { authorize } from './contracts.mjs'

// Preflight the complete plan before making the first change. A second player's
// denied command must not be discovered after the first player's purchase.
export async function scenario(cfg,lookup,steps,signal) {
  const members=new Map()
  for (const step of steps) {
    const p=lookup(step.player)
    requireThat(p.connected,'NOT_CONNECTED',step.player)
    requireThat(!p.operation && !p.plan,'BUSY')
    members.set(step.player,p)
    if(step.action) authorize(cfg,step.action)
    if(step.expect?.op.startsWith('paper_')) requireThat(cfg.observer,'OBSERVER_DISABLED')
  }
  const controller=new AbortController()
  const abort=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  for(const p of members.values()) p.plan=controller
  const views=new Map()
  const done=[]
  try{
    for(const [index,step] of steps.entries()){
      const p=members.get(step.player)
      try{
        requireThat(!abort.aborted,'CANCELLED')
        if(step.action){
          const action={...step.action}
          if(action.ref==='$menu'){
            requireThat(views.has(step.player),'NO_CAPTURED_MENU','Open or assert a menu first.')
            action.ref=views.get(step.player)
          }
          const result=await p.act(action,abort)
          if(result.state.menu && ['shop','click','activate','interact','command'].includes(action.op))
            views.set(step.player,result.state.menu.ref)
          else if(!result.state.menu) views.delete(step.player)
          done.push({index,player:p.name,op:action.op,receipt:result.receipt?.action,marker:result.state.marker})
        }else{
          const result=await p.wait(step.expect,step.timeoutMs,abort)
          if(step.expect.op==='menu')views.set(step.player,p.state().menu.ref)
          done.push({index,player:p.name,assertion:step.expect.op,actual:result.actual,marker:result.marker})
        }
      }catch(e){
        throw new Failure('STEP_FAILED','Check detail.index (zero-based). Earlier changes are retained.',
          {index,player:p.name,reason:failure(e),done})
      }
    }
    return {passed:true,steps:done}
  }finally{for(const p of members.values())p.plan=undefined}
}
