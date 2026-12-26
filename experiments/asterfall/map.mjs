import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import {schematic} from '../../src/schematic.mjs'
import {data,brush,key,xyz,grid,bounds,volume,rotate,Y,D,side,teams,joinery,nativeArch,state,mat,leaves,chain,lamp} from './canvas.mjs'
import {port} from './port.mjs'
import {shoal} from './koi.mjs'
import {livery} from './livery.mjs'
import {observatory} from './orrery.mjs'
import {work,write,sha} from './mcp.mjs'

// Keep the exact preflight failure reproducible. Only the play edition is
// distributable. Retain the same occupied coordinates and sightline axes.
const edition=process.env.ASTERFALL_DESIGN||'review'
assert(['study','review','play'].includes(edition))
function secure(g,name){
  const change=(x,y,z,was,block)=>{
    assert.equal(state(g.get(x,y,z)).name,was)
    g.put(x,y,z,block)
  }
  if(name==='sol'){
    // Lights flanking stone pylons are side-mounted, not standing on air.
    for(const a of [-1,1])for(const b of [-1,1])for(const [x,z]of [[9,6],[9,12],[6,9],[12,9]])
      change(a*x,3,b*z,'lantern','ochre_froglight')
  }else if(name.startsWith('koi')){
    // Extend the planting beds at the paving seam. The two high shoots
    // above oak foliage belong to the crown rather than to the ground.
    change(-6,-1,3,'cut_sandstone','moss_block')
    change(4,-1,-4,'smooth_sandstone','moss_block')
    change(2,-1,-6,'waxed_oxidized_cut_copper','moss_block')
    for(const [x,z]of [[-10,4],[-5,9]])change(x,0,z,'short_grass',leaves('flowering_azalea'))
  }else{
    // At the pier a lamp interrupted a tendril. Lower the lamp one block.
    change(3,-5,18,'lantern',chain)
    change(3,-6,18,'pale_hanging_moss',lamp)
  }
}
export function compose(study=edition==='study',play=edition==='play'&&!study){
  const cells=new Map(),parts=[],gate=nativeArch()
  const piece=(name,origin,i,make)=>{
    const g=brush(new Map(),origin,i)
    make(g)
    if(!study)livery(g,name,i,origin)
    if(play)secure(g,name)
    joinery(g.cells)
    const b=bounds([...g.cells.keys()].map(xyz))
    for(const [k,id] of g.cells){
      if(cells.has(k))throw Error('overlap '+name+' '+xyz(k))
      cells.set(k,id)
    }
    parts.push({name,origin,turn:i,blocks:g.cells.size,cells:g.cells,bounds:b,states:new Set(g.cells.values()).size})
  }
  for(const [i,t] of teams.entries()){
    piece(t,rotate([0,0,-D],i),i,g=>port(g,i,gate))
    piece('koi'+i,rotate([side,0,-side],i),i,shoal)
  }
  piece('sol',[0,0,0],0,observatory)
  return {cells,parts}
}
export function components(cells){
  const pool=new Set(cells.keys()),groups=[]
  for(const first of pool){
    const stack=[first];pool.delete(first)
    for(const k of stack)for(const d of [1,-1,256,-256,65536,-65536]){
      if(pool.delete(k+d))stack.push(k+d)
    }
    groups.push(stack)
  }
  return groups.sort((a,b)=>b.length-a.length)
}
export function metrics(cells){
  const b=bounds([...cells.keys()].map(xyz)),hist=new Map()
  for(const id of cells.values())hist.set(id,1+(hist.get(id)??0))
  const report={...b,volume:volume(b.size),blocks:cells.size,states:hist.size,materials:new Set([...hist.keys()].map(id=>state(id).name)).size}
  report.fill=+(report.blocks/report.volume).toFixed(5)
  return report
}
// Simple portable sparse resource for the standalone Paper plugin. The
// native build run uses the blueprint pieces and Studio instead of this file.
export function encodeMap(cells){
  const palette=new Map()
  for(const id of cells.values())if(!palette.has(id))palette.set(id,palette.size)
  const data=Buffer.alloc(cells.size*5)
  let i=0
  for(const [k,id] of [...cells].sort(([a],[b])=>a-b)){
    const [x,y,z]=xyz(k)
    data.writeInt8(x,i++);data.writeInt8(y,i++);data.writeInt8(z,i++)
    data.writeUInt16BE(palette.get(id),i);i+=2
  }
  const header=['ASTER1',palette.size,...[...palette.keys()].map(id=>state(id).key),cells.size,''].join('\n')
  return gzipSync(Buffer.concat([Buffer.from(header,'ascii'),data]),{level:9})
}
export function exportDesign(){
  const {cells,parts}=compose()
  mkdirSync(work,{recursive:true})
  const m=metrics(cells)
  const packed=encodeMap(cells)
  const full=schematic(data,grid(cells,m.origin,m.size),[0,Y,0])
  writeFileSync(join(work,'asterfall.schem'),full)
  writeFileSync(join(work,'arena.af'),packed)
  const brief=parts.map(({cells:piece,...meta})=>{
    const groups=components(piece)
    return {...meta,detached:groups.length-1,extra:groups.slice(1).map(group=>[group.length,xyz(group[0]),state(piece.get(group[0])).name])}
  })
  const info={...m,version:'26.3',dataVersion:data.version.dataVersion,sha:sha(packed),schematic:sha(full),parts:brief}
  write(join(work,'geometry.json'),info)
  write(join(work,'geometry-'+edition+'.json'),info)
  console.log(m,'map',packed.length,'Sponge v3',full.length)
  for(const part of [brief[0],brief[1],brief.at(-1)])console.log(part.name,part.detached,part.extra.slice(0,8))
  return info
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))exportDesign()
