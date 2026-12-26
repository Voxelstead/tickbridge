// Can a projected inlay match the EXACT set of cells found by a client?
// Rectangles, explicit pixel probes and the polygon share one frozen model.
// The high-resolution error test reads an independently decoded change PNG.
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync} from 'node:fs'
import {basename,join} from 'node:path'
import {blue,shield,front,rose,inlay} from '../../examples/compass.mjs'
import {rgb} from '../../test/rgb.mjs'
import {offline,player,work,totals,write,sha} from '../asterfall/mcp.mjs'

mkdirSync(work,{recursive:true})
const name=basename(mkdtempSync(join(work,'insignia-')))
console.log(name)
const m=await offline(name)
const call=m.call,local=p=>p.map((x,k)=>x-shield.origin[k])
const area=shield.size.reduce((n,x)=>n*x)
const checks={},rows={}

// Independent point test, with no row cache or rounded edge positions.
function inside(u,v,polygon=rose){
  let hit=false
  for(let i=0;i<polygon.length;i++){
    const [x,y]=polygon[i],[b,c]=polygon[(i+1)%polygon.length]
    if((y>v)!==(c>v)&&u<x+(b-x)*(v-y)/(c-y))hit=!hit
  }
  return hit
}

// Hold the view on one cell, so each crop has an exact denominator.
// Include self-crossings, reverse winding and every size from 3 to 64.
async function boundaries(){
  let state=25117,total=0,selected=0
  const random=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296}
  const {ref}=await call('model',{player,size:[1,1,1],origin:[-7,29,25],keep:true,pieces:[{block:'blue_wool',from:[0,0,0]}]})
  const shots=[{eye:[-6.5,29.5,24],focus:[-6.5,29.5,25.5],fov:36}]
  for(let i=0;i<80;i++){
    const width=96+Math.floor(random()*75),h=Math.floor(width*9/16)
    const polygon=Array.from({length:3+i*17%62},()=>[random(),random()])
    const rect=i%2?[[0,0],[1,1]]:[[random()*.2,random()*.2],[1-random()*.2,1-random()*.2]]
    const probe=async opts=>(await call('view',{player,mode:'camera',shots,ref,width,
      extract:{polygon,rect,...opts}})).render.extract
    let n=0
    for(let y=0;y<h;y++)for(let x=0;x<width;x++){
      const u=(x+.5)/width,v=(y+.5)/h
      if(u>=rect[0][0]&&v>=rect[0][1]&&u<rect[1][0]&&v<rect[1][1]&&inside(u,v,polygon))n++
    }
    total+=width*h
    selected+=n
    const limit=Math.floor(n*100/(width*h))
    assert.equal((await probe({})).pixels,n)
    assert.equal((await probe({polygon:polygon.toReversed()})).pixels,n)
    if(limit>0)assert.equal((await probe({minFill:limit})).pixels,n)
    if(limit<100)assert.equal((await probe({minFill:limit+1})).cells,0)
  }
  return {total,selected}
}

const samples=[],boxes=[]
for(let y=0;y<54;y++){
  let start
  for(let x=0;x<=96;x++){
    const uv=[(x+.5)/96,(y+.5)/54]
    if(x<96&&inside(...uv)){
      samples.push(uv)
      start??=x
    }else if(start!=null){
      const last=boxes.find(b=>b[0]===start&&b[2]===x&&b[3]===y)
      if(last)last[3]++
      else boxes.push([start,y,x,y+1])
      start=undefined
    }
  }
}

async function rectangles(base){
  let ref=base,batch=[]
  async function paint(){
    const template={ref,at:shield.origin}
    ref=(await call('model',{player,summary:true,template,stamps:batch})).ref
    batch=[]
  }
  for(const [x,y,u,v] of boxes){
    const rect=[[x/96,y/54],[u/96,v/54]]
    const {render:{extract}}=await call('view',{player,ref:base,mode:'camera',shots:[front],
      coverage:[{only:blue}],width:96,extract:{rect}})
    if(!extract.cells)continue
    assert(extract.ref)
    batch.push({ref:extract.ref,at:local(extract.origin),replace:blue.map(b=>[b,'gold_block'])})
    if(batch.length===7)await paint() // Keep space for the result of the last batch.
  }
  if(batch.length)await paint()
  return ref
}

