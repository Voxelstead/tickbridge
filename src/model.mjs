import { z } from 'zod'
import { requireThat } from './core.mjs'
import { buildingDefault, orient, parseState, roles, styles } from './materials.mjs'

const int=(min,max)=>z.number().int().min(min).max(max)
const coord=z.array(int(-64,64)).length(3).describe('Local [x,y,z] relative to the anchor')
const block=z.string().min(1).max(200).regex(/^(?:minecraft:)?[a-z][a-z0-9_]*(?:\[[a-z0-9_=,]+\])?$/)
export const styleName=z.enum(styles)
const material=z.union([block,z.string().regex(/^@[a-z][a-z0-9_]{0,31}$/)])
const brush=z.object({
  blocks:z.array(block).min(1).max(16),
  mode:z.enum(['mix','patch','x','y','z','checker']).default('mix'),
  weights:z.array(int(1,100)).min(1).max(16).optional(),
  scale:int(1,16).default(3)
}).strict()
const common={paint:material.describe('Block state, @role or air to cut the design.'),
  repeat:z.object({count:int(2,32),step:coord}).strict().optional()}
const pair={from:coord,to:coord}
const op=(op,fields)=>z.object({op:z.literal(op),...common,...fields}).strict()
export const primitive=z.discriminatedUnion('op',[
  op('point',{at:coord}),op('line',pair),
  op('box',{...pair,fill:z.enum(['solid','shell','walls','edges']).default('solid')}),
  op('ellipsoid',{...pair,hollow:z.boolean().default(false)}),
  op('cylinder',{...pair,hollow:z.boolean().default(false)}),
  op('arch',{...pair,span:z.enum(['x','z']).default('x')}),
  op('roof',{...pair,ridge:z.enum(['x','z']).default('z')})
])
export const design=z.object({
  style:styleName.default('alpine'),seed:int(0,2147483647).default(1),
  palette:z.record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),brush).default({}),
  steps:z.array(primitive).max(256).default([])
}).strict()
export const rotation=z.union([z.literal(0),z.literal(90),z.literal(180),z.literal(270)]).default(0)

function noise(x,y,z,seed){
  let h=Math.imul(x,0x1f123bb5)^Math.imul(y,0x5f356495)^Math.imul(z,0x527af3d9)^seed
  h=Math.imul(h^h>>>16,0x7feb352d)
  h=Math.imul(h^h>>>15,0x846ca68b)
  return ((h^h>>>16)>>>0)/4294967296
}

function sampler(data,{style,palette,seed}){
  const resolved=new Map()
  function resolve(name,config){
    const {blocks,mode,weights=blocks.map(()=>1),scale=3}=config
    requireThat(weights.length===blocks.length,'WEIGHT_COUNT',name)
    const sum=weights.reduce((a,b)=>a+b)
    const states=blocks.map(v=>{
      const state=parseState(data,v)
      return v.includes('[')?state:buildingDefault(data,data.blocksByName[state.name])
    })
    resolved.set(name,(pos,lo,hi)=>{
      const [x,y,z]=pos
      if(mode==='checker')return states[((x+y+z)%states.length+states.length)%states.length]
      const axis='xyz'.indexOf(mode)
      const t=axis>=0?(pos[axis]-lo[axis]+.5)/(hi[axis]-lo[axis]+1):
        mode==='patch'?noise(Math.floor(x/scale),Math.floor(y/scale),Math.floor(z/scale),seed):noise(x,y,z,seed)
      let n=t*sum
      for(let i=0;i<weights.length;i++)if((n-=weights[i])<0)return states[i]
      return states.at(-1)
    })
  }
  requireThat(Object.keys(palette).length<=32,'TOO_MANY_ROLES')
  for(const [role,config] of Object.entries({...roles(data,style),...palette}))resolve('@'+role,config)
  return name=>{
    if(!resolved.has(name)){
      requireThat(!name.startsWith('@'),'UNKNOWN_ROLE',name)
      resolve(name,{mode:'mix',blocks:[name]})
    }
    return resolved.get(name)
  }
}

