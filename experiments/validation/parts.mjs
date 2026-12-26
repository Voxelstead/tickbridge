// A fair comparison with the study's 12-file reuse experiment. Material
// choices come from the frozen design, never from unobserved server cells.
import assert from 'node:assert/strict'
import {player} from '../asterfall/mcp.mjs'
import {key,mat,rotate,state,teams,xyz} from '../asterfall/canvas.mjs'
import {recipe} from '../asterfall/tiles.mjs'
import {origin} from './input.mjs'

const stations={red:[0,104,-59],blue:[59,104,0],yellow:[0,104,59],lime:[-59,104,0],
  koi0:[42,104,-36],koi1:[36,104,42],koi2:[-42,104,36],koi3:[-36,104,-42],sol:[0,104,14]}

export async function planWhole(call,report){
  const goal=await call('survey',{player,scene:'whole',origin,format:'support'})
  assert.equal(goal.support.unstable+goal.support.unresolved,0)
  const start=await call('survey',{player,scene:{fill:'air'},origin,size:goal.size,format:'brief'})
  const patch={from:start.ref,to:goal.ref}
  const visits=Object.values(stations)
  const plan=await call('compare',{player,ref:start.ref,against:goal.ref,visits,partition:'batch'})
  assert.equal(plan.changed,82088)
  assert.equal(plan.unknown,0)
  assert.deepEqual(plan.changes,[])
  assert(plan.visits.minimum)
  const jobs=[]
  for(const {at,regions} of plan.visits.route){
    const group=Object.keys(stations).find(k=>stations[k].join()===at.join())
    assert(group)
    for(const i of regions){
      const {origin,size,changes,deltaSha256,adds,op,packets}=plan.regions[i]
      assert.equal(adds,changes)
      assert.equal(op,'apply')
      jobs.push({name:'region'+i,group,count:changes,packets,deltaSha256,
        reviewed:{ref:start.ref,size,patch:{to:goal.ref,origin,size}},
        prepare:()=>call('model',{player,origin,size,live:true,patch,waitMs:9500,summary:true})})
    }
  }
  assert.equal(new Set(jobs.map(j=>j.name)).size,plan.regions.length)
  report.visits=plan.visits
  report.packets=jobs.reduce((n,j)=>n+j.packets,0)
  return jobs
}

// Use a material substitution if it avoids at least two individual
// edits. Residual cells use the original study's ribbon compressor.
function overrides(tile,turn,reference){
  const hist=new Map(),values=new Map()
  for(const [k,id]of tile.cells){
    const cell=reference.get(key(...rotate(xyz(k),turn)))
    const local=mat(cell,-turn)
    assert.equal(mat(local,turn),cell)
    values.set(k,local)
    if(!hist.has(id))hist.set(id,new Map())
    const h=hist.get(id)
    h.set(local,(h.get(local)??0)+1)
  }
  const remap=new Map()
  for(const [id,h]of hist){
    const [winner,n]=[...h].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0]
    if(winner!==id&&n>(h.get(id)??0)+1)remap.set(id,winner)
  }
  for(const [k,id] of tile.cells)if(values.get(k)===(remap.get(id)??id))values.delete(k)
  const pieces=recipe({...tile,cells:values},'ribbons')
  const replace=[...remap].map(([a,b])=>[state(a).key,state(b).key])
  assert(pieces.length<=128&&replace.length<=32)
  return {pieces,replace}
}
export function repeated(call,report,ordered,reference){
  const jobs=[],assets=new Map()
  for(const group of ['red','koi0']){
    for(let turn=0;turn<4;turn++){
      for(const tile of ordered.filter(t=>t.group===group)){
        const {pieces,replace}=overrides(tile,turn,reference)
        const {name,count}=tile
        const prepare=async()=>{
          if(!assets.has(name)){
            const asset=await call('schematic',{op:'load',name,player,keep:true,summary:true})
            assert.deepEqual(asset.offset,tile.absolute)
            assets.set(name,asset.ref)
            report.assets=assets.size
          }
          const template={ref:assets.get(name),at:rotate(tile.absolute,turn),rotate:90*turn,...replace.length?{replace}:{}}
          return call('model',{player,live:true,summary:true,waitMs:9500,template,...pieces.length?{pieces}:{}})
        }
        jobs.push({name,count,group:group==='red'?teams[turn]:'koi'+turn,prepare})
      }
    }
  }
  return jobs.concat(ordered.filter(t=>t.group==='sol'))
}
