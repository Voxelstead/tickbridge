// Authoring coordinates: [0,0,0] is the standing cell on the plaza.
// The compact key is local to this design, not a Minecraft packet format.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {loadConfig,driver} from '../../src/config.mjs'
import {parseState,stateOf,orient} from '../../src/materials.mjs'
import {readSchematic} from '../../src/schematic.mjs'
import {work} from './mcp.mjs'
export const {data}=driver(loadConfig('263'))
export const Y=96,D=72,side=42
export const teams=['red','blue','yellow','lime']
export const key=(x,y,z)=>((y+64)*256+z+128)*256+x+128
export const xyz=k=>[(k&255)-128,(k>>16)-64,((k>>8)&255)-128]
export const state=id=>stateOf(data,id)
export const rotate=([x,y,z],r)=>[[x,y,z],[-z,y,x],[-x,y,-z],[z,y,-x]][r&3]
export const add=([x,y,z],[a,b,c])=>[x+a,y+b,z+c]
export const between=(v,a,b)=>Math.max(a,Math.min(v,b))
export const hash=(x,y=0,z=0,s=0)=>{
  let n=Math.imul(x,1310719)^Math.imul(y,890111)^Math.imul(z,374761393)^Math.imul(s,9887)
  n=Math.imul(n^(n>>>16),0x7feb352d)
  n=Math.imul(n^(n>>>15),0x846ca68b)
  return ((n^(n>>>16))>>>0)/4294967296
}
export const choose=(a,...p)=>a[Math.floor(hash(...p)*a.length)]
export const mod=(a,n)=>((a%n)+n)%n
const cache=new Map()
export function mat(s,r=0){
  if(typeof s==='number'&&!r)return s
  const k=s+':'+r
  if(cache.has(k))return cache.get(k)
  const base=typeof s==='number'?state(s):parseState(data,s)
  const v=orient(data,base,r,false)
  assert.ok(v.air||v.allowed,'Unavailable to Studio: '+v.key)
  cache.set(k,v.id)
  return v.id
}
export const directions=['north','east','south','west']
export const dxz=[[0,-1],[1,0],[0,1],[-1,0]]
export const stairs=(s,d,half='bottom')=>s+'_stairs[facing='+d+',half='+half+']'
export const slab=(s,half='bottom')=>s+'_slab[type='+half+']'
export const log=(s,ax='y')=>s+'_log[axis='+ax+']'
export const leaves=s=>s+'_leaves[persistent=true]'
export const chain='iron_chain'
export const lamp='lantern[hanging=true]'
export const copper='waxed_cut_copper',jade='waxed_oxidized_cut_copper',teal='waxed_weathered_cut_copper'
export const cream='smooth_sandstone',dark='dark_prismarine',oak='stripped_dark_oak_log'
export const wax='waxed_copper_block'
export const nativeArch=()=>readSchematic(data,readFileSync(join(work,'arch.schem')))
export function brush(cells=new Map(),offset=[0,0,0],turn=0){
  const pos=(x,y,z)=>add(rotate([x,y,z],turn),offset)
  function put(x,y,z,block){
    const p=pos(x,y,z)
    if(!p.every(Number.isInteger)||p[1]<-60||p[1]>127||Math.abs(p[0])>126||Math.abs(p[2])>126)
      throw Error('Bad cell '+p+' '+block)
    const k=key(...p)
    if(!block||block==='air')cells.delete(k)
    else cells.set(k,mat(block,turn))
  }
  const get=(x,y,z)=>cells.get(key(...pos(x,y,z)))??0
  function box(block,x,y,z,X=x,H=y,Z=z){
    for(let i=Math.min(x,X);i<=Math.max(x,X);i++)
      for(let j=Math.min(y,H);j<=Math.max(y,H);j++)
        for(let l=Math.min(z,Z);l<=Math.max(z,Z);l++)put(i,j,l,typeof block==='function'?block(i,j,l):block)
  }
  // Connect every step by a face. Native line fills only the DDA samples.
  function path(block,points){
    let prev=points[0].map(Math.round)
    const stamp=p=>put(...p,typeof block==='function'?block(...p):block)
    stamp(prev)
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i]
      const n=Math.max(1,Math.ceil(Math.hypot(...a.map((v,j)=>v-b[j]))*2))
      for(let t=1;t<=n;t++){
        const next=a.map((v,j)=>Math.round(v+(b[j]-v)*t/n))
        for(const j of [1,0,2])if(prev[j]!==next[j]){
          prev[j]=next[j];stamp(prev)
        }
      }
    }
  }
  function ring(block,center,radii,u,v,start=0,end=2*Math.PI){
    const n=Math.ceil(Math.abs(end-start)*Math.max(...radii)*2.5)
    path(block,Array.from({length:n+1},(_,i)=>{
      const a=start+(end-start)*i/n
      return center.map((d,k)=>d+u[k]*radii[0]*Math.cos(a)+v[k]*radii[1]*Math.sin(a))
    }))
  }
  function bulb(block,[cx,cy,cz],[rx,ry,rz],noise=0,empty=false){
    for(let i=Math.ceil(cx-rx);i<=cx+rx;i++)
      for(let j=Math.ceil(cy-ry);j<=cy+ry;j++)
        for(let k=Math.ceil(cz-rz);k<=cz+rz;k++){
          const d=((i-cx)/rx)**2+((j-cy)/ry)**2+((k-cz)/rz)**2
          if(d<=1+noise*(hash(i,j,k)-.5)&&(!empty||!get(i,j,k)))
            put(i,j,k,typeof block==='function'?block(i,j,k):block)
        }
  }
  const sub=(x,y,z,r=0)=>brush(cells,pos(x,y,z),(turn+r)&3)
  return {put,get,box,path,ring,bulb,sub,cells,pos,turn}
}
export function stamp(g,grid,tint=x=>x){
  const [w,,d]=grid.size
  grid.ids.forEach((v,i)=>{
    if(v)g.put(...add([i%w,Math.floor(i/(w*d)),Math.floor(i/w)%d],grid.origin),tint(v))
  })
}
export function bounds(points){
  const origin=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(const p of points)for(let i=0;i<3;i++){
    if(p[i]<origin[i])origin[i]=p[i]
    if(p[i]>hi[i])hi[i]=p[i]
  }
  return {origin,size:hi.map((n,i)=>n-origin[i]+1)}
}
export const volume=s=>s[0]*s[1]*s[2]
export function grid(cells,origin,size){
  const ids=new Int32Array(volume(size))
  const [a,b,c]=origin,[w,h,d]=size
  let i=0
  for(let y=b;y<b+h;y++)for(let z=c;z<c+d;z++)for(let x=a;x<a+w;x++)ids[i++]=cells.get(key(x,y,z))??0
  return {origin:[a,b+Y,c],size,ids}
}
// Resolve local neighbour shapes once before no-physics placement.
export function joinery(cells){
  for(const [k,id] of cells){
    const {name}=state(id)
    if(!/(_fence|_pane|_bars)$/.test(name))continue
    const [x,y,z]=xyz(k)
    const attrs=[]
    for(const [i,[a,b]] of dxz.entries()){
      const n=cells.get(key(x+a,y,z+b))
      if(!n)continue
      const next=state(n).name
      if(next===name||/(glass|_planks|_log|_wood|_hyphae|_bricks|_wool|_concrete|_block|_copper|sandstone|quartz_pillar|stone|calcite)$/.test(next))
        attrs.push(directions[i]+'=true')
    }
    cells.set(k,mat(name+(attrs.length?'['+attrs.join(',')+']':'')))
  }
}
