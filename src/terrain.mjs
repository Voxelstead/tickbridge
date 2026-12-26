import { randomUUID } from 'node:crypto'
import { point, requireThat, sha } from './core.mjs'
import { stateOf, parseState } from './materials.mjs'
import { bounds, checkBounds, compile } from './model.mjs'

const UNKNOWN=-1, OMIT=-2
const axes='columns +x east, rows +z south, +y up'
const symbols='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
const add=(a,b)=>a.map((v,i)=>v+b[i])
const bump=(map,key,n=1)=>map.set(key,(map.get(key)??0)+n)
const rank=map=>Object.fromEntries([...map].sort((a,b)=>b[1]-a[1]).slice(0,32))
const inHeight=(b,y)=>y>=b.game.minY&&y<b.game.minY+b.game.height
const sizeOf=({size:[w,h,d]})=>w*h*d
const offset=({size:[w,,d]},[x,y,z])=>(y*d+z)*w+x
const local=(g,i)=>[i%g.size[0],Math.floor(i/(g.size[0]*g.size[2])),Math.floor(i/g.size[0])%g.size[2]]
const coord=(g,i)=>add(g.origin,local(g,i))
const solid=(data,s)=>{
  if(!s||s.air||s.props.waterlogged==='true'||/leaves|cactus|magma|powder_snow|snow$|ice$|fire|campfire|chest/.test(s.name))return false
  const b=data.blocksByName[s.name]
  const shape=data.blockCollisionShapes?.blocks[s.name]
  const boxes=data.blockCollisionShapes?.shapes[Array.isArray(shape)?shape[s.id-b.minStateId]:shape]
  return boxes?.length===1&&boxes[0].join()==='0,0,0,1,1,1'
}
const hazard=name=>/^(water|lava|fire|soul_fire|cactus|powder_snow|magma_block|sweet_berry_bush|campfire|soul_campfire)$/.test(name)

export function readCell(p,at){
  const b=p.live,pos=new p.driver.Vec3(...at)
  if(!inHeight(b,pos.y)||!b.world.getColumnAt(pos))return null
  return stateOf(b.registry,b.world.getBlockStateId(pos))
}

// Copy numeric IDs first, in one synchronous pass. A missing chunk is never
// interpreted as air. Work per column stays independent of the dimension height.
export function capture(p,{origin,size}){
  const b=p.live,{Vec3}=p.driver
  const g={kind:'survey',origin,size}
  checkBounds(g)
  const [w,h,d]=size,[x0,y0,z0]=origin
  requireThat(origin.every((v,i)=>Math.abs(v+(size[i]-1)/2-[b.entity.position.x,b.entity.position.y,b.entity.position.z][i])<=64),'OUT_OF_RANGE')
  g.ids=new Int32Array(w*h*d).fill(UNKNOWN)
  const pos=new Vec3(0,0,0)
  for(let z=0;z<d;z++)for(let x=0;x<w;x++){
    pos.x=x0+x;pos.z=z0+z
    const column=b.world.getColumnAt(pos)
    if(!column)continue
    pos.x&=15;pos.z&=15
    for(let y=0;y<h;y++){
      pos.y=y0+y
      if(!inHeight(b,pos.y))continue
      const id=column.getBlockStateId(pos)
      if(b.registry.blocksByStateId[id])g.ids[(y*d+z)*w+x]=id
    }
  }
  return g
}

export function* voxels(data,g,relative=false){
  for(let i=0;i<g.ids.length;i++){
    const id=g.ids[i]
    if(id<0)continue
    const state=stateOf(data,id)
    if(state.air)continue
    // Wire rows are always relative to the minimum corner. Design
    // coordinates refer to the original pivot, including empty margins.
    const at=relative==='anchor'&&g.anchor?coord(g,i).map((v,k)=>v-g.anchor[k]):
      relative?local(g,i):coord(g,i)
    yield {at,state}
  }
}

