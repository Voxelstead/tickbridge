import { setTimeout as sleep } from 'node:timers/promises'
import { Failure, itemCount, point, range, requireThat } from './core.mjs'
import { paperEvents } from './observer.mjs'
import { matching, screen, unique } from './menu.mjs'
import { blueprint, goalFor, sides } from './planning.mjs'

export async function waitCondition(p,c,timeout,signal) {
  const b=p.live
  let actual
  try{
    await p.changes.wait(async inner=>{
      requireThat(p.bot===b,'DISCONNECTED')
      switch(c.op){
        case 'paper_block':
        case 'paper_event':
        case 'paper_tick':
        case 'paper_plugin':
        case 'paper_inventory': {
          const snap=await p.inspect(c.at,inner)
          if(c.op==='paper_tick'){
            requireThat(snap.paperMarker?.generation===c.generation,'STALE_CURSOR')
            actual=snap.tick
            if(actual>=c.atLeast)return true
            // Recheck the real tick after an estimate. A slow server must never pass early.
            if(c.atLeast-actual>2)await sleep(Math.min(1000,(c.atLeast-actual-1)*50),undefined,{signal:inner})
            return false
          }
          if(c.op==='paper_event'){
            const rows=paperEvents(snap,c.since)
            const event=rows.find(e=>e.action===c.action && (c.target===undefined||c.target===e.target) &&
              (c.cancelled===undefined||c.cancelled===e.cancelled))
            actual=event||{checked:rows.length,marker:snap.paperMarker}
            return !!event
          }
          if(c.op==='paper_plugin'){
            actual=Object.hasOwn(snap.plugins||{},c.plugin)?snap.plugins[c.plugin].enabled:null
            return actual===c.enabled
          }
          if(c.op==='paper_block'){
            actual=snap.block
            return actual==='minecraft:'+c.expected
          }
          actual=snap.inventory['minecraft:'+c.item]??0
          return c.atLeast?actual>=c.count:actual===c.count
        }
        case 'inventory':
          actual=itemCount((b.currentWindow||b.inventory).items(),c.item)
          return c.atLeast?actual>=c.count:actual===c.count
        case 'health':
          actual=b.health
          return actual>=(c.min??0) && actual<=(c.max??Infinity)
        case 'held':
          actual=b.heldItem?.name??null
          return actual===c.item
        case 'entity': {
          actual=p.scan({kind:'entities',match:c.name,radius:c.radius,limit:1}).entities[0]??null
          return !!actual
        }
        case 'dimension':
          actual=b.game.dimension
          return actual===c.name
        case 'locator': {
          const hits=matching(b.currentWindow?screen(b.currentWindow,p.ref):null,c.selector)
          actual=hits.length?unique(hits):null
          return !!actual
        }
        case 'menu': {
          const menu=b.currentWindow
          actual=menu?.slots.slice(0,menu.inventoryStart).filter(Boolean).map(({name,slot})=>({name,slot})) || []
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
    },timeout,signal,c.op.startsWith('paper_'))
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
  const receipt=actions=>p.changes.wait(()=>{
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
    }else if(p.cfg.observer){
      // Paper sends a slot correction after a cancelled vanilla click. Return
      // the revision after that correction, never the predicted local view.
      await p.inspect(undefined,signal)
    }
    return {receipt:result}
  }
  b.chat(a.op==='home'?'/labhome':'/labbalance')
  const result=await receipt([a.op==='home'?'HOME':'STATE'])
  if(a.op==='home')await p.changes.wait(()=>Math.floor(b.entity.position.x)===result.x &&
    Math.floor(b.entity.position.z)===result.z,3000,signal)
  return {receipt:result}
}

export async function perform(p,a,signal) {
  const b=p.live
  const {Vec3}=p.driver
  if(!['click','select','transfer','close','buy','balance','chat','command'].includes(a.op))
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
      const start=b.entity.position.clone()
      const control=a.op==='jump'?'jump':a.direction
      try{
        b.setControlState(control,true)
        await sleep(a.ms??150,undefined,{signal})
      }finally{ b.clearControlStates() }
      const moved=()=>a.op==='jump'?Math.abs(b.entity.position.y-start.y)>0.01:
        Math.hypot(b.entity.position.x-start.x,b.entity.position.z-start.z)>0.01
      if(!moved())await p.changes.wait(moved,450,signal)
      return {from:point(start),to:point(b.entity.position)}
    }
    case 'goto': {
      const goal=goalFor(p,a.at,a.radius)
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
    case 'hotbar':
      b.setQuickBarSlot(a.slot)
      break
    case 'unequip':
      await b.unequip(a.destination)
      break
    case 'consume':
      requireThat(b.heldItem?.name===a.expected,'HELD_ITEM_CHANGED')
      requireThat(Object.hasOwn(b.registry.foodsByName||{},a.expected),'NOT_FOOD')
      await b.consume()
      break
    case 'use':
      requireThat(b.heldItem?.name===a.expected,'HELD_ITEM_CHANGED')
      try{
        b.activateItem()
        await sleep(a.ms,undefined,{signal})
      }finally{b.deactivateItem()}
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
    case 'build': {
      const plan=blueprint(p,a.blocks)
      requireThat(plan.ready,'INVALID_BLUEPRINT','Review the missing items and invalid cells.',plan)
      const epoch=p.epoch
      const completed=[]
      for(const action of plan.actions){
        requireThat(!signal.aborted && b===p.bot && epoch===p.epoch,'CANCELLED')
        try{await perform(p,action,signal)}
        catch(error){throw new Failure('BUILD_INTERRUPTED','Check the world before resuming.',
          {completed,at:action.at,reason:error.code||'ACTION_FAILED'})}
        completed.push(action.at)
      }
      let verified=false
      if(p.cfg.observer){
        const now=await p.inspect(undefined,signal,a.blocks.map(block=>block.at))
        const mismatches=a.blocks.filter((block,i)=>now.blocks[i]!=='minecraft:'+block.item)
        requireThat(!mismatches.length,'BUILD_MISMATCH','Paper reported different blocks.',{completed,mismatches})
        verified=true
      }
      return {completed,existing:plan.existing,verified}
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
    case 'open_container': {
      const block=nearby(p,a.at,a.expected)
      requireThat(['chest','trapped_chest','barrel','ender_chest','hopper','dispenser','dropper',
        'shulker_box'].includes(block.name)||block.name.endsWith('_shulker_box'),'NOT_STORAGE')
      const w=await b.openContainer(block)
      requireThat(w===b.currentWindow && p.bot===b,'STALE_VIEW')
      p.storageWindow=w
      break
    }
    case 'transfer': {
      const w=view(p,a.ref)
      requireThat(w===p.storageWindow,'NOT_STORAGE','Use open_container first.')
      requireThat(!w.selectedItem,'CURSOR_OCCUPIED')
      const type=b.registry.itemsByName[a.item]?.id
      requireThat(Number.isInteger(type),'UNKNOWN_ITEM')
      const contents=()=>itemCount(w.containerItems(),a.item)
      const held=()=>itemCount(w.items(),a.item)
      const from=contents(),start=held(),delta=a.direction==='deposit'?a.count:-a.count
      requireThat(from+delta>=0 && start-delta>=0,'INSUFFICIENT_ITEMS')
      await w[a.direction](type,null,a.count)
      if(p.cfg.observer){
        const snapshot=await p.inspect(undefined,signal)
        const actual=snapshot.inventory['minecraft:'+a.item]??0
        requireThat(actual===start-delta,'TRANSFER_MISMATCH','Inspect before retrying.',{expected:start-delta,actual})
      }
      await p.changes.wait(()=>{
        requireThat(b.currentWindow===w && p.bot===b,'STALE_VIEW')
        return contents()===from+delta && held()===start-delta
      },3000,signal)
      return {containerCount:contents(),playerCount:held()}
    }
    case 'select':
    case 'click': {
      const w=view(p,a.ref)
      const target=a.op==='select'?unique(matching(screen(w,p.ref),a.selector)):{slot:a.slot,name:a.expected}
      requireThat(w.slots[target.slot]?.name===target.name,'SLOT_CHANGED')
      await b.clickWindow(target.slot,a.button==='right'?1:0,a.button==='shift_left'?1:0)
      return {clicked:target.slot}
    }
    case 'close':
      b.closeWindow(view(p,a.ref))
      await waitCondition(p,{op:'closed'},2500,signal)
      break
    default: throw new Failure('UNSUPPORTED_ACTION')
  }
  return {}
}
