import { performance } from 'node:perf_hooks'
import { Failure, failure, requireThat } from './core.mjs'
import { authorize } from './contracts.mjs'

const captures=['shop','open_container','click','select','transfer','activate','interact','command']
const relative=['since_checkpoint','elapsed_ticks']

// Validate all participants and permissions before any operation, including
// the last lane of a parallel group. Each lane needs its own player.
export function preparePlan(cfg,lookup,steps,checkSession=true){
  const members=new Map(),groups=[],labels=new Set(),checkpoints=new Set(),actions=new Set()
  for(const [index,step] of steps.entries()){
    const p=lookup(step.player)
    if(checkSession){
      requireThat(p.connected,'NOT_CONNECTED',step.player)
      requireThat(!p.operation && !p.plan,'BUSY')
    }
    members.set(step.player,p)
    if(step.action){
      authorize(cfg,step.action)
      actions.add(p)
    }
    const op=step.expect?.op
    if(step.checkpoint||op?.startsWith('paper_')||relative.includes(op))requireThat(cfg.observer,'OBSERVER_DISABLED')
    if(relative.includes(op))requireThat(checkpoints.has(p),'MISSING_CHECKPOINT')
    if(op==='response')requireThat(actions.has(p),'MISSING_ACTION')
    if(step.checkpoint)checkpoints.add(p)
    const tag=step.together
    if(!tag || tag!==groups.at(-1)?.[0].step.together){
      requireThat(!tag||!labels.has(tag),'NONCONTIGUOUS_GROUP')
      if(tag)labels.add(tag)
      groups.push([])
    }
    const group=groups.at(-1)
    requireThat(!group.some(lane=>lane.p===p),'DUPLICATE_LANE','Each parallel step needs a different player.')
    group.push({index,p,step})
  }
  return {members,groups}
}

export async function scenario(cfg,lookup,steps,signal){
  const {members,groups}=preparePlan(cfg,lookup,steps)
  const controller=new AbortController()
  const abort=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  for(const p of members.values())p.plan=controller
  const views=new Map(),checkpoints=new Map(),actions=new Map()
  const done=[]
  const start=performance.now()
  const elapsed=()=>+(performance.now()-start).toFixed(2)
  async function run({index,p,step}){
    const row={index,player:p.name,together:step.together,startedMs:elapsed()}
    const before=p.journal.mark()
    try{
      requireThat(!abort.aborted,'CANCELLED')
      if(step.checkpoint){
        const {paperMarker,tick}=await p.inspect(undefined,abort)
        requireThat(paperMarker,'OBSERVER_UPGRADE_REQUIRED')
        checkpoints.set(p,{paperMarker,tick})
        Object.assign(row,{paperMarker,tick})
      }else if(step.action){
        const action={...step.action}
        if(action.ref==='$menu'){
          requireThat(views.has(p),'NO_CAPTURED_MENU','Open or assert a menu first.')
          action.ref=views.get(p)
        }
        const result=await p.act(action,abort,true)
        actions.set(p,result.before)
        if(result.state.menu && captures.includes(action.op))views.set(p,result.state.menu.ref)
        else if(!result.state.menu)views.delete(p)
        Object.assign(row,{op:action.op,effect:result.effect,receipt:result.receipt?.action,clicked:result.clicked})
      }else{
        let expect=step.expect
        if(expect.op==='response')expect={op:'message',contains:expect.contains,...actions.get(p)}
        if(expect.op==='since_checkpoint')expect={...expect,op:'paper_event',since:checkpoints.get(p).paperMarker}
        if(expect.op==='elapsed_ticks'){
          const {paperMarker,tick}=checkpoints.get(p)
          expect={op:'paper_tick',generation:paperMarker.generation,atLeast:tick+expect.count}
        }
        const result=await p.wait(expect,step.timeoutMs,abort)
        if(['menu','locator'].includes(step.expect.op))views.set(p,p.ref)
        Object.assign(row,{assertion:step.expect.op,actual:result.actual,evidence:result.evidence})
      }
    }catch(error){
      row.reason=failure(error)
      row.from=before
      if(p.connected){
        const s=p.state()
        row.observed={position:s.position,health:s.health,menu:s.menu?.title,held:s.held?.name,
          inventory:s.inventory.map(i=>[i.name,i.count])}
      }
    }
    row.elapsedMs=+(elapsed()-row.startedMs).toFixed(2)
    row.marker=p.journal.mark()
    return row
  }
  try{
    for(const group of groups){
      // A failure cannot undo another lane's click. Drain all started work
      // before releasing player reservations and report every outcome.
      const rows=await Promise.all(group.map(run))
      done.push(...rows.filter(row=>!row.reason))
      const failed=rows.filter(row=>row.reason)
      if(failed.length){
        const first=failed[0]
        throw new Failure('STEP_FAILED','Check detail.index (zero-based). Earlier changes are retained.',
          {...first,done,otherFailures:failed.slice(1)})
      }
    }
    const assertions=done.filter(row=>row.assertion).length
    return {passed:true,assertions,steps:done,elapsedMs:elapsed(),
      unconfirmed:done.filter(row=>row.effect?.status==='unconfirmed').map(row=>row.index)}
  }finally{for(const p of members.values())p.plan=undefined}
}
