// An independent inspection prototype, built from state labels and boxes.
// No textures, entity models, game assets or licensed client are used here.
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {work} from '../mcp.mjs'
import {data,grid,state,xyz} from '../canvas.mjs'
import {compose,metrics} from '../map.mjs'
import {readAtlas} from '../atlas.mjs'

const hex=h=>h.replace('#','').match(/../g).map(c=>parseInt(c,16))
const colours={
  sea_lantern:'#bdf9fd',grass_block:'#7dad45',azalea_leaves:'#6c9c44',flowering_azalea_leaves:'#71a14b',
  diamond_block:'#4cdedc',red_bed:'#da3837',blue_bed:'#4055cf',yellow_bed:'#ffbf31',lime_bed:'#84c337',
  iron_chain:'#565474',pale_hanging_moss:'#739553',oak_leaves:'#528137',moss_block:'#648e38',
  yellow_poplar_leaves:'#ffbd36',orange_poplar_leaves:'#ee7c24',red_poplar_leaves:'#cf482e',
  spruce_leaves:'#253f3e',pale_oak_leaves:'#b9bca6',cherry_leaves:'#f49bab',
  red_stained_glass:'#d73b24',orange_stained_glass:'#ff8f3c',yellow_stained_glass:'#ffe28f',
  cyan_stained_glass:'#78d6dd',lime_stained_glass:'#bce375',blue_stained_glass:'#5575ef',
  shroomlight:'#ffab56',lantern:'#ffb34e',end_rod:'#ffebbe'
}
function kind(n){
  if(n==='bookshelf')return 12
  if(n==='crafting_table')return 13
  if(n==='smithing_table')return 14
  if(n==='ochre_froglight')return 9
  if(n==='flowering_azalea_leaves')return 6
  if(n.endsWith('_leaves'))return 5
  if(n.includes('glass'))return 7
  if(n==='grass_block')return 8
  if(n==='lantern'||n==='shroomlight'||n==='sea_lantern'||n==='end_rod')return 9
  if(/copper|gold_block|iron_block|diamond_block|emerald_block|_chain/.test(n))return 4
  if(/_planks|^(oak|dark_oak|spruce)_(stairs|slab|fence)$/.test(n))return 3
  if(/_wood|_log|_pillar/.test(n))return 2
  if(/brick|slate|sandstone|prismarine|tuff/.test(n))return 1
  if(/wool|_bed/.test(n))return 10
  if(/_concrete|terracotta/.test(n))return 11
  return 0
}
function parts(id){
  const s=state(id),n=s.name
  const b=data.blocksByName[n],col=data.blockCollisionShapes.blocks[n]
  const index=Array.isArray(col)?col[id-b.minStateId]:col
  const shapes=data.blockCollisionShapes.shapes[index]??[]
  const k=kind(n),base=colours[n]
  const top=base??s.swatch.top??s.color,side=base??s.swatch.side??s.color
  const boxes=[]
  const box=(lo,hi,m=k,a=top,b=side)=>boxes.push([...lo,...hi,m,...hex(a),...hex(b)])
  if(n.endsWith('copper_grate')){
    for(const i of [0,5,10,15]){
      box([i,0,0],[i+1,16,1])
      box([i,0,15],[i+1,16,16])
      box([0,i,0],[16,i+1,1])
      box([0,i,15],[16,i+1,16])
      for(const y of [0,15]){
        box([i,y,0],[i+1,y+1,16])
        box([0,y,i],[16,y+1,i+1])
      }
      for(const x of [0,15]){
        box([x,0,i],[x+1,16,i+1])
        box([x,i,0],[x+1,i+1,16])
      }
    }
  }else if(n.endsWith('_fence')){
    box([6,0,6],[10,16,10])
    for(const y of [6,12]){
      if(s.props.east==='true')box([10,y,7],[16,y+3,9])
      if(s.props.west==='true')box([0,y,7],[6,y+3,9])
      if(s.props.south==='true')box([7,y,10],[9,y+3,16])
      if(s.props.north==='true')box([7,y,0],[9,y+3,6])
    }
  }else if(n==='lantern'){
    const y=s.props.hanging==='true'?4:0
    box([4,y,4],[12,y+2,12],4,'#615039','#553832')
    box([5,y+2,5],[11,y+8,11])
    box([4,y+8,4],[12,y+10,12],4,'#805131','#493a31')
    box([7,y+10,7],[9,y+12,9],4,'#493a31','#493a31')
  }else if(n.endsWith('_bed')){
    box([0,3,0],[16,5,16],3,'#76523b','#976847')
    box([0,5,0],[16,9,16])
    if(s.props.part==='head')box([2,9,2],[14,10,14],10,'#fff5dc','#f3e5c4')
    for(const x of [0,13])for(const z of [0,13])box([x,0,z],[x+3,3,z+3],2,'#432f23','#724d35')
  }else if(n==='pale_hanging_moss'){
    box([5,0,5],[11,16,10],5)
    box([2,5,4],[6,16,5],5)
  }else if(!shapes.length){
    const grass=n==='fern'||n==='short_grass'
    const green=grass?top:'#618432'
    for(const [x,z,h] of [[4,7,5],[10,6,6],[7,10,8],[6,4,4]])box([x,0,z],[x+2,h,z+1],5,green,green)
    if(!grass){
      box([7,0,7],[9,9,9],5,green,green)
      box([5,8,5],[11,12,11],11)
      box([7,12,7],[9,13,9],11,'#ffb937','#ffb937')
    }
  }else for(const v of shapes){
    const b=v.map(x=>Math.max(0,Math.min(16,Math.round(16*x))))
    if([0,1,2].every(i=>b[i+3]>b[i]))box(b.slice(0,3),b.slice(3))
  }
  return boxes
}

export function scene(label){
  const cells=label==='draft'?compose().cells:readAtlas(label),{origin,size}=metrics(cells)
  const model=grid(cells,origin,size)
  const pal=[0,...new Set(cells.values())]
  const indices=new Map(pal.map((v,i)=>[v,i]))
  const palette=pal.map(id=>({id,key:state(id).key,boxes:id?parts(id):[]}))
  return {origin,size,palette,ids:Uint16Array.from(model.ids,id=>indices.get(id))}
}
export function binary(label='atlas'){
  const {origin,size,palette,ids}=scene(label)
  const header=Buffer.alloc(28)
  ;[...origin,...size,palette.length].forEach((v,i)=>header.writeInt32LE(v,i*4))
  const shapes=Buffer.from(palette.flatMap(p=>[p.boxes.length,...p.boxes.flat()]))
  const file=join(work,label,'visual.voxels')
  writeFileSync(file,Buffer.concat([header,shapes,Buffer.from(ids.buffer)]))
  return file
}
