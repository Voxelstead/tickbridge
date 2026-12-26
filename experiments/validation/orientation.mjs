// Geometry oracle for the Rust templates. Generate every Studio state, ask
// Paper directly for its AABBs and transform entire Sponge files over stdio.
// No access to the Rust transform table or to the JS rotation algorithm.
import assert from 'node:assert/strict'
import {basename,dirname,join,relative} from 'node:path'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {root} from '../../src/config.mjs'
import {digest} from '../../src/fixtures.mjs'
import {studioBlocks,parseState} from '../../src/materials.mjs'
import {readSchematic,schematic} from '../../src/schematic.mjs'
import {stage} from '../../tools/native-prepare.mjs'
import {data,state} from '../asterfall/canvas.mjs'
import {dir,home,offline,player,sha,users,work,write} from '../asterfall/mcp.mjs'
import {begin,compileJar} from '../asterfall/lab.mjs'
import {study} from './input.mjs'

const baseline=study.design.orientation
const ids=[]
for(const name of studioBlocks()){
  const b=data.blocksByName[name]
  if(b)for(let id=b.minStateId;id<=b.maxStateId;id++)if(state(id).allowed)ids.push(id)
}
ids.sort((a,b)=>a-b)
const labels=ids.map(id=>state(id).key+'\n').join('')
assert.equal(sha(labels),baseline.input)
assert.equal(ids.length,baseline.allowed)
mkdirSync(work,{recursive:true})
const out=mkdtempSync(join(work,'orientation-'))
console.log(relative(root,out))

async function oracle(){
  assert.equal(readFileSync(join(home,'eula.txt'),'utf8').trim(),'eula=true')
  assert(!existsSync(join(home,'owner.lock')))
  const folder=join(dir,'prototypes','orientation'),file=join(out,'AsterTurns.jar')
  writeFileSync(join(out,'states.txt'),labels,{flag:'wx'})
  compileJar(folder,[join(folder,'Turns.java')],file,['-C',out,'states.txt'])
  const project=join(out,'project.json')
  write(project,{shop:false,players:users.slice(0,2),plugins:[
    {name:'AsterTurns',file:basename(file),sha256:digest(file)}]})
  const manifest=stage(['--profile','263','--project',project])
  const m=await begin(basename(out)+'-observer',manifest,[])
  try{assert(!m.status.capabilities.studio)}
  finally{await m.close()}
  const raw=readFileSync(join(dirname(manifest),'plugins','AsterTurns','output.tsv'),'utf8').replaceAll('\r\n','\n')
  assert.equal(sha(raw),baseline.output)
  const cells=new Map(),index=new Map(ids.map(id=>['minecraft:'+state(id).key,id]))
  for(const [i,row] of raw.replace(/\n$/,'').split('\n').entries()){
    const fields=row.split('\t')
    assert.equal(fields.length,9)
    const boxes=fields.pop().split(';').filter(Boolean).map(b=>b.split(',').map(Number))
    const names=fields.map(s=>index.get(s)??parseState(data,s).id)
    assert.equal(names[0],ids[i])
    cells.set(ids[i],{boxes,names})
  }
  assert.equal(cells.size,ids.length)
  return cells
}

// Bukkit returns disjoint covers. Compare volumes and intersections
// instead of using the registry generator's partition into intervals.
const size=b=>(b[3]-b[0])*(b[4]-b[1])*(b[5]-b[2])
const volume=boxes=>boxes.reduce((n,b)=>n+size(b),0)
function equivalent(a,b){
  let overlap=0
  for(const left of a)for(const right of b){
    let v=1
    for(let i=0;i<3;i++)v*=Math.max(0,Math.min(left[i+3],right[i+3])-Math.max(left[i],right[i]))
    overlap+=v
  }
  return Math.abs(volume(a)-overlap)+Math.abs(volume(b)-overlap)<1e-10
}
function project(x,z,edge,t){
  if(t>=4)x=edge-x
  return [[x,z],[edge-z,x],[edge-x,edge-z],[z,edge-x]][t%4]
}
// Compare transformed direction vectors, including a side relative to
// the front. Collision equality alone cannot distinguish the two ends of
// an anvil or the handedness of a row of shelves.
const vectors={north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]}
function direction(a,b,t){
  const u=vectors[a.facing],v=vectors[b.facing]
  if(!u)return
  const verify=(source,dest)=>{
    const [x,z]=project(source[0],source[1],0,t)
    if(x!==dest[0]||z!==dest[1])assert.fail(JSON.stringify({a,b,t}))
  }
  verify(u,v)
  for(const key of ['side_chain','hinge','shape','type']){
    if(!/(?:^|_)(?:left|right)$/.test(a[key]))continue
    const side=([x,z],name)=>{
      assert(/(?:^|_)(?:left|right)$/.test(name))
      return name.endsWith('left')?[z,-x]:[-z,x]
    }
    verify(side(u,a[key]),side(v,b[key]))
  }
}
function shape(boxes,t){
  return boxes.map(([x,y,z,X,Y,Z])=>{
    const [a,b]=project(x,z,1,t),[c,d]=project(X,Z,1,t)
    return [Math.min(a,c),y,Math.min(b,d),Math.max(a,c),Y,Math.max(b,d)]
  })
}

