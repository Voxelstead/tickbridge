import { setImmediate as yieldLoop } from 'node:timers/promises'
import { itemCount, point, range, requireThat } from './core.mjs'

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const air=new Set(['air','cave_air','void_air'])

// Palette-encoded horizontal slice. WorldSync returns state 0 for an unloaded
// column too, so test column presence before decoding any of its states.
export function mapSlice(p,{radius,at}){
  const b=p.live
  const center=at?new p.driver.Vec3(...at):b.entity.position.floored()
  requireThat(center.distanceTo(b.entity.position)<=24,'OUT_OF_RANGE')
  const origin=center.offset(-radius,0,-radius)
  const codes=new Map(),rows=[]
  const legend={'.':'air','?':'unloaded','+':'other'}
  const pos=origin.clone()
  for(let dz=0;dz<=radius*2;dz++){
    pos.z=origin.z+dz
    let row=''
    for(let dx=0;dx<=radius*2;dx++){
      pos.x=origin.x+dx
      if(!b.world.getColumnAt(pos)){row+='?';continue}
      const name=b.registry.blocksByStateId[b.world.getBlockStateId(pos)]?.name
      if(!name){row+='?';continue}
      if(air.has(name)){row+='.';continue}
      if(!codes.has(name)&&codes.size<alphabet.length){
        const code=alphabet[codes.size]
        codes.set(name,code)
        legend[code]=name
      }
      row+=codes.get(name)??'+'
    }
    rows.push(row)
  }
  return {origin:point(origin),axes:'columns +x east, rows +z south',player:point(b.entity.position),
    dimension:b.game.dimension,rows,legend}
}

export function movementPolicy(p){
  const movements=new p.driver.Movements(p.live)
  Object.assign(movements,{canDig:false,scafoldingBlocks:[],allow1by1towers:false,
    allowParkour:false,allowSprinting:false,canOpenDoors:false,maxDropDown:2})
  return movements
}

export function goalFor(p,at,radius){
  requireThat(range(p.live.entity.position,at)<=48,'OUT_OF_RANGE')
  const {GoalBlock,GoalNear}=p.driver.goals
  return radius===0?new GoalBlock(...at):new GoalNear(...at,radius)
}

export async function route(p,{at,radius},signal){
  const b=p.live
  requireThat(!p.planning,'BUSY','One route preview can run per player.')
  p.planning=true
  try{
    const goal=goalFor(p,at,radius)
    const start=b.entity.position.clone()
    const dimension=b.game.dimension
    // An independent generator avoids changing the pathfinder's active goal.
    const options={timeout:350,tickTimeout:8,searchRadius:64,optimizePath:false}
    const search=b.pathfinder.getPathFromTo(movementPolicy(p),start,goal,options)
    for(const {result} of search){
      requireThat(!signal?.aborted,'CANCELLED')
      requireThat(p.bot===b && b.game.dimension===dimension,'DISCONNECTED')
      if(result.status==='partial'){await yieldLoop();continue}
      const path=result.path
      return {from:point(start),at,radius,status:result.status,reachable:result.status==='success',
        cost:result.cost,visited:result.visitedNodes,computeMs:+result.time.toFixed(2),length:path.length,
        waypoints:path.slice(0,96).map(point),truncated:path.length>96,
        moved:!start.floored().equals(b.entity.position.floored())}
    }
    throw Error('Pathfinder returned no result')
  }finally{p.planning=false}
}

export function recipes(p,{item,times,limit}){
  const b=p.live
  const id=b.registry.itemsByName[item]?.id
  requireThat(Number.isInteger(id),'UNKNOWN_ITEM')
  const inventory=b.inventory.items()
  const owned=new Map()
  for(const stack of inventory)owned.set(stack.type,(owned.get(stack.type)??0)+stack.count)
  const options=b.recipesAll(id,null,true).map(recipe=>{
    const ingredients=recipe.delta.filter(d=>d.count<0).map(d=>{
      const need=-d.count*times,have=owned.get(d.id)??0
      return {name:b.registry.items[d.id]?.name,need,have,missing:Math.max(0,need-have)}
    })
    return {produces:recipe.result.count*times,table:recipe.requiresTable,ingredients,
      missing:ingredients.reduce((n,i)=>n+i.missing,0)}
  }).sort((a,b)=>a.missing-b.missing||Number(a.table)-Number(b.table)||b.produces-a.produces)
  const table=options.some(o=>o.table)?b.findBlock({matching:b.registry.blocksByName.crafting_table.id,maxDistance:4.8}):null
  return {item,times,total:options.length,table:table?point(table.position):null,
    options:options.slice(0,limit).map(o=>({...o,ready:o.missing===0&&(!o.table||!!table)}))}
}

export const sides={down:[0,-1,0],north:[0,0,-1],south:[0,0,1],west:[-1,0,0],east:[1,0,0],up:[0,1,0]}

// Produce a reviewable, idempotent plan. Occupied cells are never replaced.
// Recompute the plan when building, then validate each placement again.
export function blueprint(p,blocks){
  const b=p.live
  const pending=new Map(),placed=new Map(),actions=[],existing=[],errors=[]
  const needs=new Map()
  for(const {at,item} of blocks){
    const key=at.join()
    requireThat(!pending.has(key),'DUPLICATE_POSITION')
    pending.set(key,{at,item})
  }
  for(const [key,{at,item}] of pending){
    const pos=new p.driver.Vec3(...at)
    const block=range(b.entity.position,at)<=4.8?b.blockAt(pos,false):null
    if(block?.name===item){existing.push(at);pending.delete(key);continue}
    const type=b.registry.blocksByName[item]
    const occupied=Object.values(b.entities).some(e=>e.position && (e===b.entity||e.type==='player') &&
      Math.abs(e.position.x-at[0]-.5)<.8 && Math.abs(e.position.z-at[2]-.5)<.8 &&
      at[1]+1>e.position.y && at[1]<e.position.y+1.8)
    const reason=!block?'OUT_OF_REACH':block.name!=='air'?'OCCUPIED':occupied?'PLAYER_IN_CELL':
      type?.boundingBox!=='block'||!Object.hasOwn(b.registry.itemsByName,item)?'UNSUPPORTED_BLOCK':null
    if(reason){errors.push({at,reason,actual:block?.name});pending.delete(key);continue}
    needs.set(item,(needs.get(item)??0)+1)
  }
  const inventory=b.inventory.items()
  const materials=Array.from(needs,([item,need])=>({item,need,have:itemCount(inventory,item)}))
  for(const m of materials)if(m.have<m.need)errors.push({...m,reason:'MISSING_ITEM'})
  while(pending.size){
    const before=pending.size
    for(const [key,{at,item}] of pending){
      const pos=new p.driver.Vec3(...at)
      const against=Object.keys(sides).find(side=>{
        const adj=pos.offset(...sides[side])
        if(adj.distanceTo(b.entity.position)>4.8)return false
        if(placed.has(point(adj).join()))return true
        const base=b.blockAt(adj,false)
        return base?.boundingBox==='block' && !/chest|barrel|door|furnace|crafting_table/.test(base.name)
      })
      if(against){
        actions.push({op:'place',at,item,against})
        placed.set(key,item)
        pending.delete(key)
      }
    }
    if(before===pending.size){
      for(const {at} of pending.values())errors.push({at,reason:'MISSING_SUPPORT'})
      break
    }
  }
  return {ready:!errors.length,materials,existing,actions,errors}
}
