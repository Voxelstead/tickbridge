// Find and refit the four copies of each part in one frozen scene. The
// native search never receives the expected coordinates. Validate the final
// volume against a separately rotated and recoloured reference.
import assert from 'node:assert/strict'
import {basename,join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {schematic} from '../../src/schematic.mjs'
import {offline,player,totals,write} from '../asterfall/mcp.mjs'
import {data,grid,key,mat,rotate,state,xyz,Y} from '../asterfall/canvas.mjs'
import {generate} from '../asterfall/tiles.mjs'
import {inputs,origin} from './input.mjs'
const {out,parts,cells,files}=await inputs('instances')
const parts0=parts.play.filter(p=>p.turn===0&&p.name!=='sol')
const {tiles,read}=generate(join(out,'templates'),parts0)
const size=[181,79,181]
const reference=new Map(cells.play)
const index=p=>key(...p)
const colour=mat('purpur_pillar[axis=x]') // deliberately directional test marker
const expected=tiles.map(t=>{
  const variants=new Map(),count=new Map()
  const matches=[0,1,2,3].map(i=>{
    let different=0
    for(const [k,id]of t.cells){
      const seen=cells.play.get(index(rotate(xyz(k),i)))
      assert(seen)
      count.set(id,(count.get(id)??0)+1)
      if(seen!==mat(id,i)){
        different++
        variants.set(id,(variants.get(id)??0)+1)
      }
    }
    return {turn:i,at:rotate(t.absolute,i),different}
  })
  const common=m=>[...m].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0]?.[0]
  const ids=new Set([common(count),common(variants)].filter(v=>v!==undefined))
  const replace=[...ids].map(id=>[state(id).key,state(colour).key])
  let changed=0,preserved=0
  for(const [k,id] of t.cells)if(ids.has(id)){
    for(let i=0;i<4;i++){
      const target=index(rotate(xyz(k),i))
      const marker=mat(colour,i)
      assert.notEqual(reference.get(target),marker)
      if(reference.get(target)===mat(id,i)){
        reference.set(target,marker)
        changed++
      }else preserved++
    }
  }
  return {matches,replace,changed,preserved}
})
const file=join(out,'reference.schem')
const check=grid(reference,[origin[0],origin[1]-Y,origin[2]],size)
writeFileSync(file,schematic(data,check,[0,Y,0]),{flag:'wx'})
const m=await offline(basename(out),{read:{...read,play:files.play,reference:file}})
const {call,phase}=m
const report={parts:[],changed:0,overrides:0,preserved:0,ok:false}
const survey=args=>call('survey',{player,...args})
try{
  phase('read')
  let base=await survey({scene:'play',origin,format:'brief'})
  for(const [i,t] of tiles.entries()){
    phase('input')
    const from=(await call('schematic',{op:'load',name:t.name,player,summary:true})).ref
    const {matches,replace,changed,preserved}=expected[i]
    // Exact lower layers. Up to 550 changed crest/foliage cells or 300
    // colour substitutions in a harbour/animal tile (from study budgets).
    const errors=[0,0,300,550,300][i]
    phase('locate')
    const found=await survey({ref:base.ref,pattern:{ref:from,errors}})
    assert.equal(found.total,4)
    assert.equal(found.targets,t.count)
    const actual=found.poses.map(({at,rotate},j)=>({turn:(rotate??0)/90,at,different:found.different?.[j]??0}))
    assert.deepEqual(actual.sort((a,b)=>a.turn-b.turn),matches)
    phase('refit')
    const model=args=>call('model',{player,summary:true,...args})
    const to=await model({template:{ref:from,at:[0,0,0],replace}})
    const copy=await model({ref:base.ref,refit:{from,to:to.ref,poses:found.poses,errors}})
    assert.equal(copy.source,'simulation')
    assert.deepEqual([copy.refit.changed,copy.refit.preserved,copy.refit.already],[changed,preserved,0])
    report.changed+=changed
    report.preserved+=preserved
    report.overrides+=matches.reduce((n,t)=>n+t.different,0)
    report.parts.push({name:t.name,targets:t.count,errors,matches,changed,preserved})
    base=copy
  }
  assert.equal(report.parts.length,5)
  assert.equal(report.overrides,3083)
  phase('verify')
  const target=await survey({scene:'reference',origin,format:'brief'})
  const result=await call('compare',{player,ref:base.ref,against:target.ref,limit:2})
  assert(result.equal,JSON.stringify(result.changes))
  assert.equal(result.unknown,0)
  assert.equal(result.compared,2588119)
  report.cells=result.compared
  report.ok=true
}finally{
  await m.close()
  report.core=totals(m.rows.filter(r=>r.phase!=='setup'))
  write(join(out,'audit.json'),report)
}
console.log('PASS',report.parts.length*4,'locations,',report.changed,'changed,',report.preserved,'overrides kept,',report.cells,'cells',report.core)