function siteFor(p,g,columns,footprint){
  if(!footprint)return
  const [w,h,d]=footprint,[W,H,D]=g.size,base=g.origin[1]
  const pos=p.live.entity.position
  let best
  // Place the floor above the highest support in each candidate rectangle.
  for(let z=0;z<=D-d;z++)for(let x=0;x<=W-w;x++){
    let high=-Infinity,low=Infinity,total=0
    outer:for(let dz=0;dz<d;dz++)for(let dx=0;dx<w;dx++){
      const c=columns[(z+dz)*W+x+dx]
      if(!c.valid){high=Infinity;break outer}
      low=Math.min(low,c.y);high=Math.max(high,c.y);total+=c.y
    }
    if(high+h>=base+H||high-low>12)continue
    const at=add(g.origin,[x,high-base+1,z])
    const collides=Object.values(p.live.entities).some(e=>e.position&&(e===p.live.entity||e.type==='player')&&
      e.position.x+.3>at[0]&&e.position.x-.3<at[0]+w&&e.position.z+.3>at[2]&&e.position.z-.3<at[2]+d&&
      e.position.y+1.8>at[1]&&e.position.y<at[1]+h)
    if(collides)continue
    const fill=high*w*d-total
    const distance=Math.hypot(pos.x-at[0]-w/2,pos.z-at[2]-d/2)
    if(!best||fill<best.fill||fill===best.fill&&distance<best.distance)
      best={at,footprint,fill,relief:high-low,distance}
  }
  return best?{...best,distance:+best.distance.toFixed(2)}:null
}

export function analyze(p,g,footprint){
  const b=p.live,data=b.registry,[w,h,d]=g.size
  const heights=[],surfaces=[],access=[],columns=[],legend={},codes=new Map()
  const materials=new Map(),biomes=new Map(),risks=new Map()
  let min=Infinity,max=-Infinity,unknown=0,nonAir=0,peakLight=0
  for(let z=0;z<d;z++){
    let hy='',surface='',path=''
    for(let x=0;x<w;x++){
      let top,level=-1,clipped=false
      for(let y=h-1;y>=0;y--){
        const id=g.ids[(y*d+z)*w+x]
        if(id===UNKNOWN){unknown++;if(!top)clipped=true;continue}
        const s=stateOf(data,id)
        if(s.air)continue
        nonAir++;bump(materials,s.name)
        if(hazard(s.name)||s.props.waterlogged==='true')bump(risks,s.name)
        if(!top){top=s;level=y}
      }
      const code=clipped?'?':top?undefined:'.'
      const valid=!clipped&&solid(data,top)
      columns.push({valid,y:g.origin[1]+level})
      if(code){hy+=code;surface+=code;path+=code;continue}
      const at=add(g.origin,[x,level,z])
      min=Math.min(min,at[1]);max=Math.max(max,at[1])
      if(!codes.has(top.name)&&codes.size<symbols.length){
        const id=symbols[codes.size]
        codes.set(top.name,id)
        legend[id]=top.name
      }
      surface+=codes.get(top.name)??'*'
      hy+=symbols[level]
      path+=hazard(top.name)||top.props.waterlogged==='true'?'!':!valid?'~':level+2>=h?'^':'+'
      const pos=new p.driver.Vec3(...at)
      const biome=data.biomes[b.world.getBiome(pos)]?.name
      if(biome)bump(biomes,biome)
      if(level+1<h)peakLight=Math.max(peakLight,b.world.getBlockLight(pos.offset(0,1,0))??0)
    }
    heights.push(hy);surfaces.push(surface);access.push(path)
  }
  const landmarks=Object.values(b.entities).filter(e=>e.position&&e!==b.entity&&
    point(e.position).every((v,i)=>v>=g.origin[i]&&v<g.origin[i]+g.size[i])).slice(0,24)
    .map(e=>({name:e.name,at:point(e.position)}))
  return {axes,player:point(b.entity.position),cells:g.ids.length,unknown,nonAir,materials:rank(materials),biomes:rank(biomes),
    hazards:rank(risks),peakBlockLight:peakLight,entities:landmarks,
    surface:{rows:surfaces,legend:{...legend,'.':'no surface','?':'unknown above','*':'other'}},
    height:{rows:heights,base:g.origin[1],digits:symbols.slice(0,h),range:isFinite(min)?[min,max]:null},
    footing:{rows:access,legend:{'+':'full cube and two air cells','^':'clearance outside scan','~':'irregular or unsafe',
      '!':'hazard or water','.':'no surface','?':'unknown above'}},site:siteFor(p,g,columns,footprint)}
}

