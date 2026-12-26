// Run three authoring workflows on exactly the same empty plot. The reader
// checks the final 28,350 cells in addition to the inline per-plan proof.
// Include the initial recipe in every cost, without pre-approved import files.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {basename,join} from 'node:path'
import {stage} from '../../tools/native-prepare.mjs'
import {voxels} from '../../src/terrain.mjs'
import {readSchematic} from '../../src/schematic.mjs'
import {arch} from '../asterfall/arch.mjs'
import {add,rotate,data,nativeArch} from '../asterfall/canvas.mjs'
import {validate} from '../asterfall/build.mjs'
import {begin} from '../asterfall/lab.mjs'
import {users,sha,write,totals} from '../asterfall/mcp.mjs'
import {inputs} from './input.mjs'

const {out}=await inputs('gates',[])
const ways=['explicit','template','stamps']
const files=Object.fromEntries(ways.map(v=>[v,join(out,v+'.schem')]))
const manifest=stage(['--profile','263','--studio','--static-plot','--revisions',
  ...ways.flatMap(key=>['--export',key+'='+files[key]])])
const [player,reader]=users
const m=await begin(basename(out),manifest,[player,reader],'LabShop')
const {call,phase}=m
const report={plans:[]}
const sub=(a,b)=>a.map((v,i)=>v-b[i])
const dirs=['north','east','south','west']
const pivot=[7,0,3]
const turns=[0,1,2,3],width=[15,14,7],size=[45,14,45]
const edit={from:[7,9,5],block:'ochre_froglight'}
const recipe=arch()
const pieces=[...recipe.pieces,edit]
const count=4*311
const volume=size.reduce((a,b)=>a*b)
const orient=(state,r)=>{
  if(r%2)state=state.replace(/axis=([xz])/,(_,d)=>'axis='+(d==='x'?'z':'x'))
  return state.replace(/facing=(north|east|south|west)/,(_,d)=>'facing='+dirs[(dirs.indexOf(d)+r)%4])
}

function explicit(at,r){
  const origin=sub(at,r%2?[3,0,7]:pivot)
  const local=p=>sub(add(at,rotate(sub(p,pivot),r)),origin)
  return {origin,size:r%2?[7,14,15]:width,pieces:pieces.map(({block,from,to})=>({
    block:orient(block,r),from:local(from),to:to&&local(to)
  }))}
}

try{
  phase('setup')
  const {pose}=await call('snapshot',{player,include:['pose']})
  const origin=add(pose.server.map(Math.floor),[-22,6,-22])
  const centre=add(origin,[22,0,22])
  const anchors=turns.map(r=>add(centre,rotate([0,0,-15],r)))
  const expected=new Map()
  // Rotate final states from the original sparse geometry independently
  // of both the piece transforms and Tickbridge's template implementation.
  const source=[...voxels(data,nativeArch())]
  assert.equal(source.length,311)
  for(const [r,anchor] of anchors.entries())for(const {at,state} of source){
    let block=state.key
    if(at.join()==='0,9,2'){
      assert.equal(block,'sea_lantern')
      block='ochre_froglight[axis=y]'
    }
    const p=add(anchor,rotate(at,r))
    expected.set(sub(p,origin).join(),orient(block,r))
  }
  assert.equal(expected.size,count)
  assert.equal([...expected.values()].filter(b=>b==='ochre_froglight[axis=y]').length,4)
  const air=await call('survey',{player,origin,size,waitMs:9500})
  assert.deepEqual(air.palette,[['air',volume]])
  const verify=async()=>{
    const r=await call('compare',{player,ref:air.ref,reader,waitMs:9000})
    assert(r.equal&&r.independentReader&&r.compared===volume)
  }
  await verify()
  let checksum
  for(const way of ways){
    phase(way)
    const template=way==='explicit'?null:await call('model',{player,summary:true,keep:true,size:width,pieces})
    const poses=anchors.map((at,r)=>({ref:template?.ref,at,pivot,rotate:90*r}))
    const requests=way==='explicit'?anchors.map(explicit):
      way==='template'?poses.map(template=>({template})):
      [{origin,size,stamps:poses.map(p=>({...p,at:sub(p.at,origin)}))}]
    const commits=[]
    for(const request of requests){
      const plan=await call('model',{player,summary:true,live:true,waitMs:9500,...request})
      validate(plan,count/requests.length)
      const built=await call('construct',{player,op:'apply',ref:plan.ref,deltaSha256:plan.plan.deltaSha256,
        strict:true,reader,waitMs:9000})
      assert.equal(built.effect.status,'serverObserved')
      assert(built.undoable&&built.synced&&built.changed===count/requests.length)
      assert(built.verification.independentReader&&built.verification.equal&&built.verification.unknown===0)
      commits.push(built.undoRef??built.ref)
    }
    phase('verification')
    const grid=await call('survey',{player:reader,origin,size,waitMs:9500})
    assert.equal(grid.known,volume)
    await call('schematic',{op:'save',name:way,player:reader,ref:grid.ref,offset:[0,0,0]})
    const bytes=readFileSync(files[way])
    const selected=readSchematic(data,bytes)
    assert.deepEqual(selected.size,size)
    assert.deepEqual(new Map([...voxels(data,selected)].map(c=>[c.at.join(),c.state.key])),expected)
    checksum??=sha(bytes)
    assert.equal(sha(bytes),checksum)
    phase('restore')
    for(const ref of commits.reverse()){
      const undo=await call('construct',{player,op:'undo',strict:true,ref})
      assert(undo.synced&&undo.changed===count/requests.length)
    }
    await verify()
    if(template)assert((await call('model',{player,library:template.ref})).released)
    m.flush()
    const work=totals(m.rows.filter(r=>r.phase===way))
    report.plans.push({way,count,volume,checksum,work})
    console.log(way,count,volume,work.calls,work.argT,work.bodyT)
  }
  report.ok=true
}finally{
  await m.close()
  write(join(out,'audit.json'),report)
}
