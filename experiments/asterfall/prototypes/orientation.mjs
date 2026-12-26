// Compare the local state transform with Paper's BlockData API separately
// from whether a rendered surface *looks* mirrored or can hold its position.
import assert from 'node:assert/strict'
import {join,dirname} from 'node:path'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {orient,studioBlocks,parseState} from '../../../src/materials.mjs'
import {readSchematic} from '../../../src/schematic.mjs'
import {data,state} from '../canvas.mjs'
import {work,write,read,sha,users} from '../mcp.mjs'
import {readAtlas} from '../atlas.mjs'
import {begin,prepare} from '../lab.mjs'

const [label='orientation',mode='live',atlas]=process.argv.slice(2)
assert(['live','--local'].includes(mode))
assert(/^[a-z0-9_-]+$/i.test(label))
const folder=join(work,label)
mkdirSync(folder,{recursive:true})
const ids=[]
for(const name of studioBlocks()){
  const b=data.blocksByName[name]
  if(!b)continue
  for(let id=b.minStateId;id<=b.maxStateId;id++)if(state(id).allowed)ids.push(id)
}
ids.sort((a,b)=>a-b)
assert.equal(ids.length,new Set(ids).size)
const input=ids.map(id=>state(id).key+'\n').join('')
const path=join(folder,'run.local.json')
if(mode!=='--local'){
  writeFileSync(join(work,'states.txt'),input)
  const manifest=prepare({orientation:true,players:users.slice(0,2),studio:false,probe:false})
  write(path,{manifest})
  const m=await begin(label,manifest,[])
  try{assert(!m.status.capabilities.studio)}
  finally{await m.close()}
}
const {manifest}=read(path)
const file=join(dirname(manifest),'plugins','AsterTurns','output.tsv')
const raw=readFileSync(file,'utf8').replaceAll('\r\n','\n')
const lookup=new Map(),table=new Map(),boxes=new Map()
for(const [i,row] of raw.replace(/\n$/,'').split('\n').entries()){
  const fields=row.split('\t')
  assert.equal(fields.length,9)
  const shape=fields.pop().split(';').filter(Boolean).map(b=>b.split(',').map(Number))
  assert(shape.every(b=>b.length===6&&b.every(Number.isFinite)))
  boxes.set(ids[i],shape)
  const values=fields.map(s=>{
    if(!lookup.has(s))lookup.set(s,parseState(data,s).id)
    return lookup.get(s)
  })
  assert.equal(values[0],ids[i])
  assert.equal(values.length,8)
  assert(values.every(id=>state(id).allowed))
  table.set(values[0],values)
}
assert.equal(table.size,ids.length)
write(join(folder,'table.json'),[...table.values()])
write(join(folder,'boxes.json'),[...boxes])
const stats=()=>({same:0,different:0,refused:0})
const report={allowed:ids.length,materials:new Set(ids.map(id=>state(id).name)).size,input:sha(input),output:sha(raw),operations:Array.from({length:8},stats),laws:{rotate:0,mirror:0,compound:0},differences:{}}
const add=(counts,id,i)=>{
  const original=state(id),expected=table.get(id)[i]
  let actual
  try{actual=orient(data,original,i%4,i>=4).id}catch(e){if(e.code!=='UNSUPPORTED_ROTATION'&&e.message!==original.key&&e.message!=='UNSUPPORTED_ROTATION')throw e}
  const k=actual===undefined?'refused':actual===expected?'same':'different'
  counts[k]++
  return {k,expected,actual}
}
for(const [id,values]of table){
  const turn=k=>table.get(k)[1],mirror=k=>table.get(k)[4]
  if(turn(turn(turn(turn(id))))!==id||turn(turn(id))!==values[2]||turn(values[2])!==values[3])report.laws.rotate++
  if(mirror(mirror(id))!==id)report.laws.mirror++
  if(turn(values[4])!==values[5]||turn(values[5])!==values[6]||turn(values[6])!==values[7]||mirror(turn(id))!==values[7])report.laws.compound++
  for(let i=0;i<8;i++){
    const {k,expected,actual}=add(report.operations[i],id,i)
    if(k!=='same'){
      const key=Object.keys(state(id).props).sort().join(',')
      const r=report.differences[key]??={...stats(),example:{op:i,input:state(id).key,expected:state(expected).key,actual:actual===undefined?null:state(actual).key}}
      r[k]++
    }
  }
}
// Axis-aligned collisions from Bukkit at (0,0,0). Compare the union, not
// a particular decomposition into boxes. A box can extend beyond one cell.
const normalize=b=>b.map(x=>Math.round(x*1e9))
const ordered=xs=>xs.map(normalize).sort((a,b)=>a.join().localeCompare(b.join()))
function equal(left,right){
  const a=ordered(left),b=ordered(right)
  if(JSON.stringify(a)===JSON.stringify(b))return true
  const p=[0,1,2].map(i=>{
    const coordinates=[...new Set([...a,...b].flatMap(v=>[v[i],v[i+3]]))].sort((a,b)=>a-b)
    return coordinates.slice(1).map((x,j)=>(x+coordinates[j])/2)
  })
  function has(boxes,x,y,z){
    return boxes.some(t=>t[0]<x&&x<t[3]&&t[1]<y&&y<t[4]&&t[2]<z&&z<t[5])
  }
  for(const x of p[0])for(const y of p[1])for(const z of p[2])
    if(has(a,x,y,z)!==has(b,x,y,z))return false
  return true
}
function move([x,y,z,X,Y,Z],i){
  if(i>=4)[x,X]=[1-X,1-x]
  for(let n=0;n<i%4;n++)[x,X,z,Z]=[1-Z,1-z,x,X]
  return [x,y,z,X,Y,Z]
}
const bins=()=>({same:0,different:0,refused:0})
const metrics=()=>({paper:bins(),js:bins()})
const byGroup={}
const cases=Array.from({length:8},metrics)
const mismatched=new Map()
const corrections=Array.from({length:8},()=>new Map())
for(const [id,shape]of boxes){
  const first=state(id)
  const props=Object.keys(first.props).sort().join(',')
  for(const [i,t]of table.get(id).entries()){
    const expected=shape.map(v=>move(v,i))
    let js
    try{js=orient(data,first,i%4,i>=4).id}catch(e){if(first.name!=='rail'||!i)throw e}
    const physical=equal(expected,boxes.get(t))
    const local=js===undefined?'refused':js===t?(physical?'same':'different'):equal(expected,boxes.get(js))?'same':'different'
    const paper=physical?'same':'different'
    cases[i].paper[paper]++
    cases[i].js[local]++
    if(!physical||local!=='same'){
      const row=byGroup[props]??={...metrics(),examples:[]}
      row.paper[paper]++
      row.js[local]++
      if(row.examples.length<2)row.examples.push({before:first.key,i,paper:state(t).key,js:js===undefined?null:state(js).key})
      mismatched.set(id,(mismatched.get(id)??0)+1)
    }
    // Require JS to supply the state and cover the transformed geometry.
    if(local==='same')corrections[i].set(id,js)
  }
}
report.collision={cases,byGroup,affected:mismatched.size,covered:corrections.map(t=>t.size)}
// The experimental binary contains only the two index permutations for
// labels that satisfy the geometry checks and the eight symmetries. The
// block labels come from the versioned registry. Paper supplies the tests.
const selectors=new Set(ids.filter(id=>corrections.every(op=>op.has(id))))
const ranges=Object.keys(data.blocksByStateId).map(Number)
const turns=Buffer.alloc((Math.max(...ranges)+1)*4,255)
turns.writeUInt32LE(0)
let accepted=0
for(const id of selectors){
  const orbit=corrections.map(op=>op.get(id))
  if(orbit.some(j=>!selectors.has(j)))continue
  const rotate=k=>corrections[1].get(k),mirror=k=>corrections[4].get(k)
  // A quarter-turn increments the low bits. Reflection toggles the
  // mirrored half and reverses the requested number of quarter-turns.
  if(orbit.some((j,i)=>rotate(j)!==orbit[(i&4)+((i+1)&3)]||mirror(j)!==orbit[((i^4)&4)+((4-i)&3)]))continue
  assert(orbit.every(j=>state(j).name===state(id).name))
  turns.writeUInt16LE(rotate(id),4*id)
  turns.writeUInt16LE(mirror(id),4*id+2)
  accepted++
}
for(const id of ids)for(const axis of [0,2]){
  const j=turns.readUInt16LE(4*id+axis)
  assert(j===65535||turns.readUInt16LE(4*j)!==65535)
}
report.lookup={accepted,rejected:ids.length-accepted,bytes:turns.length,sha:sha(turns)}
writeFileSync(join(work,'turns.bin'),turns)
function compare(file,source){
  const bytes=readFileSync(file)
  let ids
  if(source){
    assert.throws(()=>readSchematic(data,bytes),e=>e.code==='REGION_LIMIT')
    ids=[...readAtlas(source).values()]
    assert.equal(sha(bytes),read(join(work,source,'proof.json')).digest)
  }else ids=readSchematic(data,bytes).ids.filter(Boolean)
  const frequency=new Map()
  for(const id of ids)frequency.set(id,1+(frequency.get(id)??0))
  const result={sha:sha(bytes),states:frequency.size,blocks:ids.length,operations:Array.from({length:8},stats),examples:[]}
  result.excluded=Array.from(frequency).filter(([id])=>turns.readUInt16LE(4*id)===65535).reduce((s,[,n])=>s+n,0)
  for(const [id,n]of frequency)for(let i=0;i<8;i++){
    const {k}=add(result.operations[i],id,i)
    result.operations[i][k]+=n-1
    if(k!=='same'&&i===4&&result.examples.length<4)result.examples.push({label:state(id).key,count:n})
  }
  return result
}
report.gate=compare(join(work,'arch.schem'))
if(atlas){
  assert(/^[a-z0-9_-]+$/i.test(atlas))
  report.arena=compare(join(work,atlas,'Asterfall-26.3.schem'),atlas)
}
report.ok=true
write(join(folder,'audit.json'),report)
console.log(report.materials,report.allowed,report.laws,report.operations,report.collision.cases[4],report.collision.covered)
