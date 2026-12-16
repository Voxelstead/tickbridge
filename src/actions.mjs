import { setTimeout as sleep } from 'node:timers/promises'
import { Failure, itemCount, point, range, requireThat, until } from './core.mjs'

const sides = {up:[0,1,0],down:[0,-1,0],north:[0,0,-1],south:[0,0,1],west:[-1,0,0],east:[1,0,0]}

export async function waitCondition(p,c,timeout,signal) {
  const b=p.live
  let actual
  try{
    await until(async()=>{
      requireThat(p.bot===b,'DISCONNECTED')
      switch(c.op){
        case 'paper_block':
        case 'paper_inventory': {
          const snap=await p.inspect(c.at,signal)
          if(c.op==='paper_block'){
            actual=snap.block
            return actual==='minecraft:'+c.expected
          }
          actual=snap.inventory['minecraft:'+c.item]??0
          return actual===c.count
        }
        case 'inventory':
          actual=itemCount(b.inventory.items(),c.item)
          return actual===c.count
        case 'menu': {
          const menu=p.state().menu
          actual=menu?.slots.map(({name,slot})=>({name,slot})) || []
          return actual.some(i=>i.name===c.item && (c.slot===undefined||i.slot===c.slot))
        }
        case 'closed':
          actual=!!b.currentWindow
          return !actual
        case 'position':
          actual=point(b.entity.position)
          return range(b.entity.position,c.at)<=c.radius
        case 'block':
          requireThat(range(b.entity.position,c.at)<=32,'OUT_OF_RANGE')
          actual=b.blockAt(new p.driver.Vec3(...c.at),false)?.name??'unloaded'
          return actual===c.expected
        case 'event':
        case 'message': {
          const page=p.journal.page({...c,limit:p.journal.capacity})
          const found=page.events.find(row=>c.op==='event'?row.kind===c.kind:row.text?.includes(c.contains))
          actual=found||{checked:page.events.length}
          return !!found
        }
      }
    },timeout,signal)
    return {matched:true,actual,marker:p.journal.mark()}
  }catch(e){
    if(e.code==='CONDITION_TIMEOUT')throw new Failure(e.code,e.message,{expected:c,actual})
    throw e
  }
}

function nearby(p,at,expected) {
  const b=p.live
  requireThat(range(b.entity.position,at)<=4.8,'OUT_OF_REACH')
  const block=b.blockAt(new p.driver.Vec3(...at))
  requireThat(block,'BLOCK_UNLOADED')
  if(expected)requireThat(block.name===expected,'BLOCK_CHANGED','Inspect the block again.',{expected,actual:block.name})
  return block
}

function stack(b,name) {
  const found=b.inventory.items().find(i=>i.name===name)
  requireThat(found,'MISSING_ITEM',name)
  return found
}

function view(p,ref) {
  const w=p.live.currentWindow
  requireThat(w && ref===p.ref,'STALE_VIEW','Read mc_observe before interacting with a changed menu.')
  return w
}

async function fixture(p,a,signal) {
  const b=p.live
  const mark=p.journal.mark()
  const receipt=actions=>until(()=>{
    requireThat(b===p.bot,'DISCONNECTED')
    return p.journal.page({...mark,limit:256}).events.find(row=>row.kind==='receipt' &&
      row.uuid===b.player?.uuid && actions.includes(row.action))
  },6000,signal)
  if(a.op==='shop'){
    requireThat(!b.currentWindow,'MENU_ALREADY_OPEN')
    b.chat('/labshop')
    await waitCondition(p,{op:'menu',item:p.cfg.item,slot:4},5500,signal)
    p.shopWindow=b.currentWindow
    return {}
  }
  if(a.op==='buy'){
    const w=view(p,a.ref)
    const slot=a.offer==='last'?6:4
    requireThat(w===p.shopWindow && w.slots[slot]?.name===p.cfg.item && w.slots[slot]?.count===4,'WRONG_OFFER')
    await b.clickWindow(slot,0,0)
    const result=await receipt(['BOUGHT','DENIED','SOLD_OUT'])
    if(result.action==='BOUGHT'){
      await waitCondition(p,{op:'closed'},3000,signal)
      await waitCondition(p,{op:'inventory',item:p.cfg.item,count:result.count},3000,signal)
    }
    return {receipt:result}
  }
  b.chat(a.op==='home'?'/labhome':'/labbalance')
  const result=await receipt([a.op==='home'?'HOME':'STATE'])
  if(a.op==='home')await until(()=>Math.floor(b.entity.position.x)===result.x &&
    Math.floor(b.entity.position.z)===result.z,3000,signal)
  return {receipt:result}
}

