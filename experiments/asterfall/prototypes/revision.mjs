// Read-only feasibility study on two complete independent MCP exports.
// This never authorizes or applies a write on the server.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {writeFileSync} from 'node:fs'
import {work,write,sha,tokens} from '../mcp.mjs'
import {readAtlas} from '../atlas.mjs'
import {key,xyz,rotate,mat,state,teams} from '../canvas.mjs'
import {compose,metrics} from '../map.mjs'

const [first='atlas1',second='atlas2',label='revision']=process.argv.slice(2)
for(const name of [first,second,label])assert(/^[a-z0-9_-]+$/i.test(name))
const one=readAtlas(first),two=readAtlas(second)
const canon=cells=>JSON.stringify([...cells].sort(([a],[b])=>a-b))
const fingerprint=cells=>sha(canon(cells))
const before=fingerprint(one),after=fingerprint(two)
const design=compose(false),study=compose(true)
assert.equal(before,fingerprint(study.cells))
assert.equal(after,fingerprint(design.cells))
const changes=[]
const groups={}
const group=(name,k)=>{
  if(name.startsWith('koi'))return 'koi'
  const part=design.parts.find(p=>p.name===name)
  const [x,y,z]=rotate(xyz(k).map((v,i)=>v-part.origin[i]),-part.turn)
  if(y>=20&&x>=10)return 'sail'
  if(x<=-6&&y>=3)return 'canopy'
  if(z<=-8)return 'forge'
  return 'counter'
}
const owners=new Map()
for(const {name,cells} of [...study.parts,...design.parts])for(const k of cells.keys())owners.set(k,name)
for(const k of new Set([...one.keys(),...two.keys()])){
  const a=one.get(k)??0,b=two.get(k)??0
  if(a===b)continue
  const name=group(owners.get(k),k)
  const row=groups[name]??={added:0,changed:0,removed:0}
  row[a===0?'added':b===0?'removed':'changed']++
  changes.push([k,a,b])
}
changes.sort(([a],[b])=>a-b)
// Model the full known air mask separately from the sparse value map.
function validate(world,ops,unknown=new Set(),allowed=owners){
  const done=[],todo=[],blocks=[]
  for(const [k,a,b] of ops){
    const value=world.get(k)??0
    if(!allowed.has(k))blocks.push('unowned')
    else if(unknown.has(k))blocks.push('unknown')
    else if(value===b)done.push(k)
    else if(value===a)todo.push([k,b])
    else blocks.push('conflict')
  }
  if(blocks.length)return {blocked:blocks.length,reason:blocks[0],committed:0}
  const out=new Map(world)
  for(const [k,v] of todo)if(v)out.set(k,v);else out.delete(k)
  return {committed:todo.length,same:done.length,hash:fingerprint(out)}
}
const forward=validate(one,changes),inverse=validate(two,changes.map(([k,a,b])=>[k,b,a]))
assert.equal(forward.hash,after)
assert.equal(inverse.hash,before)
const replay=validate(two,changes)
assert.equal(replay.committed,0)
const [k,v,n]=changes[Math.floor(changes.length/2)]
const drift=new Map(one)
drift.set(k,[mat('stone'),mat('gold_block'),mat('glass')].find(x=>x!==v&&x!==n))
const mask=new Map(owners);mask.delete(k)
const guards=[validate(drift,changes),validate(one,changes,new Set([k])),validate(one,changes,new Set(),mask)]
assert.deepEqual(guards.map(x=>x.reason),['conflict','unknown','unowned'])
assert(guards.every(x=>x.committed===0))
const half=new Map(one)
for(const [p,,value] of changes.slice(0,Math.floor(changes.length/2)))if(value)half.set(p,value);else half.delete(p)
const partial=validate(half,changes)
assert.equal(partial.hash,after)
assert.equal(partial.committed+partial.same,changes.length)

// Compare material overrides against rotation of an actual reference component.
// ids are local to precisely this pinned data version. No interchange claim.
const masters=[],instances=[]
const resolved=new Map()
for(const part of design.parts){
  const root=part.name.startsWith('koi')?'koi0':teams.includes(part.name)?'red':'sol'
  const proto=design.parts.find(p=>p.name===root)
  if(root===part.name)masters.push([root,[...part.cells]])
  const overrides=[]
  for(const [k,id]of proto.cells){
    const loc=key(...rotate(xyz(k),part.turn))
    let tag=mat(id,part.turn)
    if(part.cells.get(loc)!==tag){
      tag=part.cells.get(loc)
      assert(tag!==undefined)
      overrides.push([k,tag])
    }
    assert(!resolved.has(loc))
    resolved.set(loc,tag)
  }
  instances.push([root,part.turn,overrides])
}
assert.equal(fingerprint(resolved),after)
function size(obj){
  const s=JSON.stringify(obj)
  return {bytes:Buffer.byteLength(s),gzipBytes:gzipSync(s).length,tokenProxy:tokens(s)}
}
const report={first:one.size,second:two.size,total:changes.length,groups,forward,inverse,partial,replay,guards,
  instancing:{prototypeCells:masters.reduce((n,[,x])=>n+x.length,0),overrides:instances.reduce((n,[,,x])=>n+x.length,0),
    masterCount:masters.length,instanceCount:instances.length,exact:fingerprint(resolved)===after,
    flat:size(JSON.parse(canon(two))),template:size([masters,instances])},
  delta:size(changes)}
write(join(work,label+'.json'),report)
console.log(JSON.stringify(report))