function rotate([x,y,z],turns,mirror){
  if(mirror)x=-x
  for(let i=0;i<turns;i++)[x,z]=[-z,x]
  return [x,y,z]
}
const add=(a,b)=>a.map((v,i)=>v+b[i])
export function bounds(cells){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(const {at} of cells)for(let i=0;i<3;i++){lo[i]=Math.min(lo[i],at[i]);hi[i]=Math.max(hi[i],at[i])}
  return {origin:lo,size:hi.map((v,i)=>v-lo[i]+1)}
}
const volume=a=>a[0]*a[1]*a[2]
export function checkBounds({size,origin}){
  requireThat(Math.max(...size)<=64&&volume(size)<=65536,'REGION_LIMIT','Use at most 64 blocks per side and 65,536 cells.')
  requireThat(origin.every((v,i)=>Math.max(Math.abs(v),Math.abs(v+size[i]-1))<=(i===1?2048:29999984)),'OUT_OF_RANGE')
}

function raster(step,a,b,budget,emit){
  const lo=a.map((v,i)=>Math.min(v,b[i])),hi=a.map((v,i)=>Math.max(v,b[i]))
  const len=hi.map((v,i)=>v-lo[i]+1)
  const draw=(pos,facing)=>emit(pos,lo,hi,facing)
  if(step.op==='line'||step.op==='point'){
    const n=Math.max(...len)-1
    budget(n+1)
    for(let i=0;i<=n;i++)draw(a.map((v,j)=>Math.round(v+(b[j]-v)*i/(n||1))))
    return
  }
  budget(volume(len))
  const radial=(v,i)=>((2*v-hi[i]-lo[i])/len[i])**2
  const inside=(x,y,z)=>radial(x,0)+radial(z,2)+(step.op==='ellipsoid'?radial(y,1):0)<=1
  const mid=lo.map((v,i)=>(v+hi[i])/2)
  if(step.op==='roof'||step.op==='arch'){
    const span=step.op==='roof'?(step.ridge==='z'?0:2):(step.span==='x'?0:2)
    requireThat(len[span]>=3,'SPAN_TOO_SMALL')
    const r=(len[span]-1)/2
    for(let z=lo[2];z<=hi[2];z++)for(let x=lo[0];x<=hi[0];x++){
      const delta=(span?z:x)-mid[span]
      const t=(Math.abs(delta)-(r%1))/Math.floor(r)
      const rise=step.op==='roof'?1-t:Math.sqrt(Math.max(0,1-t*t))
      const y=lo[1]+Math.round(rise*(len[1]-1))
      const dir=span?(delta<0?'south':'north'):(delta<0?'east':'west')
      // Join steep arch segments to their inner neighbor.
      const k=Math.max(0,t-1/Math.floor(r))
      const end=step.op==='arch'?lo[1]+Math.round(Math.sqrt(1-k*k)*(len[1]-1)):y
      for(let j=y;j<=Math.max(y,end-1);j++)draw([x,j,z],step.op==='roof'?dir:undefined)
    }
    return
  }
  for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++)for(let x=lo[0];x<=hi[0];x++){
    if(step.op==='box'){
      const side=Number(x===lo[0]||x===hi[0])+Number(z===lo[2]||z===hi[2])
      const surfaces=side+Number(y===lo[1]||y===hi[1])
      if(step.fill==='shell'&&!surfaces||step.fill==='walls'&&!side||step.fill==='edges'&&surfaces<2)continue
    }else{
      if(!inside(x,y,z))continue
      if(step.hollow&&inside(x-1,y,z)&&inside(x+1,y,z)&&inside(x,y,z-1)&&inside(x,y,z+1)&&
          (step.op==='cylinder'||inside(x,y-1,z)&&inside(x,y+1,z)))continue
    }
    draw([x,y,z])
  }
}