export async function perform(p,a,signal) {
  const b=p.live
  const {Vec3,goals}=p.driver
  if(!['click','close','buy','balance','chat','command'].includes(a.op))
    requireThat(!b.currentWindow,'MENU_ALREADY_OPEN','Close the current view before continuing.')
  switch(a.op){
    case 'shop': case 'buy': case 'home': case 'balance':
      return fixture(p,a,signal)
    case 'chat': case 'command':
      b.chat(a.text)
      return {sent:true}
    case 'look':
      await b.lookAt(new Vec3(...a.at).offset(0.5,0.5,0.5),true)
      break
    case 'walk': case 'jump': {
      const control=a.op==='jump'?'jump':a.direction
      try{
        b.setControlState(control,true)
        await sleep(a.ms??150,undefined,{signal})
      }finally{ b.clearControlStates() }
      break
    }
    case 'goto': {
      requireThat(range(b.entity.position,a.at)<=48,'OUT_OF_RANGE')
      const goal=a.radius===0?new goals.GoalBlock(...a.at):new goals.GoalNear(...a.at,a.radius)
      try{
        await b.pathfinder.goto(goal)
        requireThat(goal.isEnd(b.entity.position.floored()),'GOAL_NOT_REACHED')
      }finally{
        b.pathfinder.setGoal(null)
        b.clearControlStates()
      }
      break
    }
    case 'equip':
      await b.equip(stack(b,a.item),a.destination)
      break
    case 'craft': {
      const type=b.registry.itemsByName[a.item]?.id
      requireThat(Number.isInteger(type),'UNKNOWN_ITEM')
      const table=a.table?nearby(p,a.table,'crafting_table'):undefined
      const recipes=b.recipesFor(type,null,1,table)
      const count=itemCount(b.inventory.items(),a.item)
      const recipe=recipes.find(r=>r.delta.every(d=>d.count>=0 ||
        b.inventory.count(d.id,d.metadata)>=-d.count*a.times))
      requireThat(recipe,'NO_RECIPE','Check ingredients and crafting table access.')
      await b.craft(recipe,a.times,table)
      const produced=recipe.result.count*a.times
      await waitCondition(p,{op:'inventory',item:a.item,count:count+produced},3000,signal)
      return {produced}
    }
    case 'activate':
      await b.activateBlock(nearby(p,a.at,a.expected))
      break
    case 'interact': {
      const e=b.entities[a.entityId]
      requireThat(e && e!==b.entity && e.name===a.expected,'ENTITY_CHANGED')
      requireThat(e.position.distanceTo(b.entity.position)<=4.5,'OUT_OF_REACH')
      await b.activateEntity(e)
      break
    }
    case 'place': {
      const block=nearby(p,a.at,'air')
      const attach=block.position.offset(...sides[a.against])
      const support=nearby(p,point(attach))
      requireThat(support.boundingBox==='block','MISSING_SUPPORT')
      requireThat(Number.isInteger(b.registry.blocksByName[a.item]?.id),'NOT_A_BLOCK')
      await b.equip(stack(b,a.item),'hand')
      requireThat(p.bot===b && !signal.aborted,'CANCELLED')
      await b.placeBlock(support,block.position.minus(support.position))
      await waitCondition(p,{op:'block',at:a.at,expected:a.item},3500,signal)
      break
    }
    case 'dig': {
      const block=nearby(p,a.at,a.expected)
      requireThat(block.diggable && b.canDigBlock(block),'CANNOT_DIG')
      await b.dig(block)
      await waitCondition(p,{op:'block',at:a.at,expected:'air'},3500,signal)
      break
    }
    case 'click': {
      const w=view(p,a.ref)
      requireThat(w.slots[a.slot]?.name===a.expected,'SLOT_CHANGED')
      await b.clickWindow(a.slot,a.button==='right'?1:0,a.button==='shift_left'?1:0)
      break
    }
    case 'close':
      b.closeWindow(view(p,a.ref))
      await waitCondition(p,{op:'closed'},2500,signal)
      break
    default: throw new Failure('UNSUPPORTED_ACTION')
  }
  return {}
}