export function section(data,g,{axis,level}){
  const i='xyz'.indexOf(axis),u=i===0?2:0,v=i===1?2:1,depth=level-g.origin[i]
  requireThat(depth>=0&&depth<g.size[i],'SLICE_OUT_OF_RANGE')
  const rows=[],legend={'.':'air','?':'unknown','-':'outside model'},codes=new Map()
  const pos=[0,0,0];pos[i]=depth
  for(let row=0;row<g.size[v];row++){
    pos[v]=v===1?g.size[v]-1-row:row
    const runs=[]
    for(let x=0;x<g.size[u];x++){
      pos[u]=x
      const id=g.ids[offset(g,pos)]
      const s=id>=0&&stateOf(data,id)
      let code=id===OMIT?'-':id===UNKNOWN?'?':s.air?'.':undefined
      if(!code){
        if(!codes.has(id)){
          requireThat(codes.size<256,'TOO_MANY_STATES','Survey a smaller section.')
          codes.set(id,String(codes.size))
          legend[codes.get(id)]=s.key
        }
        code=codes.get(id)
      }
      if(runs.at(-1)?.[0]===code)runs.at(-1)[1]++
      else runs.push([code,1])
    }
    rows.push(runs.map(([c,n])=>n===1?c:c+'*'+n).join(' '))
  }
  return {axis,level,columns:u===0?'+x':'+z',rowsDirection:v===1?'-y':'+z',encoding:'space-separated state or state*count',legend,rows}
}

function support(p,cells,{block,depth}){
  const s=parseState(p.live.registry,block)
  requireThat(s.allowed&&solid(p.live.registry,s),'INVALID_FOUNDATION')
  const y=bounds(cells).origin[1]
  const extra=[]
  for(const {at:[x,base,z]} of cells){
    if(base!==y)continue
    for(let n=1;n<=depth+1;n++){
      const at=[x,y-n,z],below=readCell(p,at)
      if(solid(p.live.registry,below))break
      requireThat(below?.name==='air'&&n<=depth,'NO_FOOTING','Need loaded solid ground within depth.',{at,actual:below?.key})
      extra.push({at,state:s})
      requireThat(extra.length+cells.length<=16384,'MODEL_LIMIT')
    }
  }
  cells.push(...extra)
  return extra.length
}

export function modelGrid(cells){
  const g={kind:'model',...bounds(cells)}
  checkBounds(g)
  g.ids=new Int32Array(sizeOf(g)).fill(OMIT)
  for(const {at,state} of cells)g.ids[offset(g,at.map((v,i)=>v-g.origin[i]))]=state.id
  return g
}

function collision(b,at){
  return Object.values(b.entities).some(e=>e.position&&(e===b.entity||e.type==='player')&&
    Math.abs(e.position.x-at[0]-.5)<.8&&Math.abs(e.position.z-at[2]-.5)<.8&&
    e.position.y+1.8>at[1]&&e.position.y<at[1]+1)
}

