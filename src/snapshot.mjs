import { item, point } from './core.mjs'

export const sections=['pose','vitals','inventory','menu','plugins','performance','events','blocks']

// A single server tick anchors all selected sections. Read the client's
// loaded blocks only after that reply to minimize skew between the two views.
export async function snapshot(p,{include,blocks},signal){
  const wanted=new Set(include)
  if(blocks.length)wanted.add('blocks')
  const mask=['inventory','plugins','performance','events'].reduce((bits,key,i)=>wanted.has(key)?bits|(1<<i):bits,0)
  const s=await p.inspect(undefined,signal,blocks,mask)
  const b=p.live
  const result={player:p.name,evidence:s.evidence,world:s.world,tick:s.tick,marker:p.journal.mark(),paperMarker:s.paperMarker}
  if(wanted.has('pose'))result.pose={client:point(b.entity.position),server:s.position,
    distance:s.comparison.positionDistance,mode:s.gameMode}
  if(wanted.has('vitals'))result.vitals={health:b.health,serverHealth:s.health,food:b.food,xp:b.experience?.level}
  if(wanted.has('inventory'))result.inventory={held:item(b.heldItem),server:s.inventory,
    differences:s.comparison.inventoryDifferences}
  if(wanted.has('menu'))result.menu={client:p.state().menu,server:s.view}
  if(wanted.has('plugins'))result.plugins=s.plugins
  if(wanted.has('performance'))result.performance={tps:s.tps,mspt:s.mspt,online:s.online}
  if(wanted.has('events'))result.events=s.events
  if(wanted.has('blocks'))result.blocks=blocks.map((at,i)=>{
    const seen=b.blockAt(new p.driver.Vec3(...at),false)
    const client=seen?'minecraft:'+seen.name:null,server=s.blocks[i]
    return {at,client,server,matches:client&&server?client===server:null}
  })
  return result
}

// The driver registry is immutable for the lifetime of a server process.
export function registrySearch(data){
  const index=new Map()
  return ({kind,query,limit})=>{
    if(!index.has(kind)){
      index.set(kind,Object.values(data[kind]).filter(i=>i.name)
        .sort((a,b)=>a.name.length-b.name.length||a.name.localeCompare(b.name))
        .map(({name,id,displayName,stackSize,diggable})=>({name,id,displayName,stackSize,diggable})))
    }
    const results=[]
    let count=0
    for(const entry of index.get(kind))if(entry.name.includes(query)){
      count++
      if(results.length<limit)results.push(entry)
    }
    return {count,results}
  }
}
