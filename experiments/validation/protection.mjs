// Can we edit the front without changing what is visible from a deck?
// One fixed camera, six fixed cameras, or every eye in the same box.
// No Minecraft connection. Only selection is included in A/B/C timings.
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync} from 'node:fs'
import {basename,join} from 'node:path'
import {offline,player,work,write} from '../asterfall/mcp.mjs'
import {silkport,livery,deckLivery} from '../../examples/silkport.mjs'

mkdirSync(work,{recursive:true})
const name=basename(mkdtempSync(join(work,'protection-')))
console.log(name)
const m=await offline(name)
const {call,phase,out}=m
const orders=['ABC','BCA','CAB','CBA','ACB','BAC']
const rows={A:{},B:{},C:{}}
const timings={}
try{
  const {result:{ref},base}=await silkport(call,player)
  const {marks}=await call('survey',{player,ref,format:'marks'})
  const A=livery(marks),C=deckLivery(marks)
  const {shots,extract,...lens}=A
  const rear=shots.at(-1),shift=([x,y,z])=>({
    ...rear,eye:rear.eye.map((a,i)=>a+[x,y,z][i])
  })
  const posts=[[0,0,0],[0,0,-9],[-12,-1.5,-9],[12,-1.5,-9],[-12,4,0],[12,4,0]].map(shift)
  const B={...lens,shots:[...C.shots,...posts],extract:{...extract,protectLast:posts.length}}
  const request={A,B,C}
  const select=async arm=>{
    const {render}=await call('view',{player,ref,...request[arm]})
    const {cells,pixels,unprovenCells,excludedCells,unknownPixels,ref:part,origin}=render.extract
    assert(part&&!unknownPixels)
    assert.equal(cells+unprovenCells+excludedCells,124)
    const selection={cells,pixels,unprovenCells,excludedCells}
    const row=rows[arm]
    if(row.selection)assert.deepEqual(selection,row.selection)
    else row.selection=selection
    return {ref:part,at:origin.map((v,k)=>v-base.origin[k]),replace:[['red_wool','gold_block']]}
  }
  for(const arm of 'ABC')await select(arm)
  for(let i=0;i<4;i++)for(const order of orders)for(const arm of order){
    phase(arm)
    await select(arm)
  }
  phase('check')
  // Heights and depths between the fixed cameras, including the edges.
  const positions=[[0,0],[4,0],[0,-9],[-1.5,-9],[1.25,-4.5]].flatMap(([y,z])=>
    Array.from({length:17},(_,i)=>shift([(i-8)*1.5,y,z])))
  for(const {eye} of positions){
    const [lo,hi]=C.extract.protectFrom
    assert(eye.every((v,k)=>v>=lo[k]&&v<=hi[k]))
  }
  for(const arm of 'ABC'){
    const stamp=await select(arm)
    const painted=await call('model',{player,ref,stamps:[stamp]})
    const {selection}=rows[arm]
    assert.equal(painted.draft.changed,selection.cells)
    const changed=async (shots,width)=>{
      const {render}=await call('view',{player,ref:painted.ref,before:ref,...lens,shots,width})
      return render.shots.map(({delta})=>{
        assert.equal(delta.gained+delta.lost+delta.uncertain,0)
        return delta.replaced
      })
    }
    const [first,second,back]=await changed(A.shots,240)
    assert.equal(first+second,selection.pixels)
    assert.equal(back,0)
    const checks=[]
    for(const width of [240,384]){
      const pixels=[]
      for(let i=0;i<positions.length;i+=8)pixels.push(...await changed(positions.slice(i,i+8),width))
      if(arm==='A')assert(pixels.some(Boolean))
      if(arm==='C')assert(pixels.every(n=>n===0))
      checks.push({width,pixels})
    }
    rows[arm].checks=checks
  }
}finally{
  await m.close()
}
const quantiles=xs=>{
  const sorted=xs.toSorted((a,b)=>a-b)
  return [.5,.95].map(q=>sorted[Math.ceil(q*xs.length)-1])
}
for(const [arm,r] of Object.entries(rows)){
  const calls=m.rows.filter(v=>v.phase===arm)
  assert.equal(calls.length,24)
  const tokens=calls.every(c=>c.argT!=null&&c.bodyT!=null)
  timings[arm]={us:calls.map(c=>c.us),input:tokens?calls.map(c=>c.argT):undefined,
    result:tokens?calls.map(c=>c.bodyT):undefined}
  console.log(arm,r.selection,r.checks.map(({pixels})=>[pixels.filter(Boolean).length,Math.max(...pixels)]),
    quantiles(timings[arm].us),tokens&&quantiles(calls.map(c=>c.argT+c.bodyT)))
}
write(join(out,'audit.json'),{ok:true,orders,rows,timings})
