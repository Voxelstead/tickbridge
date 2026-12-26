// An independent check of exactly the intended cells, including previous
// states. Both sides require the same protocol and data version. A match
// is an equality check and never a grant to write into an occupied plot.
import {createHash} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {schematic} from '../../../src/schematic.mjs'
import {key,xyz,grid,Y,data} from '../canvas.mjs'
import {recipe,slices} from '../tiles.mjs'
export function digest(box,keys,from,to) {
  const h=createHash('sha256')
  h.update('tickbridge.model.delta.v1\0')
  const header=Buffer.alloc(32)
  ;[data.version.version,data.version.dataVersion,...box.origin,...box.size].forEach((n,i)=>header.writeInt32BE(n,4*i))
  h.update(header)
  const [w,height,d]=box.size
  const indices=keys.map(k=>{
    const [x,y,z]=xyz(k).map((v,i)=>v+(i===1?Y:0)-box.origin[i])
    assert(x>=0&&x<w&&y>=0&&y<height&&z>=0&&z<d)
    return [(y*d+z)*w+x,from.get(k)??0,to.get(k)??0]
  }).sort((a,b)=>a[0]-b[0])
  const cells=Buffer.alloc(6*indices.length)
  for(const [i,t]of indices.entries())for(let j=0;j<3;j++)cells.writeUInt16BE(t[j],6*i+2*j)
  return h.update(cells).digest('hex')
}
// These compiler pieces are inclusive, disjoint axis-aligned boxes or
// gradients. State values come from the approved maps, not the MCP result.
export function footprint({origin},pieces){
  const indices=new Set()
  for(const {from,to=from,shape} of pieces){
    assert(!shape||shape==='box')
    for(let x=from[0];x<=to[0];x++)
      for(let y=from[1];y<=to[1];y++)
        for(let z=from[2];z<=to[2];z++)
          indices.add(key(origin[0]+x,origin[1]+y-Y,origin[2]+z))
  }
  return [...indices]
}
// Operator-owned scratch input, read-only to MCP. Reloading it does not
// mutate a captured plan. Sponge air is transparent, so deletions remain
// separate explicit, reviewed air pieces.
export function drafts(path,{cells,box}){
  const solids=new Map(),cuts=new Map()
  for(const [k,v]of cells)(v?solids:cuts).set(k,v)
  const origin=box.origin.map((n,i)=>n-(i===1?Y:0))
  const out=[]
  if(solids.size){
    const bytes=schematic(data,grid(solids,origin,box.size),[0,0,0])
    writeFileSync(path,bytes)
    out.push({keys:[...solids.keys()],bytes:bytes.length})
  }
  if(cuts.size){
    const pieces=recipe({origin,size:box.size,cells:cuts},'ribbons')
    for(const entries of slices(pieces))out.push({keys:footprint(box,entries),pieces:entries})
  }
  return out
}