// The source is an immutable local capture. Neither air nor cut operations
// generate a deletion in the world. The final sparse map contains solids only.
export function compile(data,{spec,at,rotate:degrees=0,mirror=false,links='auto'},source=[]){
  const turns=degrees/90,paint=sampler(data,spec)
  const map=new Map(),variants=new Map()
  let cost=0
  function budget(n){cost+=n;requireThat(cost<=262144,'COMPLEXITY_LIMIT')}
  function write(local,s,facing,auto=true){
    const pos=add(rotate(local,turns,mirror),at)
    if(s.air){map.delete(pos.join());return}
    const key=s.id+':'+(facing??'')
    if(!variants.has(key)){
      if(facing&&s.name.endsWith('_stairs'))
        s=parseState(data,s.key.replace(/facing=[a-z]+/,'facing='+facing))
      variants.set(key,orient(data,s,turns,mirror))
    }
    map.set(pos.join(),{at:pos,state:variants.get(key),auto})
    requireThat(map.size<=16384,'MODEL_LIMIT')
  }
  for(const cell of source)write(cell.at,cell.state,undefined,false)
  for(const step of spec.steps){
    const brush=paint(step.paint)
    for(let i=0;i<(step.repeat?.count??1);i++){
      const offset=step.repeat?.step.map(v=>v*i)??[0,0,0]
      raster(step,add(step.from??step.at,offset),add(step.to??step.at,offset),budget,
        (pos,lo,hi,facing)=>write(pos,brush(pos,lo,hi),facing,!step.paint.includes('[')&&
          !spec.palette[step.paint.slice(1)]?.blocks.some(s=>s.includes('['))))
    }
  }
  requireThat(map.size,'EMPTY_MODEL')
  if(links==='auto')detail(data,map)
  const cells=Array.from(map.values()).sort((a,b)=>a.at[1]-b.at[1]||a.at[2]-b.at[2]||a.at[0]-b.at[0])
  checkBounds(bounds(cells))
  return cells
}

const sides={north:[0,0,-1],east:[1,0,0],south:[0,0,1],west:[-1,0,0]}
const family=name=>name.endsWith('_fence')?'fence':name.endsWith('_wall')?'wall':
  name.endsWith('_pane')||name.endsWith('_bars')?'pane':null

// Infer only links inside the plan. Explicit states and captured cells keep
// their directions. Complete two-cell objects only if the upper cell is free.
function detail(data,map){
  for(const {at,state:s,auto} of [...map.values()]){
    const door=s.name.endsWith('_door'),bed=s.name.endsWith('_bed')
    if(!auto||!door&&!bed)continue
    const other=add(at,door?[0,1,0]:sides[s.props.facing])
    requireThat(!map.has(other.join()),'DETAIL_OVERLAP',s.name,{at:other})
    const paired=parseState(data,door?s.key.replace('half=lower','half=upper'):s.key.replace('part=foot','part=head'))
    map.set(other.join(),{at:other,state:paired,auto:false})
  }
  requireThat(map.size<=16384,'MODEL_LIMIT')
  for(const cell of map.values()){
    const {at,state,auto}=cell,type=family(state.name)
    if(!auto||!type)continue
    const links={}
    for(const [side,delta] of Object.entries(sides)){
      const neighbor=map.get(add(at,delta).join())?.state
      if(!neighbor)continue
      const b=data.blocksByName[neighbor.name],table=data.blockCollisionShapes
      const id=table?.blocks[neighbor.name]
      const boxes=table?.shapes[Array.isArray(id)?id[neighbor.id-b.minStateId]:id]
      if(family(b.name)===type||boxes?.length===1&&boxes[0].join()==='0,0,0,1,1,1'||
          (type!=='pane'&&b.name.endsWith('_fence_gate')))links[side]=type==='wall'?'low':'true'
    }
    if(type==='wall'&&Object.keys(links).length===2&&(links.north&&links.south||links.east&&links.west)
      &&!map.has(add(at,[0,1,0]).join()))links.up='false'
    const entries=Object.entries(links)
    if(entries.length)cell.state=parseState(data,state.name+'['+entries.map(([k,v])=>k+'='+v).join(',')+']')
  }
}
