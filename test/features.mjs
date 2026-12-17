import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { profiles,root } from '../src/config.mjs'
import { connect } from './client.mjs'

const id=process.argv[2]||'263'
const {client,call}=await connect('--profile',id)
const A='LabAlice',B='LabBob',item=profiles[id].item
const selector={item,title:'Lab Shop',count:4}
const act=(action,error)=>call('act',{player:A,action},error)
const check=async(expect,timeoutMs=3000)=>call('wait',{player:A,expect,timeoutMs})
const checks=[]
function pass(s){checks.push(s);console.log('PASS',s)}
try{
  await call('lab',{op:'start'})
  for(const player of [A,B])await call('session',{player,op:'join'})
  const start=await call('scenario',{steps:[
    {player:A,together:'move',action:{op:'home'}},
    {player:B,together:'move',action:{op:'home'}},
    {player:A,together:'ready',expect:{op:'block',at:[0,-60,2],expected:'chest'}},
    {player:B,together:'ready',expect:{op:'block',at:[-2,-60,0],expected:'crafting_table'}}
  ]})
  assert.equal(start.steps.length,4)
  assert.ok(start.steps.every(s=>Number.isFinite(s.elapsedMs)))
  pass('parallel player actions and ordered barriers')
  // Bob's loaded chunk cannot establish coverage for Alice's snapshot.
  await check({op:'block',at:[-2,-60,0],expected:'crafting_table'},8000)
  const blocks=[[0,-60,2],[-2,-60,0],[0,-61,0],[0,-60,2],[9,-60,0]]
  const view=await call('snapshot',{player:A,blocks,include:['plugins','pose','performance']})
  assert.deepEqual(view.blocks.map(i=>i.matches),[true,true,true,true,null])
  assert.equal(view.blocks[0].server,'minecraft:chest')
  assert.ok(view.plugins.LabShop.enabled)
  assert.equal(view.inventory,undefined)
  await check({op:'paper_plugin',plugin:'LabShop'})
  await check({op:'paper_tick',generation:view.paperMarker.generation,atLeast:view.tick+3})
  pass('one-tick snapshot, duplicate coordinates, range and plugin status')
  const diagnostics=await call('diagnose')
  assert.ok(diagnostics.plugins.every(plugin=>plugin.hash.length===64))
  const observe=await call('observe',{player:A})
  const watch=call('events',{player:A,...observe.marker,kinds:['open'],waitMs:1800})
  const serverWatch=call('logs',{cursor:diagnostics.marker,contains:'/labshop',waitMs:1800})
  await act({op:'shop'})
  assert.equal((await watch).events[0].kind,'open')
  assert.equal((await serverWatch).lines.length,1)
  pass('filtered client and Paper log waits with a pre-action marker')
  const all=await call('locate',{player:A,selector,strict:false})
  assert.deepEqual(all.matches.map(i=>i.slot),[4,6])
  await call('locate',{player:A,selector},'AMBIGUOUS_ITEM')
  await act({op:'select',selector,ref:all.ref},'AMBIGUOUS_ITEM')
  const first=await call('locate',{player:A,selector:{...selector,nth:0}})
  const selected=await act({op:'select',selector:{...selector,nth:0},ref:first.ref})
  assert.equal(selected.clicked,4)
  await check({op:'closed'})
  await check({op:'paper_event',since:view.paperMarker,action:'click',target:'4:LEFT',cancelled:true})
  await check({op:'paper_inventory',item,count:4})
  await act({op:'select',selector:{...selector,nth:0},ref:first.ref},'STALE_VIEW')
  assert.ok((await call('screens',{player:A})).screens.some(s=>s.title==='Lab Shop'&&s.closed))
  pass('strict menu locator, single click, Paper event and closed screen history')
  const plan=await call('scenario',{steps:[
    {player:A,checkpoint:true},
    {player:A,action:{op:'command',text:'/labbalance'}},
    {player:A,expect:{op:'response',contains:'LAB STATE balance=80 count=4'}},
    {player:A,expect:{op:'since_checkpoint',action:'command',target:'/labbalance'}},
    {player:A,expect:{op:'elapsed_ticks',count:3}},
    {player:B,action:{op:'shop'}},
    {player:B,expect:{op:'locator',selector:{...selector,slot:6}}},
    {player:B,action:{op:'close',ref:'$menu'}}
  ]})
  assert.ok(plan.steps[4].actual>=plan.steps[0].tick+3)
  pass('relative responses, checkpoints, event and tick assertions')
  const open=()=>act({op:'open_container',at:blocks[0],expected:'chest'})
  const chest=await open()
  const deposit=await act({op:'transfer',direction:'deposit',item,count:2,ref:chest.state.menu.ref})
  assert.equal(deposit.containerCount,2)
  await act({op:'close',ref:deposit.state.menu.ref})
  await check({op:'paper_inventory',item,count:2})
  const reopened=await open()
  assert.ok(reopened.state.menu.slots.some(i=>i.slot<27&&i.name===item&&i.count===2))
  const take=await act({op:'transfer',direction:'withdraw',item,count:2,ref:reopened.state.menu.ref})
  await act({op:'close',ref:take.state.menu.ref})
  await check({op:'paper_inventory',item,count:4})
  pass('chest deposit, reopen and withdrawal confirmed by Paper')
  await check({op:'health',min:10})
  await check({op:'entity',name:'player',radius:8})
  await check({op:'dimension',name:'overworld'})
  await act({op:'hotbar',slot:1})
  await act({op:'equip',item})
  await check({op:'held',item})
  const map=await call('map',{player:A,at:[0,-60,0],radius:3})
  assert.equal(map.legend[map.rows[3][1]],'crafting_table')
  assert.equal(map.legend[map.rows[5][3]],'chest')
  const path=await call('path',{player:A,at:[3,-60,0],radius:0})
  assert.ok(path.reachable&&path.length>=3&&!path.moved)
  const recipes=await call('recipes',{player:A,item:'stick'})
  assert.ok(recipes.options.some(o=>o.ready && o.ingredients[0].name===item && o.produces===4))
  pass('map orientation, route preview, recipe ranking and player checks')
  await call('session',{op:'leave',player:B})
  const cells=[{at:[2,-59,0],item},{at:[2,-60,0],item}]
  const blocked=[{at:[-2,-60,0],item},...cells]
  const invalid=await act({op:'build',blocks:blocked},'INVALID_BLUEPRINT')
  assert.ok(invalid.detail.errors.some(e=>e.reason==='OCCUPIED'))
  await check({op:'paper_block',at:cells[1].at,expected:'air'})
  const planBuild=await call('blueprint',{player:A,blocks:cells})
  assert.ok(planBuild.ready)
  assert.deepEqual(planBuild.actions[0].at,cells[1].at)
  const built=await act({op:'build',blocks:cells})
  assert.equal(built.verified,true)
  assert.equal(built.completed.length,2)
  const updates=await call('events',{player:A,...built.before,kinds:['block']})
  assert.ok(updates.events.some(e=>e.to===item))
  const repeat=await act({op:'build',blocks:cells})
  assert.equal(repeat.completed.length,0)
  await check({op:'paper_inventory',item,count:2})
  pass('blueprint preflight, support order, Paper verification and safe repetition')
} catch(error){
  console.error(error)
  try {
    console.error((await call('logs',{limit:8})).lines.map(l=>l.text).join('\n'))
    console.error(JSON.stringify(await call('observe',{player:A})).slice(0,1200))
  }catch{}
  process.exitCode=1
} finally{
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
if(!process.exitCode)writeFileSync(join(root,'runtime','features-'+id+'.json'),
  JSON.stringify({profile:id,checks,finished:new Date().toISOString()},null,2)+'\n')
