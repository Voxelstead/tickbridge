// Tiny dependency test for Asterfall. Only the listed families are known.
// Group-by-island stays intact. A cycle needs a split or a joined plan.
import assert from 'node:assert/strict'
import {state} from '../canvas.mjs'
const plants=new Set(['poppy','dandelion','short_grass','oxeye_daisy','fern','cornflower','orange_tulip'])
export function rule({name,props}){
  if(name==='lantern')return props.hanging==='true'?'hang':'stand'
  if(name==='pale_hanging_moss')return 'moss'
  if(plants.has(name))return 'plant'
}

export function sequence(tiles,order){
  assert(['layers','supports'].includes(order))
  const owner=new Map(),edges=new Map()
  for(const t of tiles)for(const k of t.cells.keys()){
    assert(!owner.has(k))
    owner.set(k,t)
  }
  for(const t of tiles){
    const dependencies=new Map()
    for(const [k,id]of t.cells){
      const type=rule(state(id))
      if(!type)continue
      const next=owner.get(k+((type==='hang'||type==='moss')?65536:-65536))
      assert(next&&next.group===t.group,'requires a support in the same island')
      if(next!==t)dependencies.set(next,(dependencies.get(next)??0)+1)
    }
    edges.set(t,dependencies)
  }
  const done=new Set(),sorted=[]
  const stages=[]
  for(const list of Object.values(Object.groupBy(tiles,t=>t.group))){
    for(let i=0;i<list.length;i++){
      const target=list.find(t=>!done.has(t)&&(order==='layers'||[...edges.get(t).keys()].every(v=>done.has(v))))
      assert(target,'cyclic supports, cannot place an entire tile safely')
      sorted.push(target)
      done.add(target)
      let missing=0
      for(const t of done)for(const [adjacent,count]of edges.get(t))if(!done.has(adjacent))missing+=count
      stages.push({name:target.name,requires:[...edges.get(target)].map(([t,n])=>[t.name,n]),missing})
    }
  }
  assert.equal(tiles.length,sorted.length)
  return {sorted,stages}
}
