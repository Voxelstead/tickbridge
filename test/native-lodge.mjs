// Real Paper integration. Run only on a prepared, consented test profile.
// Studio writes the design in one tick. Read it back from both clients and
// check the server independently before and after the signed undo.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { driver, loadConfig, root } from '../src/config.mjs'
import { sha } from '../src/core.mjs'
import { digest, scratch } from '../src/fixtures.mjs'
import { readDesign, readSchematic, schematic } from '../src/schematic.mjs'
import { fingerprint } from '../src/verification.mjs'
import { stage } from '../tools/native-prepare.mjs'
import { connectNative, executable } from './client.mjs'

const [profile='263',option,...extra]=process.argv.slice(2)
assert(!extra.length&&(!option||option==='--repeat'),'Usage: node test/native-lodge.mjs [261|263|264] [--repeat]')
const cfg=loadConfig(profile,undefined,undefined,{native:true})
const [player,witness]=cfg.players
const {data}=driver(cfg)
const design=join(root,'examples/lodge.json')
// Convert omitted design cells to air for the empty-site comparison.
const input=schematic(data,readDesign(data,design),[0,0,0])
const base=readSchematic(data,input),size=base.size
const cells=base.ids.length,blocks=base.ids.filter(Boolean).length
assert.deepEqual([size,cells,blocks],[[27,20,21],11340,1596])
const dir=scratch('lodge-'+profile),file=join(dir,'report.json')
const exports=cfg.players.map(name=>join(dir,name+'.schem'))
const path=stage(['--profile',profile,'--studio','--static-plot','--design',design,
  ...exports.flatMap((f,i)=>['--export',cfg.players[i]+'='+f])])
const report={profile,version:cfg.server,build:cfg.build,dataVersion:data.version.dataVersion,
  binary:digest(executable),source:fingerprint(),design:digest(design),studio:digest(join(cfg.home,'bin/Studio.jar')),
  size,cells,blocks,states:new Set(base.ids).size,views:[],exports:[],status:'checking'}
const save=()=>writeFileSync(file,JSON.stringify(report,null,2)+'\n')
console.log(relative(root,file))
save()
const {client,call}=await connectNative('--lab',path)

async function view(player,ref){
  const r=await client.callTool({name:'mc_view',arguments:{player,ref,width:512,mode:'iso',pick:[.5,.5]}})
  assert.equal(r.structuredContent.render.clientPixels,false)
  assert.match(r.structuredContent.render.probe.hit.state,/oxidized_cut_copper_stairs/)
  const png=Buffer.from(r.content.find(i=>i.type==='image').data,'base64')
  report.views.push(sha(png))
  assert.equal(report.views.at(-1),report.views[0])
}

// Sample known non-air materials within the Observer's reach. Schematic
// indices advance X first, then Z, then Y.
function nearby(origin){
  const points=[]
  for(let i=0;i<cells&&points.length<32;i++){
    if(!base.ids[i])continue
    const xyz=[i%size[0],Math.floor(i/(size[0]*size[2])),Math.floor(i/size[0])%size[2]]
    if(Math.hypot(xyz[0]+3,xyz[1],xyz[2]-10)<=7)
      points.push({at:xyz.map((n,j)=>origin[j]+n),material:'minecraft:'+data.blocksByStateId[base.ids[i]].name})
  }
  assert.equal(points.length,32)
  return points
}
async function inspect(points,empty){
  const evidence=await call('snapshot',{player,include:['blocks'],blocks:points.map(p=>p.at)})
  assert.equal(evidence.blocks.length,points.length)
  for(const [i,b] of evidence.blocks.entries()){
    assert.equal(b.matches,true)
    assert.equal(b.server,empty?'minecraft:air':points[i].material)
  }
}
async function difference(player,ref,count){
  // The other client can receive its multi-block change a tick later.
  let d
  for(let i=0;i<40;i++){
    d=await call('compare',{player,ref,limit:1})
    if(d.changed===count&&!d.unknown)break
    await sleep(50)
  }
  assert.equal(d.compared,cells)
  assert.equal(d.changed,count)
  assert.equal(d.equal,count===0)
  return d.against
}
async function edit(ref,op,index){
  const req={player,ref,op,requestId:op+'-'+index}
  const start=performance.now()
  const e=await call('construct',req)
  const wallMs=+(performance.now()-start).toFixed(3)
  assert.equal(e.effect.status,'serverObserved')
  assert.equal(e.changed,blocks)
  assert.equal(e.verified,blocks)
  assert.equal(e.synced,true)
  assert.equal(e.undoable,op==='apply')
  if(!index)assert.equal((await call('construct',req)).replayed,true)
  return {serverUs:e.serverMicros,wallMs}
}

try{
  await call('lab',{op:'start'})
  await call('scenario',{join:true,steps:cfg.players.map(player=>({player,together:'ready',
    expect:{op:'paper_plugin',plugin:'LabShop'}}))})
  await call('scenario',{steps:cfg.players.map(player=>({player,together:'home',
    action:{op:'command',text:'/labhome'},expect:{op:'response',contains:'LAB HOME'}}))})
  const [x,y,z]=(await call('snapshot',{player,include:['pose']})).pose.server.map(Math.floor)
  const origin=[x+3,y,z-10]
  const before=await Promise.all(cfg.players.map(player=>call('survey',{player,size,origin,waitMs:9500})))
  for(const survey of before){
    assert.equal(survey.unknown,0)
    assert.deepEqual(survey.palette,[['air',cells]])
  }
  const plan=await call('schematic',{player,ref:before[0].ref,name:'design',op:'load'})
  assert.equal(plan.source,'simulation')
  assert.equal(plan.plan.targeted,blocks)
  assert.equal(plan.plan.outsideStudioPalette,0)
  assert.equal(plan.plan.diff.missing,blocks)
  await view(player,plan.ref)
  report.apply=await edit(plan.ref,'apply',0)
  const points=nearby(origin)
  await inspect(points,false)
  report.samples=points.length
  for(const [i,name] of [player,witness].entries()){
    const ref=await difference(name,before[i].ref,blocks)
    if(i===0){
      const built=await call('compare',{player,ref:plan.ref,against:ref})
      assert.equal(built.compared,cells)
      assert.equal(built.equal,true)
    }
    await view(name,ref)
    await call('schematic',{op:'save',name,ref,player:name,offset:base.origin})
    const copy=readSchematic(data,readFileSync(exports[i]))
    assert.deepEqual(copy.size,size)
    assert.deepEqual(copy.origin,base.origin)
    assert.equal(copy.ids.length,cells)
    assert.equal(copy.ids.findIndex((v,j)=>v!==base.ids[j]),-1,'first different block state')
    report.exports.push(digest(exports[i]))
  }
  report.undo=await edit(plan.ref,'undo',0)
  for(const [i,name] of cfg.players.entries())await difference(name,before[i].ref,0)
  await inspect(points,true)
  if(option==='--repeat'){
    report.repeats=[]
    for(let i=1;i<=50;i++){
      const apply=await edit(plan.ref,'apply',i)
      const undo=await edit(plan.ref,'undo',i)
      report.repeats.push({apply,undo})
    }
    for(const [i,name] of cfg.players.entries())await difference(name,before[i].ref,0)
    await inspect(points,true)
  }
}finally{
  try{await call('lab',{op:'stop'})}finally{await client.close();save()}
}
report.status='pass'
save()
console.log('PASS',profile,blocks,'placed and removed, two',cells,'cell exports and three matching previews')
