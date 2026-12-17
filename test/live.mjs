import assert from 'node:assert/strict'
import { writeFileSync,mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { root,profiles } from '../src/config.mjs'
import { connect } from './client.mjs'
import { itemCount } from '../src/core.mjs'

const id=process.argv[2]||'263'
const cfg=profiles[id]
assert.ok(cfg && ['261','263'].includes(id))
const {client,call}=await connect('--profile',id)
const A='LabAlice',B='LabBob'
const act=(player,action,requestId,error)=>call('act',{player,action,requestId},error)
const inspect=(player,at)=>call('inspect',{player,at})
const session=(player,op='join')=>call('session',{player,op})
const report={profile:id,server:cfg.server,build:cfg.build,client:cfg.client,protocol:cfg.protocol,
  node:process.version,started:new Date().toISOString(),checks:[]}
function check(name,detail=true){
  report.checks.push({name,detail})
  console.log('PASS',name,JSON.stringify(detail))
}
const key='minecraft:'+cfg.item
try{
  const {tools}=await client.listTools()
  assert.ok(tools.some(t=>t.name==='mc_inspect'))
  check('MCP discovery',tools.map(t=>t.name))
  const lab=await call('lab',{op:'start'})
  assert.equal(lab.phase,'ready')
  check('Paper ready',{readyMs:lab.readyMs,plugins:lab.artifacts})
  const alice=await session(A)
  assert.equal(alice.protocol,cfg.protocol)
  check('Mineflayer login',{version:alice.client,protocol:alice.protocol})
  const paper=await inspect(A)
  assert.equal(paper.version,cfg.server)
  assert.equal(paper.build,cfg.build)
  assert.ok(paper.plugins.LabShop.enabled && paper.plugins.AgentObserver.enabled)
  check('Paper observer',{build:paper.build,version:paper.version,world:paper.world,tick:paper.tick,plugins:paper.plugins})
  const home=await act(A,{op:'home'})
  const origin=home.state.position.map(Math.floor)
  const [x,y,z]=origin
  const plot=[x+2,y,z],table=[x-2,y,z]
  await call('wait',{player:A,expect:{op:'block',at:[x,y-1,z],expected:'grass_block'}})
  check('spawn and chunks',origin)
  const menu1=(await act(A,{op:'shop'})).state.menu
  await act(A,{op:'close',ref:menu1.ref})
  const menu2=(await act(A,{op:'shop'})).state.menu
  await act(A,{op:'buy',ref:menu1.ref},undefined,'STALE_VIEW')
  check('rejected stale click')
  const buy={op:'buy',ref:menu2.ref}
  const purchase=await act(A,buy,'buy-once')
  assert.equal(purchase.receipt.action,'BOUGHT')
  assert.equal(purchase.receipt.balance,80)
  assert.equal(purchase.receipt.count,4)
  assert.ok((await act(A,buy,'buy-once')).cached)
  await act(A,{op:'shop'},'buy-once','REQUEST_CONFLICT')
  const inventory=await inspect(A)
  assert.equal(inventory.inventory[key],4)
  assert.deepEqual(inventory.comparison.inventoryDifferences,[])
  assert.ok(inventory.events.some(e=>e.action==='click' && e.target==='4:LEFT' && e.cancelled))
  check('exactly one purchase and cancelled vanilla click',{balance:80,item:key,count:4})
  const updated=await call('events',{player:A,...purchase.before})
  assert.ok(updated.events.some(e=>e.kind==='receipt' && e.action==='BOUGHT'))
  await call('wait',{player:A,expect:{op:'message',contains:'LAB BOUGHT',...purchase.before}})
  assert.ok((await call('logs',{contains:'LAB BOUGHT'})).lines.some(l=>l.text.includes('balance=80')))
  check('client events and server log agree')
  const reg=await call('registry',{kind:'items',query:cfg.item})
  assert.equal(reg.results[0].name,cfg.item)
  // Spawn and the workbench straddle the x=0 chunk boundary. The floor
  // becoming visible says nothing about the neighboring column.
  const tableState=await inspect(A,table)
  assert.equal(tableState.block,'minecraft:crafting_table')
  await call('wait',{player:A,expect:{op:'block',at:table,expected:'crafting_table'},timeoutMs:8000})
  const found=await call('scan',{player:A,kind:'blocks',match:'crafting_table'})
  assert.deepEqual(found.blocks[0]?.at,table,'Nearest crafting table differs from the observed fixture block')
  check('registry and block search',table)
  const firstMarker=home.state.marker
  const restart=await call('lab',{op:'restart'})
  assert.equal(lab.runId,restart.runId)
  await session(A)
  await call('events',{player:A,...firstMarker},'STALE_CURSOR')
  const balance=(await act(A,{op:'balance'})).receipt
  assert.equal(balance.uuid,paper.uuid)
  assert.equal(balance.balance,80)
  assert.equal(balance.count,4)
  check('identity, coins and items persist across restart',{balance:balance.balance,count:balance.count})
  await act(A,{op:'home'})
  await call('wait',{player:A,expect:{op:'block',at:plot,expected:'air'}})
  const walk=await act(A,{op:'goto',at:[x+3,y,z],radius:0})
  const moved=await inspect(A)
  assert.equal(Math.floor(moved.position[0]),x+3)
  check('pathfinding confirmed by Paper',walk.state.position)
  await act(A,{op:'home'})
  await act(A,{op:'equip',item:cfg.item})
  await act(A,{op:'place',at:plot,item:cfg.item})
  const placed=await inspect(A,plot)
  assert.equal(placed.comparison.blockMatches,true)
  await call('wait',{player:A,expect:{op:'paper_block',at:plot,expected:cfg.item}})
  assert.equal(placed.block,key)
  assert.equal(placed.inventory[key],3)
  assert.ok(placed.events.some(e=>e.action==='place' && !e.cancelled))
  assert.equal((await call('scan',{player:A,kind:'block',at:plot})).block.name,cfg.item)
  await act(A,{op:'dig',at:plot,expected:'stone'},undefined,'BLOCK_CHANGED')
  check('placement and stale block protection',placed.block)
  // Keep the placed block intact until all inventory deltas are asserted.
  // A dropped plank can otherwise be picked up between observation and sale.
  const crafted=await act(A,{op:'craft',item:'stick'})
  assert.equal(crafted.produced,4)
  const sticks=await inspect(A)
  assert.equal(sticks.inventory['minecraft:stick'],4)
  check('crafting confirmed by Paper',sticks.inventory)
  await session(B)
  await act(B,{op:'home'})
  const second=await inspect(B)
  assert.notEqual(second.uuid,paper.uuid)
  assert.equal(second.online,2)
  const near=await call('scan',{player:A,kind:'entities',radius:16})
  assert.ok(near.entities.some(e=>e.player===B))
  check('second player visible')
  const players=[A,B]
  const before=await Promise.all(players.map(async player=>(await act(player,{op:'balance'})).receipt))
  const menus=await Promise.all(players.map(async player=>(await act(player,{op:'shop'})).state.menu))
  const purchases=await Promise.all(players.map((player,i)=>act(player,{op:'buy',offer:'last',ref:menus[i].ref})))
  const outcomes=purchases.map(p=>p.receipt.action)
  assert.deepEqual(outcomes.toSorted(),['BOUGHT','SOLD_OUT'])
  for(const [i,p] of purchases.entries()){
    const won=p.receipt.action==='BOUGHT'
    assert.equal(p.receipt.balance,before[i].balance-(won?20:0))
    if(p.state.menu)await act(players[i],{op:'close',ref:p.state.menu.ref})
    assert.equal((await inspect(players[i])).inventory[key]??0,before[i].count+(won?4:0))
  }
  check('two competing buyers, one sale',outcomes)
  const steps=[
    {player:B,action:{op:'shop'}},
    {player:B,expect:{op:'menu',item:cfg.item,slot:4}},
    {player:B,action:{op:'close',ref:'$menu'}},
    {player:B,expect:{op:'closed'}},
    {player:A,expect:{op:'inventory',item:'stick',count:4}},
    {player:A,expect:{op:'paper_inventory',item:'stick',count:4}}
  ]
  const result=await call('scenario',{steps})
  assert.ok(result.passed && result.steps.length===6)
  const bad=await call('scenario',{steps:[{player:B,expect:{op:'inventory',item:'diamond',count:1},timeoutMs:200}]},'STEP_FAILED')
  assert.equal(bad.detail.index,0)
  assert.equal(bad.detail.reason.detail.actual,0)
  check('multi-player scenario, guarded menu ref and negative assertion')
  await session(B,'leave')
  await act(A,{op:'dig',at:plot,expected:cfg.item})
  const dug=await inspect(A,plot)
  assert.ok(dug.events.some(e=>e.action==='dig' && !e.cancelled))
  assert.equal(dug.block,'minecraft:air')
  check('block break',dug.block)
  await act(A,{op:'command',text:'/unknown'},undefined,'NOT_ALLOWED')
  assert.ok((await call('trace',{player:A})).actions.some(e=>e.action?.op==='dig'))
  check('command policy and action trace')
  await session(A,'leave')
} catch(error){
  console.error(error)
  try {
    console.error((await call('logs',{limit:16})).lines.map(r=>r.text).join('\n'))
    console.error((await call('events',{player:A,session:(await call('status')).players[0].marker.session,after:0,limit:40})).events.slice(-10))
  } catch{}
  process.exitCode=1
} finally{
  try {
    const stopped=await call('lab',{op:'stop'})
    assert.equal(stopped.phase,'stopped')
    check('clean shutdown')
  }finally{await client.close()}
}
if(!process.exitCode){
  report.finished=new Date().toISOString()
  mkdirSync(join(root,'runtime'),{recursive:true})
  writeFileSync(join(root,'runtime','proof-'+id+'.json'),JSON.stringify(report,null,2)+'\n')
}