async function probes(base){
  const found=new Map()
  for(let i=0;i<samples.length;i+=32){
    const picks=samples.slice(i,i+32)
    const {render}=await call('view',{player,ref:base,mode:'camera',width:96,...front,picks})
    assert.equal(render.picks.length,picks.length)
    for(const {hit} of render.picks)if(hit&&blue.includes(hit.state))found.set(hit.at.join(),hit)
  }
  // Coalesce contiguous rows before submitting one model request.
  const pieces=[]
  const hits=[...found.values()].sort(({at:[x,y,z]},{at:[a,b,c]})=>y-b||z-c||x-a)
  for(const {at} of hits){
    const from=local(at),last=pieces.at(-1),end=last?.to??last?.from
    if(end&&end[1]===from[1]&&end[2]===from[2]&&end[0]+1===from[0])last.to=from
    else pieces.push({block:'gold_block',from})
  }
  const plan=await call('model',{player,summary:true,template:{ref:base,at:shield.origin},pieces})
  return {ref:plan.ref,found,runs:pieces.length}
}

async function verify(ref,against,found){
  let offset=0
  const cells=new Set()
  do{
    const c=await call('compare',{player,ref,against,offset,limit:128})
    assert.equal(c.compared,area)
    assert.equal(c.unknown+c.gained+c.lost,0)
    assert.equal(c.changed,found.size)
    for(const [at,before,after] of c.changes){
      const k=at.join()
      assert.equal(found.get(k).state,before)
      assert.equal(after,'gold_block')
      cells.add(k)
    }
    offset=c.next
    if(offset!=null)assert.equal(offset,cells.size)
  }while(offset!=null)
  assert.equal(cells.size,found.size)
  return sha(JSON.stringify([...cells].sort()))
}

async function error(before,ref){
  let image
  const {render}=await call('view',{player,ref,mode:'camera',shots:[front],before,
    width:768,image:'changes'},{consume:png=>{image=png}})
  const {width:w,height:h}=render
  const pixels=rgb(image,w,h),color=parseInt(render.legend.colors.replaced.slice(1),16)
  let want=0,painted=0,both=0
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const expected=inside((x+.5)/w,(y+.5)/h)
    const actual=pixels.readUIntBE(3*(y*w+x),3)===color
    if(actual)painted++
    if(expected)want++
    if(actual&&expected)both++
  }
  assert.equal(painted,render.shots[0].delta.replaced)
  return {want,painted,both,missed:want-both,extra:painted-both,error:want+painted-2*both}
}

try{
  const {ref}=await call('model',{player,...shield,keep:true})
  m.phase('rectangles')
  const strips=await rectangles(ref)
  m.phase('picks')
  const {ref:points,found,runs}=await probes(ref)
  m.phase('polygon')
  const direct=await inlay(call,player,ref,{width:96})
  m.phase('proof')
  assert.equal(direct.cells,found.size)
  assert.equal(direct.pixels,samples.length)
  const hashes=[]
  for(const plan of [strips,points,direct.plan.ref])hashes.push(await verify(ref,plan,found))
  assert.equal(new Set(hashes).size,1)
  Object.assign(checks,{hash:hashes[0],area,runs,boxes:boxes.length,pixels:samples.length,cells:found.size})
  rows.polygon=await error(ref,direct.plan.ref)
  for(const [tag,minFill] of [['any',undefined],['half',50],['all',100]]){
    m.phase(tag)
    const edit=await inlay(call,player,ref,{width:384,minFill})
    m.phase('proof')
    rows[tag]={...await error(ref,edit.plan.ref),cells:edit.cells}
  }
  assert(rows.half.error<rows.any.error&&rows.half.error<rows.all.error)
  assert(rows.half.error<rows.polygon.error)
  checks.boundaries=await boundaries()
}finally{await m.close()}

const costs={}
for(const label of ['rectangles','picks','polygon','any','half','all']){
  const batch=m.rows.filter(r=>r.phase===label)
  const row=costs[label]=totals(batch)
  if(batch.some(r=>r.argT==null)){delete row.argT;delete row.bodyT}
  console.log(label,row.calls,row.argT!=null?row.argT+row.bodyT:'-',rows[label]?.error??'-')
}
assert.equal(costs.polygon.calls,2)
assert.equal(costs.picks.calls,Math.ceil(samples.length/32)+1)
write(join(m.out,'audit.json'),{ok:true,checks,rows,costs})
console.log('PASS',checks.cells,'identical coordinates on',checks.area,'cells')
