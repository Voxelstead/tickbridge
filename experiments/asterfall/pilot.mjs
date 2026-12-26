// Author the facade with native MCP first. Feed its exact exported block
// states into the map compiler. All deliberate rejections here are read-only.
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,copyFileSync} from 'node:fs'
import {join} from 'node:path'
import {arch} from './arch.mjs'
import {offline,player,work,sha,write,pages} from './mcp.mjs'
import {readSchematic} from '../../src/schematic.mjs'
import {driver,loadConfig} from '../../src/config.mjs'
import {parseState} from '../../src/materials.mjs'

mkdirSync(work,{recursive:true})
const file=join(mkdtempSync(join(work,'gate-')),'arch.schem')
const m=await offline('pilot',{write:{arch:file}})
const {call,out,phase}=m
const report={gradients:[],tests:{}}
const extra={from:[7,9,5],block:'ochre_froglight'}
try{
  phase('palette')
  for(const [color,toColor] of [[[55,70,88],[232,193,138]],[[41,71,81],[102,202,172]],[[94,39,55],[255,190,131]]]){
    const {gradient}=await call('registry',{kind:'palette',color,toColor,steps:7,limit:2})
    report.gradients.push({color,toColor,gradient})
  }
  for(const query of ['red_poplar_leaves','oak_fence','lantern','waxed_oxidized_cut_copper_stairs','iron_chain','blue_wool','red_bed']){
    const {exact}=await call('registry',{kind:'block',query,limit:1})
    assert.ok(exact?.studio)
  }
  phase('gate')
  const recipe=arch()
  const gate=await call('model',{player,...recipe})
  assert.equal(gate.unknown,0)
  assert.equal(gate.plan.outsideStudioPalette,0)
  assert.equal(gate.plan.targeted,311)
  const ref=gate.ref
  const views={
    cropped:{mode:'camera',eye:[7.5,6.6,20],focus:[7.5,6.6,3],fov:66},
    front:{mode:'camera',eye:[7.5,7,27],focus:[7.5,7,3],fov:66},
    iso:{mode:'iso'},slice:{mode:'slice',z:5}
  }
  for(const [image,v] of Object.entries(views)){
    const {render}=await call('view',{ref,player,width:512,pick:[.5,.5],...v},{image})
    assert.equal(render.clientPixels,false)
    report.tests[image]={width:render.width,height:render.height,hit:render.probe.hit}
  }
  await call('schematic',{op:'save',name:'arch',player,ref,offset:[-7,0,-3]})
  const bytes=readFileSync(file)
  const {data}=driver(loadConfig('263'))
  const check=readSchematic(data,bytes)
  assert.deepEqual(check.origin,[-7,0,-3])
  assert.deepEqual(check.size,recipe.size)
  phase('read-back')
  const runs=await pages(call,ref)
  for(const [i,n,label] of runs){
    const id=parseState(data,label).id
    assert.ok(check.ids.subarray(i,i+n).every(x=>x===id))
  }
  report.gate={pieces:recipe.pieces.length,plan:gate.plan,states:gate.total,runs:runs.length,sha:sha(bytes)}
  copyFileSync(file,join(work,'arch.schem'))
  // Can we replace one lamp without re-describing its neighbours?
  phase('revision')
  await call('model',{player,ref,pieces:[extra]},{expect:'SURVEY_REQUIRED'})
  const edited=await call('model',{player,size:recipe.size,pieces:[...recipe.pieces,extra]})
  const change=await call('compare',{player,ref,against:edited.ref})
  assert.equal(change.changed,1)
  report.tests.revision=change.changes
  phase('bounds')
  await call('model',{player,size:[189,72,189],pieces:[extra]},{expect:'MODEL_BOUNDS'})
  await call('model',{player,size:[44,36,44],pieces:[extra]},{expect:'MODEL_BOUNDS'})
  await call('model',{player,size:recipe.size,pieces:[...recipe.pieces,...Array(7).fill(extra)]},{expect:'PIECE_LIMIT'})
  const air=await call('model',{player,...recipe,pieces:[...recipe.pieces,{...extra,block:'air'}]})
  report.tests.cut=air.plan
  phase('rotation')
  const branch=await call('model',{player,size:[11,11,11],pieces:[{shape:'line',from:[0,0,0],to:[10,10,10],block:'dark_oak_log'}]})
  const cells=(await call('survey',{player,ref:branch.ref,find:'dark_oak_log'})).matches
  assert.equal(cells.length,11)
  const links=cells.slice(1).filter((p,i)=>p.reduce((s,n,j)=>s+Math.abs(n-cells[i][j]),0)===1).length
  report.tests.diagonal={blocks:cells.length,faceLinks:links}
  assert.equal(links,0)
  phase('cache')
  const refs=[]
  for(let i=0;i<9;i++){
    const p={from:[0,0,0],block:['red_wool','blue_wool','yellow_wool','lime_wool'][i%4]}
    const v=await call('model',{player,size:[3,3,3],origin:[i*4,0,0],pieces:[p]})
    refs.push(v.ref)
  }
  await call('view',{player,ref:refs[0],mode:'map'},{expect:'STALE_REGION'})
  await call('survey',{player,ref:refs[1],limit:1})
  report.tests.retained=8
  write(join(out,'findings.json'),report)
  console.log(JSON.stringify(report))
}finally{await m.close()}