export function compare(p,g,{offset:start=0,limit=12}={}){
  const b=p.live,data=b.registry,current=capture(p,g)
  const totals={match:0,missing:0,conflict:0,unknown:0,changed:0,occupied:0}
  const items=[],need=new Map(),unsupported=new Set(),distinct=new Set()
  let differences=0,outOfRange=0
  for(let i=0;i<g.ids.length;i++){
    const id=g.ids[i],actual=current.ids[i]
    if(id===OMIT)continue
    const want=stateOf(data,id),have=stateOf(data,actual)
    const at=coord(g,i)
    if(g.kind==='model'){
      distinct.add(id)
      if(!want.allowed)unsupported.add(want.name)
      if(at.some((v,j)=>Math.abs(v-Math.floor([b.entity.position.x,b.entity.position.y,b.entity.position.z][j]))>48))outOfRange++
    }
    const reason=!want||!have?'unknown':actual===id?'match':g.kind==='survey'?'changed':
      have.name!=='air'?'conflict':collision(b,at)?'occupied':'missing'
    totals[reason]++
    if(reason==='match')continue
    if(reason==='missing')bump(need,want.name)
    if(differences++>=start&&items.length<limit)items.push({at,reason,expected:want?.key??null,actual:have?.key??null})
  }
  const ready=g.kind==='model'&&!unsupported.size&&!totals.unknown&&!totals.conflict&&!totals.occupied&&!outOfRange&&
    totals.match+totals.missing<=4096&&distinct.size<=96&&b.game.dimension==='overworld'
  return {totals,differences,items,next:start+items.length<differences?start+items.length:undefined,
    ...(g.kind==='model'?{ready,unsupported:[...unsupported].slice(0,32),outOfRange,states:distinct.size,
      required:Object.fromEntries(need)}:{})}
}

export class Library{
  entries=new Map()
  save(p,g){
    const ref=randomUUID()
    const {origin,size,kind,ids}=g
    const dimension=p.live.game.dimension
    const digest=sha(Buffer.concat([Buffer.from(JSON.stringify([p.cfg.id,dimension,origin,size,kind])),Buffer.from(ids.buffer)]))
    const capturedAt=Date.now()
    const entry={...g,ref,dimension,digest,capturedAt,session:p.journal.session,epoch:p.epoch}
    if(this.entries.size===16)this.entries.delete(this.entries.keys().next().value)
    this.entries.set(ref,entry)
    return {ref,digest,dimension,kind,origin,size,capturedAt}
  }
  get(p,ref){
    const e=this.entries.get(ref)
    requireThat(e&&e.session===p.journal.session&&e.dimension===p.live.game.dimension&&p.epoch===e.epoch,
      'STALE_REGION','Survey or compile again in the current player session.')
    return e
  }
  async survey(p,args,signal){
    const size=args.size
    const b=p.live
    const origin=args.origin??point(b.entity.position.floored()).map((n,i)=>n-Math.floor(size[i]/2))
    if(!args.origin)origin[1]=Math.max(b.game.minY,Math.min(origin[1],b.game.minY+b.game.height-size[1]))
    checkBounds({origin,size})
    const session=p.journal.session,epoch=p.epoch
    if(args.waitMs){
      try{
        await p.changes.wait(()=>{
          requireThat(b===p.bot&&epoch===p.epoch,'STALE_REGION')
          for(let x=origin[0]>>4;x<=((origin[0]+size[0]-1)>>4);x++)
            for(let z=origin[2]>>4;z<=((origin[2]+size[2]-1)>>4);z++)
              if(!b.world.getColumn(x,z))return false
          return true
        },args.waitMs,signal)
      }catch(e){if(e.code!=='CONDITION_TIMEOUT')throw e}
    }
    requireThat(b===p.bot&&session===p.journal.session&&epoch===p.epoch,'STALE_REGION')
    const g=capture(p,{origin,size})
    const info=analyze(p,g,args.footprint)
    return {...this.save(p,g),...info}
  }
  model(p,args){
    const data=p.live.registry
    const base=args.source?this.get(p,args.source):null
    requireThat(!base||!base.ids.includes(UNKNOWN),'INCOMPLETE_SOURCE')
    requireThat(!args.detached||!args.foundation,'FOUNDATION_REQUIRES_SITE')
    const cells=compile(data,args,base?voxels(data,base,'anchor'):args.imported)
    const extended=args.foundation?support(p,cells,args.foundation):0
    const g=modelGrid(cells)
    g.anchor=args.at
    const counts=new Map()
    for(const {state} of cells)bump(counts,state.name)
    requireThat(counts.size<=256,'TOO_MANY_MATERIALS')
    const diff=args.detached?{ready:false,source:'simulation'}:compare(p,g,{limit:6})
    if(diff.ready)g.baseline=capture(p,g).ids
    return {...this.save(p,g),anchor:args.at,blocks:cells.length,foundation:extended,materials:Object.fromEntries(counts),diff}
  }
}
