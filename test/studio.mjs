import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { connect } from './client.mjs'
import { root,driver,loadConfig } from '../src/config.mjs'
import { readDesign,readSchematic,schematic } from '../src/schematic.mjs'
import { voxels } from '../src/terrain.mjs'
import { sha } from '../src/core.mjs'

const id=process.argv[2]??'263'
const data=driver(loadConfig(id)).data
const fixture=join(root,'examples/lodge.json')
const local=join(root,'runtime','loaded-'+id+'.schem')
writeFileSync(local,schematic(data,readDesign(data,fixture),[0,0,0]))
const {client,call}=await connect('--compact','--profile',id,'--studio','--static-plot','--design',id==='263'?local:fixture)
const player='LabAlice'
const ask=(name,args={},error)=>call(name,{player,...args},error)
const model=(at,steps,options={})=>ask('model',{at,spec:{steps},...options})
const edit=(ref,op='apply',error,requestId)=>ask('construct',{ref,op,requestId},error)
const cmp=ref=>ask('compare',{ref,limit:4})
const checks=[],report={profile:id,checks}
const pass=name=>{checks.push(name);console.log('PASS',name)}
const point=(at,paint)=>({op:'point',at,paint})
const zero=[0,0,0]
const media=async(tool,options,type)=>{
  const reply=await client.callTool({name:'mc_'+tool,arguments:{player,...options}})
  assert.equal(reply.structuredContent?.ok,true,reply.content[0]?.text)
  assert.equal(reply.content[1]?.type,type)
  return [reply.structuredContent,Buffer.from(type==='image'?reply.content[1].data:reply.content[1].resource.blob,'base64')]
}
const path=name=>join(root,'runtime','studio-'+id+name)
try{
  const state=await call('status')
  report.studioSha=(await call('lab',{op:'start'})).artifacts.Studio
  assert.ok(state.studio&&state.staticPlot&&state.models.includes('loaded'))
  assert.ok((await call('describe',{kind:'model',op:'design'})).schema.properties.steps)
  const gradient=await call('palette',{color:'#454048',toColor:'#dfd9c4',steps:6,maxNoise:6,limit:3})
  assert.equal(gradient.gradient.blocks.length,6)
  assert.ok(gradient.results.every(c=>c.source==='measured'&&c.noise<=6))
  pass('discovery and texture-filtered gradient from measured materials')
  await ask('session',{op:'join'})
  await ask('act',{action:{op:'home'}})
  const plot={origin:[2,-62,-12],size:[31,24,27],footprint:[27,20,21],waitMs:7000}
  const land=await ask('survey',plot)
  assert.equal(land.unknown,0)
  assert.equal(land.site.fill,0)
  assert.equal(land.site.at[1],-60)
  assert.deepEqual(land.height.range,[-61,-61])
  assert.equal(land.biomes.plains,31*27)
  assert.equal(land.footing.rows[0],'+'.repeat(31))
  const clipped=await ask('survey',{origin:[0,-65,0],size:[1,6,1]})
  assert.equal(clipped.unknown,1)
  await ask('model',{at:[3,-60,0],source:clipped.ref},'INCOMPLETE_SOURCE')
  await ask('survey',{size:[64,64,64]},'REGION_LIMIT')
  pass('loaded terrain, dimensions, biome, footprint and unknown bounds')
  const at=[17,-60,0]
  const m=await ask('model',{at,example:'lodge'})
  report.lodge={blocks:m.blocks,types:Object.keys(m.materials).length,states:m.diff.states,digest:m.digest}
  assert.ok(m.diff.ready,JSON.stringify(m.diff))
  assert.equal(m.diff.totals.missing,m.blocks)
  assert.ok(m.blocks>1500&&m.diff.states>50)
  assert.equal((await ask('model',{at,example:'loaded'})).digest,m.digest)
  const ref=m.ref
  const side=await ask('section',{ref,axis:'z',level:4})
  assert.ok(Object.values(side.legend).some(name=>name.startsWith('oak_door[')))
  assert.equal(side.rowsDirection,'-y')
  await ask('section',{ref,axis:'y',level:-61},'SLICE_OUT_OF_RANGE')
  const [preview,png]=await media('view',{ref,context:land.ref,width:1000},'image')
  assert.equal(preview.conflicts,0)
  assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a')
  writeFileSync(path('-preview.png'),png)
  const [top,cut]=await media('view',{ref,view:'top',ceiling:-57},'image')
  assert.ok(top.blocks<m.blocks)
  writeFileSync(path('-cut.png'),cut)
  pass('51-material lodge, configured design, vertical section, PNG overlay and floor plan')
  const [details,schem]=await media('schematic',{ref},'resource')
  const decoded=readSchematic(data,schem)
  assert.equal(details.dataVersion,data.version.dataVersion)
  assert.equal([...voxels(data,decoded)].length,m.blocks)
  assert.deepEqual(decoded.origin,[-13,0,-9])
  writeFileSync(path('.schem'),schem)
  report.schematic=sha(schem)
  pass('Sponge v3 schematic round trip with anchor and version')
  const conflict=await model([4,-60,1],[point(zero,'stone'),point([1,0,0],'andesite')])
  const rival=await model([5,-60,1],[point(zero,'granite')])
  await edit(rival.ref)
  await edit(conflict.ref,'apply','STALE_EDIT')
  assert.equal((await cmp(conflict.ref)).totals.missing,1)
  await edit(rival.ref,'undo')
  const chest=await model([0,-60,2],[point(zero,'oak_planks')])
  assert.equal(chest.diff.totals.conflict,1)
  await edit(chest.ref,'apply','UNBUILDABLE_MODEL')
  const unsafe=await model([4,-60,1],[point(zero,'command_block')])
  assert.ok(!unsafe.diff.ready)
  await edit(unsafe.ref,'apply','UNBUILDABLE_MODEL')
  const occupied=await model([0,-60,0],[point(zero,'stone')])
  assert.equal(occupied.diff.totals.occupied,1)
  pass('stale preview, container, restricted material and player collision guards')
  const applied=await edit(ref,'apply',undefined,'lodge-build')
  assert.equal(applied.changed,m.blocks)
  assert.equal(applied.verified,m.blocks)
  assert.ok(applied.synced)
  assert.ok((await edit(ref,'apply',undefined,'lodge-build')).cached)
  assert.equal((await edit(ref)).changed,0)
  const marker=(await ask('inspect')).paperMarker
  await ask('wait',{expect:{op:'paper_tick',generation:marker.generation,atLeast:applied.tick+10}})
  const complete=await cmp(ref)
  assert.equal(complete.differences,0,JSON.stringify(complete.items))
  const difference=await cmp(land.ref)
  assert.equal(difference.totals.changed,m.blocks)
  assert.equal(difference.next,4)
  const built=await ask('survey',{...plot,footprint:undefined})
  const [observed,real]=await media('view',{ref:built.ref,width:1000},'image')
  assert.equal(observed.blocks,preview.blocks)
  writeFileSync(path('-built.png'),real)
  const [camera,street]=await media('view',{ref:built.ref,view:'eye',width:1000,eye:[23,-56,20],focus:[15,-54,2]},'image')
  assert.ok(camera.probes[4].at&&camera.probes[4].depth>5)
  assert.ok(Object.keys(camera.visiblePixels).length>5)
  writeFileSync(path('-street.png'),street)
  pass('eye-level perspective, visible materials and depth-tested center probe')
  const [copy,snap]=await media('schematic',{ref:built.ref},'resource')
  assert.deepEqual(copy.size,plot.size)
  assert.equal([...voxels(data,readSchematic(data,snap))].length,built.nonAir)
  report.lodge={...report.lodge,verified:applied.verified,serverMicros:applied.serverMicros,
    matching:complete.totals.match,observedChanges:difference.totals.changed,renderHash:sha(real)}
  pass('full Paper edit, duplicate protection, stable Mineflayer states and observed changes')
  const undone=await edit(ref,'undo')
  assert.equal(undone.changed,m.blocks)
  assert.equal(undone.synced,true)
  assert.equal((await cmp(land.ref)).differences,0)
  await edit(ref,'undo','NO_UNDO')
  pass('server-verified undo and exact restoration of the surveyed volume')
  const base=await model([4,-60,0],[point(zero,'bricks')])
  await edit(base.ref)
  const supported=await model([4,-58,0],[{op:'line',from:zero,to:[2,0,0],paint:'oak_planks'}],
    {foundation:{block:'stone',depth:2}})
  assert.equal(supported.foundation,5)
  await edit(supported.ref)
  const sample=await ask('survey',{origin:[4,-60,0],size:[3,3,1]})
  const copied=await ask('model',{source:sample.ref,rotate:90,at:[9,-60,0]})
  assert.deepEqual(copied.size,[1,3,3])
  assert.equal(copied.blocks,9)
  const overlay=await ask('model',{source:sample.ref,at:[4,-60,0],spec:{steps:[point([3,0,0],'stone')]}})
  assert.equal(overlay.diff.totals.match,9)
  assert.equal((await edit(overlay.ref)).changed,1)
  assert.equal((await edit(overlay.ref,'undo')).changed,1)
  assert.equal((await cmp(sample.ref)).differences,0)
  pass('uneven foundation, reusable region, clockwise rotation and preservation of pre-existing cells')
  const deposit=await model([2,-60,0],[point(zero,'barrel')])
  await edit(deposit.ref)
  await ask('act',{action:{op:'shop'}})
  const target=await ask('locate',{selector:{item:state.fixture.item,slot:4}})
  await ask('act',{action:{op:'select',selector:{item:state.fixture.item,slot:4},ref:target.ref}})
  await ask('wait',{expect:{op:'closed'}})
  const opened=await ask('act',{action:{op:'open_container',at:[2,-60,0],expected:'barrel'}})
  const stored=await ask('act',{action:{op:'transfer',direction:'deposit',item:state.fixture.item,count:1,ref:opened.state.menu.ref}})
  await ask('act',{action:{op:'close',ref:stored.state.menu.ref}})
  await ask('wait',{expect:{op:'closed'}})
  await ask('wait',{expect:{op:'paper_inventory',item:state.fixture.item,count:3}})
  // The barrel lid may remain open for several ticks after the window closes.
  const afterDeposit=await ask('inspect')
  await ask('wait',{expect:{op:'paper_tick',generation:afterDeposit.paperMarker.generation,atLeast:afterDeposit.tick+10}})
  assert.equal((await cmp(deposit.ref)).totals.match,1,JSON.stringify(await cmp(deposit.ref)))
  await edit(deposit.ref,'undo','MODIFIED_DECORATION')
  assert.equal((await cmp(deposit.ref)).totals.match,1)
  pass('Paper refuses to undo a barrel after an item deposit')
  await ask('session',{op:'leave'})
  await ask('session',{op:'join'})
  await ask('compare',{ref:sample.ref},'STALE_REGION')
  pass('region references expire on reconnect')
  report.metrics=(await call('metrics')).tools
}catch(e){
  console.error(e)
  console.error((await call('logs',{limit:8})).lines.map(l=>l.text))
  process.exitCode=1
}finally{
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
if(!process.exitCode)writeFileSync(path('.json'),JSON.stringify({...report,finished:new Date().toISOString()},null,2)+'\n')
