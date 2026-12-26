// This is an analysis of two recorded, fully known grids. It is not a
// Minecraft rule database. Unknown substrates must never be treated as air.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {readAtlas} from '../atlas.mjs'
import {readSchematic} from '../../../src/schematic.mjs'
import {data,state,key,xyz,Y} from '../canvas.mjs'
import {work,read,write,sha} from '../mcp.mjs'
import {rule} from './sequence.mjs'
const [name='stencil',review='atlas2',safe='atlas5',before='support3',after='support4',buildA='final2',buildB='play1']=process.argv.slice(2)
for(const v of [name,review,safe,before,after,buildA,buildB])assert(/^[a-z0-9_-]+$/i.test(v))
const base={
  hang:new Set(['iron_chain','waxed_copper_chain','white_wool','waxed_cut_copper']),
  stand:new Set(['spruce_log','waxed_cut_copper','chiseled_sandstone']),
  moss:new Set(['pale_hanging_moss','stripped_dark_oak_log','oak_leaves','azalea_leaves']),
  plant:new Set(['grass_block','moss_block'])
}
const unsupported={
  hang:new Set(['air']),stand:new Set(['air']),moss:new Set(['lantern','air']),
  plant:new Set(['air','smooth_sandstone','waxed_oxidized_cut_copper','oak_leaves','cut_sandstone'])
}
function evaluate(id,truth,build){
  const grid=new Map(),index=new Map()
  const capture=readAtlas(id)
  const {folder}=read(join(work,build,'run.local.json'))
  const tiles=read(join(folder,'tiles.json'))
  for(const [i,tile] of tiles.entries()){
    const raw=readFileSync(join(folder,tile.name+'.schem'))
    assert.equal(sha(raw),tile.sha)
    const {size,ids}=readSchematic(data,raw)
    assert.deepEqual(size,tile.size)
    const [w,,d]=size
    const [x,y,z]=tile.origin
    ids.forEach((v,j)=>{
      if(!v)return
      const k=key(x+j%w,y+Math.floor(j/(w*d)),z+Math.floor(j/w)%d)
      assert(!grid.has(k))
      grid.set(k,v)
      index.set(k,i)
    })
  }
  // Check that these input files correspond to the returned live states.
  // Never use the subsequently observed results to fill an unknown input.
  assert.equal(grid.size,capture.size)
  for(const [k,v]of grid)assert.equal(v,capture.get(k))
  const proof=read(join(work,id,'proof.json'))
  const check=read(join(work,truth,'audit.json'))
  assert(proof.status==='pass'&&proof.known===proof.volume&&proof.differences===0)
  assert(check.ok&&check.unsupported===check.points.length&&check.checked===grid.size)
  const bad=new Set(check.points.map(([x,y,z])=>key(x,y-Y,z)))
  assert.equal(check.blueprint,read(join(work,build,'audit.json')).map)
  const report={total:0,types:{},server:bad.size,plans:tiles.length}
  const strategies=['touch','axis','single','progress','naive','capture','joined']
  for(const s of strategies)report[s]={caught:0,falseAlert:0,missed:0,clear:0,unknown:0,unseenBad:0}
  const add=(kind,k,risk)=>{
    const row=report[kind]
    if(risk===null){
      row.unknown++
      if(bad.has(k))row.unseenBad++
    }else row[risk?(bad.has(k)?'caught':'falseAlert'):(bad.has(k)?'missed':'clear')]++
  }
  for(const [k,id]of grid){
    const type=rule(state(id))
    if(!type)continue
    report.total++
    report.types[type]=(report.types[type]??0)+1
    const [x,y,z]=xyz(k)
    const dy=(type==='hang'||type==='moss')?1:-1
    const baseId=grid.get(key(x,y+dy,z))??0
    const substrate=state(baseId).name
    add('touch',k,![1,-1,256,-256,65536,-65536].some(n=>grid.has(k+n)))
    add('axis',k,baseId===0)
    const problem=base[type].has(substrate)?false:unsupported[type].has(substrate)?true:null
    const tile=proof.tiles.find(t=>[x,y+Y,z].every((u,i)=>u>=t.origin[i]&&u<t.origin[i]+t.size[i]))
    assert(tile)
    const within=y+Y+dy>=tile.origin[1]&&y+Y+dy<tile.origin[1]+tile.size[1]
    const neighbor=key(x,y+dy,z)
    const from=index.get(neighbor)
    // Each plan is a mask. Outside its box, the next batch may supply
    // the missing support, even though the current empty world lacks it.
    const own=tiles[index.get(k)]
    const inOwn=[x,y+dy,z].every((u,i)=>u>=own.origin[i]&&u<own.origin[i]+own.size[i])
    if(inOwn&&from!==undefined)assert.equal(from,index.get(k))
    const available=inOwn||from<index.get(k)
    add('single',k,inOwn?problem:null)
    add('progress',k,available?problem:null)
    add('naive',k,available?problem:true)
    add('capture',k,within?problem:null)
    add('joined',k,problem)
  }
  for(const id of strategies){
    const r=report[id]
    assert.equal(r.caught+r.falseAlert+r.clear+r.missed+r.unknown,report.total)
    assert.equal(r.caught+r.missed+r.unseenBad,bad.size)
  }
  return report
}
const result={review:evaluate(review,before,buildA),play:evaluate(safe,after,buildB)}
console.log(result)
write(join(work,name+'.json'),result)