// The selection box for three quarters covers the whole square.
// Check the occupied corners too. The starting corner is NW for north.
// Further segments follow counterclockwise, as in SegmentableBlock.
function quarters({props}){
  const n=props.flower_amount??props.segment_amount
  if(n==null)return
  const side=['north','west','south','east'].indexOf(props.facing)
  assert(side>=0)
  return Array.from({length:Number(n)},(_,i)=>[[0,0],[0,1],[1,1],[1,0]][(i+side)%4])
}

const cells=await oracle()
const file=key=>join(out,key+'.schem')
const offsets=i=>[i%50,Math.floor(i/2500),Math.floor(i/50)%50]
function fixture(key,blocked=new Set()){
  const values=new Int32Array(20000)
  ids.forEach((v,i)=>{if(!blocked.has(v))values[i]=v})
  writeFileSync(file(key),schematic(data,{origin:[0,0,0],size:[50,8,50],ids:values}),{flag:'wx'})
}
fixture('all')
const outputs=Object.fromEntries(Array.from({length:8},(_,i)=>['turn'+i,file('turn'+i)]))
const inputs=Object.fromEntries(Array.from({length:8},(_,i)=>[i?'part'+i:'all',file(i?'part'+i:'all')]))
const m=await offline(basename(out),{read:inputs,write:outputs})
const load=name=>m.call('schematic',{op:'load',player,name,keep:name==='all',summary:true})
const audit={states:ids.length,reasons:{},operations:[]}
try{
  const excluded=Array.from({length:8},()=>new Set())
  const seen=new Set()
  const all=await load('all')
  assert.equal(all.plan.outsideStudioPalette,0)
  assert.equal(all.plan.targeted,ids.length)
  let offset=0
  do{
    const page=await m.call('survey',{player,format:'orientation',limit:128,offset,ref:all.ref})
    const {blocks,blocked,limited,allowed}=page.orientation
    assert.equal(blocks,ids.length)
    assert.equal(blocked+limited,page.total)
    assert.deepEqual(allowed,{rotate:[],mirror:[]})
    for(const [key,n,at,reason,choices] of page.exceptions){
      assert.equal(n,1)
      const id=parseState(data,key).id
      assert.equal(ids[at[0]+at[2]*50+at[1]*2500],id)
      assert(!seen.has(id))
      seen.add(id)
      audit.reasons[reason]=(audit.reasons[reason]??0)+1
      assert.equal(reason==='limited',Boolean(choices.rotate.length+choices.mirror.length))
      for(let t=1;t<8;t++){
        const angles=t>=4?choices.mirror:choices.rotate
        if(!angles.includes(90*(t%4)))excluded[t].add(id)
      }
    }
    offset=page.next
    assert.equal(offset??page.total,seen.size)
    audit.blocked=blocked
    audit.limited=limited
  }while(offset!==undefined)
  assert(audit.blocked>0&&audit.limited>0&&seen.size<ids.length*.02)

  for(let t=0;t<8;t++){
    const name='turn'+t,pose={at:[0,0,0],rotate:90*(t%4),mirror:t>=4}
    const transform=ref=>({player,template:{...pose,ref},summary:true})
    if(t)await m.call('model',transform(all.ref),{expect:'UNSUPPORTED_ORIENTATION'})
    const blocked=excluded[t]
    if(t)fixture('part'+t,blocked)
    const source=t?await load('part'+t):all
    assert.equal(source.plan.targeted,ids.length-blocked.size)
    const plan=await m.call('model',transform(source.ref))
    assert.equal(plan.plan.targeted,source.plan.targeted)
    await m.call('schematic',{op:'save',player,name,ref:plan.ref})
    const saved=readSchematic(data,readFileSync(file(name)))
    assert.deepEqual(saved.size,[50,8,50])
    const score={...pose,checked:0,segments:0,directions:0,differentSolid:0,sameName:0,differentName:0,paperWrongShape:0}
    for(let i=0;i<saved.ids.length;i++){
      const [x,y,z]=offsets(i)
      const [X,Z]=project(x,z,49,t)
      const actual=saved.ids[y*2500+Z*50+X]
      const id=ids[i]
      if(id===undefined){assert.equal(actual,0);continue}
      const original=cells.get(id),expected=shape(original.boxes,t)
      const paper=original.names[t]
      const agrees=equivalent(expected,cells.get(paper).boxes)
      if(!agrees)score.paperWrongShape++
      if(t&&blocked.has(id)){assert.equal(actual,0);continue}
      if(!agrees)score.differentSolid++
      assert.equal(state(actual).name,state(id).name)
      assert(equivalent(expected,cells.get(actual).boxes),state(id).key+' op '+t)
      const corners=quarters(state(id))
      if(corners){
        const moved=corners.map(([x,z])=>project(x,z,1,t)).sort()
        assert.deepEqual(quarters(state(actual)).sort(),moved,state(id).key+' quarters '+t)
        score.segments++
      }else if(vectors[state(id).props.facing]){
        direction(state(id).props,state(actual).props,t)
        score.directions++
      }
      if(!t)assert.equal(actual,id)
      if(actual===paper)score.sameName++
      else score.differentName++
      score.checked++
    }
    assert.equal(score.checked,source.plan.targeted)
    audit.operations.push(score)
  }
  audit.ok=true
}finally{
  await m.close()
  write(join(out,'audit.json'),audit)
}
console.log('PASS',JSON.stringify(audit))
