// Real protocol checks on a fresh isolated flat Vanilla world.
// Only the test fixture has a console. MCP has narrowly defined grants.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join,relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Fixture,digest } from '../src/fixtures.mjs'
import { modern,root } from '../src/config.mjs'
import { connectNative,executable } from './client.mjs'
const version=process.argv[2]??'26.4.1'
const fixture=new Fixture('vanilla',version)
const player='LabAlice',other='LabBob'
const checks=[]
function pass(name){checks.push(name);console.log('PASS',name)}
const send=command=>fixture.send(command)
const config=join(fixture.dir,'native.json')
let api
try{
  await fixture.prepare()
  await fixture.start()
  const cfg={version,host:'127.0.0.1',port:fixture.port,auth:'offline',marker:fixture.marker,players:[player,other],
    allow:['move','build','inventory','chat','interact','craft','combat'],commands:['/list']}
  writeFileSync(config,JSON.stringify(cfg))
  api=await connectNative('--attach',config)
  const {call}=api
  const get=(tool,args={},error)=>call(tool,{player,...args},error)
  const wait=(expect,timeoutMs=5000,error)=>get('wait',{expect,timeoutMs},error)
  const act=(action,expect,error)=>get('act',{action,expect},error)
  const see=(...fields)=>get('observe',{fields})
  const diagram=async args=>{
    const result=await api.client.callTool({name:'mc_view',arguments:{player,...args}})
    const data=result.structuredContent
    assert.ok(data.ok,JSON.stringify(data))
    assert.equal(data.render.clientPixels,false)
    const png=Buffer.from(result.content.find(c=>c.type==='image').data,'base64')
    assert.equal(png.readUInt32BE(16),data.render.width)
    assert.equal(png.readUInt32BE(20),data.render.height)
    writeFileSync(join(fixture.dir,args.mode+'.png'),png)
    return data
  }
  const block=(at,expected)=>({op:'block',at,expected})
  const tick=count=>wait({op:'ticks',count})
  const event=(kind,m)=>wait({op:'event',kind,after:m.cursor,session:m.marker.session})
  const init=await call('scenario',{join:true,steps:cfg.players.map(player=>({player,together:'login',expect:{op:'ticks',count:3}}))})
  assert.equal(init.completed,2)
  send('tp LabAlice 0.5 -60 0.5 0 0')
  send('tp LabBob -4.5 -60 -4.5 0 0')
  await wait({op:'position',at:[0,-60,0],radius:0.1})
  const start=await get('survey',{origin:[-7,-61,-6],size:[16,7,18],waitMs:7000})
  assert.equal(start.unknown,0)
  const points=(await get('survey',{points:[[0,-60,0],[1,-65,0],[5000,-60,0]]})).states
  assert.deepEqual(points,['air',null,null])
  const incomplete=await get('survey',{origin:[5000,-60,0],size:[1,1,1],waitMs:80})
  assert.equal(incomplete.timedOut,true)
  assert.equal((await get('compare',{ref:incomplete.ref})).equal,null)
  await act({op:'command',text:'/op LabBob'},undefined,'NOT_ALLOWED')
  const unchanged=await act({op:'look',at:[0,-59,3]},block([0,-60,0],'air'))
  assert.deepEqual(unchanged.effect,{status:'unconfirmed',alreadyMatched:true})
  await act({op:'command',text:'/list'},{op:'event',kind:'chat',after:0,session:'old'},'STALE_MARKER')
  await get('act',{action:{op:'walk',direction:'left',ms:200},marker:init.markers[other]},'STALE_MARKER')
  pass('parallel login, teleports, unknown coverage, denied command and cross-player marker')
  const before=await see('position')
  send('scoreboard objectives add tb dummy')
  send('scoreboard objectives setdisplay sidebar tb')
  send('scoreboard players set LabAlice tb 7')
  send('bossbar add tickbridge:test "Verification"')
  send('bossbar set tickbridge:test players LabAlice')
  send('bossbar set tickbridge:test value 33')
  send('title LabAlice title "Tickbridge"')
  send('execute at LabAlice run playsound minecraft:block.note_block.pling master LabAlice ~ ~ ~ 1 1')
  send('execute at LabAlice run particle minecraft:flame ~ ~1 ~ 0 0 0 0 3 force LabAlice')
  await event('particles',before)
  await tick(2)
  const {hud}=await see('hud')
  assert.deepEqual(hud.scores,[['tb',player,7]])
  assert.ok(Object.values(hud.bosses).some(([t,n])=>t.includes('Verification')&&Math.abs(n-0.33)<0.001),JSON.stringify(hud))
  const effects=await get('events',{after:before.cursor,kinds:['sound','particles','title']})
  assert.ok(effects.events.some(e=>e.kind==='title'&&e.data.includes('Tickbridge')))
  assert.ok(effects.events.some(e=>e.kind==='sound'&&e.data.name==='block.note_block.pling'),JSON.stringify(effects.events))
  assert.ok(effects.events.some(e=>e.kind==='particles'&&e.data.name==='flame'&&e.data.count===3),JSON.stringify(effects.events))
  send('scoreboard players reset LabAlice tb')
  send('bossbar remove tickbridge:test')
  await event('resetScore',before)
  await tick(2)
  const empty=(await see('hud')).hud
  assert.deepEqual(empty.scores,[])
  assert.deepEqual(empty.bosses,{})
  pass('scoreboard, boss bar, title, named sound and particle with removal and filters')
  const chat=await see('position')
  await call('act',{player:other,action:{op:'chat',text:'multiplayer-echo'}})
  await wait({op:'message',contains:'multiplayer-echo',after:chat.cursor,session:chat.marker.session})
  await act({op:'command',text:'/list'},{op:'response',contains:'LabBob'})
  pass('multiplayer message and command response')
  // Ordinary dirt can become grass while the bot is digging.
  send('give LabAlice coarse_dirt 4')
  await wait({op:'inventory',item:'coarse_dirt',count:4})
  await act({op:'hotbar',slot:0,item:'coarse_dirt'})
  const target=[2,-60,0]
  await act({op:'place',item:'stone',at:target},undefined,'HELD_MISMATCH')
  await act({op:'place',item:'coarse_dirt',at:target},block(target,'coarse_dirt'))
  const placed=await get('compare',{ref:start.ref})
  assert.ok(placed.changes.some(([at,a,b])=>at.join()==target.join()&&a==='air'&&b==='coarse_dirt'))
  await act({op:'dig',at:target,expected:'stone',ms:500},undefined,'BLOCK_MISMATCH')
  await act({op:'dig',at:target,expected:'coarse_dirt',ms:1100},block(target,'air'))
  pass('guarded survival placement and dig, observed block changes and diff')
  send('setblock 1 -60 2 crafting_table')
  await wait(block([1,-60,2],'crafting_table'))
  const click=await act({op:'activate',at:[1,-60,2],expected:'crafting_table',aim:'auto'})
  assert.equal(click.contact.method,'aimed')
  assert((await get('observe',{aimAt:[1,-60,2]})).aim.current)
  await tick(4)
  const table=await see('menu')
  assert.equal(table.menu.kind,'crafting')
  assert.ok(table.ref)
  await act({op:'close',ref:table.ref})
  await act({op:'close',ref:table.ref},undefined,'STALE_WINDOW')
  pass('crafting screen and revision invalidation')
  const wire=modern[version]
  const component=text=>wire<=769?"'"+JSON.stringify({text})+"'":JSON.stringify({text})
  const custom=wire>=769?'{floats:[2.5f],flags:[true],strings:["ok"],colors:[1122867]}':'42'
  const props='custom_name='+component('Choose')+',lore=['+component('Ready')+'],custom_model_data='+custom+
    (wire>=768?',item_model="tickbridge:item/blue"':'')
  send('setblock -1 -60 0 chest')
  send('item replace block -1 -60 0 container.4 with paper['+props+']')
  send('item replace block -1 -60 0 container.6 with paper')
  await wait(block([-1,-60,0],'chest'))
  await act({op:'activate',at:[-1,-60,0],expected:'chest'},{op:'menu',item:'paper',display:'Choose',
    ...(wire>=768?{model:'tickbridge:item/blue'}:{}),lore:'Ready'})
  await wait({op:'menu',item:'paper'},200,'AMBIGUOUS_MENU_ITEM')
  await wait({op:'menu',item:'paper',display:'Choose',slot:6},100,'TIMEOUT')
  await wait({op:'inventory',item:'paper',count:0,closed:true},120,'TIMEOUT')
  const peek=await get('observe',{fields:['menu'],slots:[4,5]})
  const [detail,blank]=peek.menu.items
  assert.equal(peek.menu.items.length,2)
  assert.deepEqual(detail.lore,['Ready'])
  assert.deepEqual(detail.components.custom_model_data,wire>=769?{floats:[2.5],flags:[true],strings:['ok'],colors:[1122867]}:42)
  assert.equal(blank.name,'empty')
  const grid=await diagram({mode:'slots',pick:[0.5,0.07]})
  assert.equal(grid.ref,peek.ref)
  assert.equal(grid.render.probe.slot,4)
  assert.equal(grid.render.probe.display,'Choose')
  assert.equal(grid.render.breakBefore,27)
  await get('view',{mode:'slots',ref:grid.ref},'SLOTS_USE_CURRENT_WINDOW')
  // A grant while the chest is open updates two different slot numbers.
  // A's window-0 slot 41 is hotbar. Direct index 41 is unrelated equipment.
  send('item replace entity LabAlice hotbar.5 with gold_ingot 3')
  await wait({op:'inventory',item:'gold_ingot',count:3})
  const refreshed=await get('observe',{fields:['inventory','menu'],slots:[41,59]})
  assert.equal(refreshed.inventory[0].name,'gold_ingot')
  assert.equal(refreshed.menu.items[1].name,'gold_ingot')
  assert.equal(refreshed.inventory[0].count,refreshed.menu.items[1].count)
  await act({op:'close',ref:peek.ref},undefined,'STALE_WINDOW')
  // A named stack needs both cursor transitions, even though its
  // component patch is never synthesized on the client.
  const carried=(item,count)=>({op:'cursor',item,count})
  const picked=await act({op:'click',ref:refreshed.ref,slot:4,expected:'paper'},carried('paper',1))
  assert.equal((await see('menu')).cursorItem.display,'Choose')
  await act({op:'click',ref:picked.condition.ref,slot:4,expected:'empty'},carried('empty',0))
  assert.equal((await see('menu')).cursorItem,null)
  const choose=await call('scenario',{steps:[
    {player,expect:{op:'menu',item:'paper',display:'Choose',lore:'Ready'}},
    {player,action:{op:'click',ref:'$menu',expected:'paper',button:'shift_left'},expect:{op:'inventory',item:'paper',count:1}}
  ]})
  assert.equal(choose.completed,2)
  const chest=await see('menu')
  assert.deepEqual(chest.menu.items.filter(i=>i.slot<27).map(i=>i.slot),[6])
  pass('named chest item, lore, model data, ambiguity refusal and guarded menu slot selection')

  // A local close with a carried item can move the stack into storage
  // without returning a cursor packet. A player slot update is not a GUI ack.
  const second=await act({op:'click',ref:chest.ref,slot:6,expected:'paper'},carried('paper',1))
  await act({op:'close',ref:second.condition.ref})
  await wait({op:'inventory',item:'paper',count:2})
  const returned=await see('menu','sync')
  if(!returned.sync.closed){
    assert.equal(returned.evidence.cursor,'unknown')
    assert.equal(returned.ref,undefined)
    assert.equal(returned.cursorItem,undefined)
  }
  await wait(carried('paper',1),120,'TIMEOUT')
  const reopen=async n=>{
    send('setblock -1 -60 0 chest')
    send('item replace block -1 -60 0 container.2 with diamond '+n)
    await wait(block([-1,-60,0],'chest'))
    return (await act({op:'activate',at:[-1,-60,0],expected:'chest'},
      {op:'menu',slot:2,item:'diamond',count:n})).condition.ref
  }
  const removeChest=async()=>{
    send('setblock -1 -60 0 air')
    await wait(block([-1,-60,0],'air'))
    await wait({op:'inventory',item:'paper',count:2,closed:true})
  }
  // Closing the window on the server must release its cursor.
  await act({op:'click',ref:await reopen(2),slot:2,expected:'diamond'},carried('diamond',2))
  await removeChest()
  await wait({op:'inventory',item:'diamond',count:2})
  const playerMenu=await wait(carried('empty',0))
  // Opening a different window must not erase the player menu's own cursor.
  await act({op:'click',ref:playerMenu.ref,slot:41,expected:'gold_ingot'},carried('gold_ingot',3))
  await reopen(1)
  await wait(carried('empty',0))
  await removeChest()
  const restored=await wait(carried('gold_ingot',3))
  await act({op:'click',ref:restored.ref,slot:41,expected:'empty'},carried('empty',0))
  await wait({op:'inventory',item:'gold_ingot',count:3})
  pass('separate player and chest cursors across local and server closes')
  const shield=wire<=769?'{levels:{"minecraft:protection":2}}':'{"minecraft:protection":2}'
  send('item replace entity LabAlice armor.chest with iron_chestplate[enchantments='+shield+']')
  send('item replace entity LabAlice weapon.offhand with shield')
  await wait({op:'slot',slot:45,item:'shield',count:1})
  const gear=await get('observe',{fields:['inventory','metrics'],slots:[6,41,45]})
  assert.equal(gear.inventory[0].name,'iron_chestplate')
  assert.deepEqual(gear.inventory[0].activeEnchantments,{'minecraft:protection':2})
  assert.equal(gear.inventory[1].name,'gold_ingot')
  assert.equal(gear.inventory[2].name,'shield')
  assert.equal(gear.metrics.inventoryErrors,0)
  await wait({op:'inventory',item:'iron_chestplate',count:0})
  pass('mirrored hotbar during chest use, named enchantment, armour and offhand outside storage')

  send('kill @e[type=item]')
  send('clear LabAlice')
  send('give LabAlice oak_log 1')
  send('recipe give LabAlice minecraft:oak_planks')
  await wait({op:'inventory',item:'oak_log',count:1})
  await tick(3)
  const recipes=await get('registry',{kind:'recipe',query:'oak_planks'})
  assert.ok(recipes.entries.some(r=>r.item==='oak_planks'&&r.count===4),JSON.stringify(recipes))
  const recipe=await call('scenario',{steps:[
    {player,action:{op:'recipe',item:'oak_planks',ref:recipes.ref},expect:{op:'slot',slot:0,item:'oak_planks',count:4}},
    {player,action:{op:'click',ref:'$menu',slot:0,expected:'oak_planks',button:'shift_left'},
      expect:{op:'inventory',item:'oak_planks',count:4}}
  ]})
  assert.equal(recipe.completed,2)
  await wait({op:'inventory',item:'oak_log',count:0})
  pass('unlocked server recipe, guarded prefill and verified output in storage')
  send('clear LabAlice')
  send('give LabAlice dirt 3')
  send('summon villager 2.5 -60 0.5 {NoAI:1b,PersistenceRequired:1b,VillagerData:{profession:"minecraft:farmer",level:2,type:"minecraft:plains"},Offers:{Recipes:[{buy:{id:"minecraft:dirt",count:1},sell:{id:"minecraft:emerald",count:1},maxUses:5}]}}')
  const merchant=await wait({op:'entity',name:'villager',radius:3})
  assert.ok(merchant.uuid)
  const actors=await diagram({mode:'entities',origin:[-5,-62,-5],size:[11,7,11],pick:[7.5/11,0.5]})
  assert.equal(actors.render.probe.entityId,merchant.observed)
  assert.equal(actors.render.probe.uuid,merchant.uuid)
  assert.equal(actors.render.probe.expected,'villager')
  await get('view',{mode:'entities',ref:actors.ref},'LIVE_MAP_REQUIRED')
  pass('schematic menu and entity map picks match the live window and entity UUID')
  await act({op:'interact',entityId:merchant.observed,expected:'villager',uuid:'00000000-0000-0000-0000-000000000000'},undefined,'ENTITY_MISMATCH_OR_OUT_OF_REACH')
  const buy=await call('scenario',{steps:[
    {player,action:{op:'interact',expected:'villager'},expect:{op:'offer',index:0,base:'dirt',result:'emerald'}},
    {player,action:{op:'trade',ref:'$menu',index:0},expect:{op:'slot',slot:2,item:'emerald'}},
    {player,action:{op:'click',ref:'$menu',slot:2,expected:'emerald'},expect:{op:'cursor',item:'emerald',count:1}},
    {player,action:{op:'click',ref:'$menu',slot:3,expected:'empty'},expect:{op:'inventory',item:'emerald',count:1}}
  ]})
  assert.equal(buy.completed,4)
  await wait(carried('empty',0))
  const merchantMenu=await see('menu')
  assert.equal(merchantMenu.cursorItem,null)
  assert.equal(merchantMenu.menu.items.find(i=>i.slot===0).count,2)
  await act({op:'close',ref:merchantMenu.ref})
  await wait({op:'inventory',item:'dirt',count:2})
  pass('one verified merchant trade with cursor settlement and change returned')
  send('summon pig -1.5 -60 0.5 {NoAI:1b,Tags:["tb"]}')
  const mob=await wait({op:'entity',name:'pig',radius:3})
  send('summon pig 0.5 -60 1.5 {NoAI:1b}')
  await wait({op:'entity',name:'pig',radius:1.2})
  await act({op:'attack',expected:'pig'},undefined,'AMBIGUOUS_ENTITY')
  const search={entity:'pig',radius:3,limit:1}
  const near=await get('observe',search)
  assert.equal(near.next,1)
  assert.equal(near.entities.length,1)
  assert.notEqual(near.entities[0].uuid,mob.uuid)
  const far=await get('observe',{...search,offset:near.next})
  assert.equal(far.entities[0].uuid,mob.uuid)
  const attack=await act({op:'attack',entityId:mob.observed,expected:'pig',uuid:mob.uuid})
  await wait({op:'event',kind:'damage',after:attack.after,session:attack.marker.session})
  const damage=await get('events',{kinds:['damage'],after:attack.after})
  assert.ok(damage.events.some(e=>e.data.entityId===mob.observed),JSON.stringify(damage))
  await tick(3)
  send('data get entity @e[type=pig,tag=tb,limit=1] Health')
  await tick(4)
  const proof=fixture.lines.findLast(line=>line.includes('entity data:'))
  assert.ok(proof&&Number(proof.match(/entity data: (\d+(?:\.\d+)?)f/)?.[1])<10,proof)
  pass('entity attack with independent server health check')
  const dest=[3,-60,4]
  send('setblock 2 -60 4 short_grass')
  send('setblock 3 -60 4 poppy')
  await wait(block([2,-60,4],'short_grass'))
  await wait(block(dest,'poppy'))
  const guide=await get('model',{origin:dest,size:[1,1,1],pieces:[{from:[0,0,0],block:'poppy'}],
    marks:{flower:[0,0,0],scope:[[0,0,0],[0,0,0]]}})
  const destination={ref:guide.ref,mark:'flower'}
  await get('path',{at:{...destination,mark:'scope'}},'MARK_TYPE')
  await act({op:'goto',at:{...destination,mark:'missing'}},undefined,'UNKNOWN_MARK')
  const planned=await get('path',{at:destination,radius:0,waitMs:500})
  assert(planned.ticks>=planned.path.length)
  assert.deepEqual(planned.path.at(-1),dest)
  assert.ok(planned.path.length>1&&planned.expanded>0)
  assert.ok(!planned.path.some(at=>at.join()==='1,-60,2'))
  const moved=await act({op:'goto',at:destination,radius:0},{op:'position',at:dest,radius:0.1})
  assert.equal(moved.effect.status,'unconfirmed')
  // A transport reply is a drain hint only. Check the actual position
  // on a fresh connection, including the final few hundredths of a jump.
  async function persisted(expected){
    const closed=await get('session',{op:'leave'})
    assert.equal(closed.drain,'stats')
    await sleep(350)
    const {position}=await get('session',{op:'join'})
    assert.ok(position.every((n,i)=>Math.abs(n-expected[i])<1e-6),JSON.stringify({expected,position}))
    return position
  }
  await persisted([3.5,-60,4.5])
  await get('survey',{ref:start.ref},'STALE_REGION')
  await wait(block(dest,'poppy'))
  assert.deepEqual((await get('path',{at:[2,-60,4],radius:0})).path,[[2,-60,4]])
  pass('A* detour, walkable grass and flower, server-persisted displacement across login')
  send('setblock 4 -60 4 stone')
  await wait(block([4,-60,4],'stone'))
  send('setblock 3 -57 4 stone')
  await wait(block([3,-57,4],'stone'))
  await act({op:'jump'},undefined,'BLOCKED_OR_UNKNOWN')
  send('setblock 3 -57 4 air')
  await wait(block([3,-57,4],'air'))
  const ledge=[4,-59,4]
  assert.deepEqual((await get('path',{at:ledge,radius:0})).path,[ledge])
  await act({op:'goto',at:ledge,radius:0},{op:'position',at:ledge,radius:0.1})
  await persisted([4.5,-59,4.5])
  await wait(block([4,-60,4],'stone'))
  await act({op:'goto',at:dest,radius:0},{op:'position',at:dest,radius:0.1})
  const jump=get('act',{action:{op:'jump'},requestId:'jump'},'CANCELLED')
  await sleep(175)
  await get('cancel',{target:'jump'})
  await jump
  await tick(14)
  const landed=await see('position')
  assert.ok(!landed.moving && landed.position[1]===-60,JSON.stringify(landed))
  const state=await see('world')
  send('gamemode creative LabAlice')
  await event('mode',state)
  assert.equal((await see('world')).mode,1)
  await act({op:'dig',at:[4,-60,4],expected:'stone'},block([4,-60,4],'air'))
  send('gamemode survival LabAlice')
  pass('one-block climb, persisted landing, descent, low ceiling, jump cancellation and mode transition')
  for(const [x,type] of [[4,'bottom'],[5,'top'],[6,'bottom']]){
    send('setblock '+x+' -60 4 oak_slab[type='+type+',waterlogged=false]')
    await wait(block([x,-60,4],'oak_slab'))
  }
  send('setblock 7 -60 4 white_carpet')
  await wait(block([7,-60,4],'white_carpet'))
  send('setblock 4 -58 4 stone')
  await wait(block([4,-58,4],'stone'))
  const blockedPath=await get('path',{at:[4,-60,4],radius:0},'NO_KNOWN_PATH')
  assert.equal(blockedPath.reason,'headroom')
  assert.equal(blockedPath.groundToCeiling[3],'stone')
  send('setblock 4 -58 4 air')
  await wait(block([4,-58,4],'air'))
  const across=async(x,y)=>{
    const at=[x,Math.floor(y),4]
    const expected=[x,y,4]
    const {path}=await get('path',{at,radius:0})
    assert.deepEqual(path,[expected])
    await act({op:'goto',at:path[0],radius:0},{op:'position',at:expected,radius:.1})
    assert.equal((await see('position')).position[1],y)
  }
  await across(4,-59.5)
  await across(5,-59)
  await across(6,-59.5)
  await across(7,-59.9375)
  await persisted([7.5,-59.9375,4.5])
  await wait(block([4,-60,4],'oak_slab'))
  await act({op:'goto',at:dest,radius:0},{op:'position',at:dest,radius:.1})
  pass('dry half and top slabs, clearance above steps and server-persisted carpet elevation')
  // Change a previously clear line while the client is actually following it.
  const endCell=[-3,-60,8],obstacle=[-1,-60,7]
  const straight=await get('path',{at:endCell,radius:0})
  assert.deepEqual(straight.path,[endCell])
  assert.equal(straight.expanded,0)
  const travel={op:'goto',at:endCell,radius:0}
  const [stopped]=await Promise.all([
    act(travel,undefined,'BLOCKED_OR_UNKNOWN'),
    (async()=>{
      await wait({op:'position',at:[2,-60,5],radius:.8})
      send('setblock -1 -60 7 stone')
      await wait(block(obstacle,'stone'))
    })()
  ])
  assert.equal(stopped.effect.status,'unconfirmed')
  const halted=(await see('position')).position
  const saved=await persisted(halted)
  // Approaching from +X and -Z. Either leading face can stop first.
  assert(saved[0]-.299999>=0||saved[2]+.299999<=7,JSON.stringify(saved))
  assert(Math.hypot(saved[0]+.5,saved[2]-7.5)<1.5,'stopped before reaching the obstacle')
  await wait(block(obstacle,'stone'))
  send('setblock -1 -60 7 air')
  await wait(block(obstacle,'air'))
  await act(travel,{op:'position',at:endCell,radius:.1})
  await persisted([-2.5,-60,8.5])
  pass('direct segment, stop at new obstacle and persisted arrival after clearance')
  const op={requestId:'long',steps:[{player,expect:{op:'ticks',count:150},timeoutMs:10000}]}
  const pending=call('scenario',op,'CANCELLED')
  await sleep(100)
  await get('cancel',{target:'long'})
  assert.deepEqual((await pending).completed,[])
  await wait({op:'ticks',count:1})
  const cursor=await see('position')
  send('fill -5 -56 -5 10 -54 10 stone')
  await wait(block([10,-54,10],'stone'))
  await tick(2)
  assert.ok((await get('events',{after:cursor.cursor})).gap)
  await wait({op:'event',after:cursor.cursor,session:cursor.marker.session,kind:'block'},300,'EVENT_GAP')
  send(wire>=768?'give LabAlice stick[minecraft:item_model="tickbridge:item/signal_0"]':'give LabAlice stick[minecraft:custom_model_data=123]')
  await wait({op:'inventory',item:'stick',count:1})
  const tool=(await see('inventory')).inventory.find(i=>i.name==='stick')
  if(wire>=768)assert.equal(tool.model,'tickbridge:item/signal_0')
  else assert.equal((await get('observe',{fields:['inventory'],slots:[tool.slot]})).inventory[0].components.custom_model_data,123)
  send('give LabAlice written_book[written_book_content={title:"Lab Notes",author:"Tickbridge",pages:['+component('Page One')+']}]')
  send('give LabAlice potion[potion_contents={potion:"minecraft:healing"}]')
  await wait({op:'inventory',item:'potion',count:1})
  const inventory=(await see('inventory')).inventory
  const [book,potion]=['written_book','potion'].map(item=>inventory.find(i=>i.name===item).slot)
  const info=(await get('observe',{fields:['inventory'],slots:[book,potion]})).inventory
  assert.deepEqual(info[0].components.book,{author:'Tickbridge',title:'Lab Notes',pages:['Page One'],pageCount:1})
  assert.ok(Number.isInteger(info[1].components.potion_contents.id))
  pass((wire>=768?'custom item model':'integer model data')+', written book and potion contents on request')
  const stacks={
    shulker_box:'container=[{slot:2,item:{id:"minecraft:diamond",count:3}}]',
    crossbow:'charged_projectiles=[{id:"minecraft:arrow",count:1}]',
    firework_rocket:'fireworks={flight_duration:2,explosions:[{shape:"star",colors:[I;16711680]}]}',
    diamond_chestplate:'trim={material:"minecraft:gold",pattern:"minecraft:spire"}',
    ...(wire>=768?{bundle:'bundle_contents=[{id:"minecraft:apple",count:3}]'}:{}),
    white_banner:'banner_patterns=[{pattern:"minecraft:stripe_top",color:"red"}]'
  }
  for(const [item,props] of Object.entries(stacks))send('give LabAlice '+item+'['+props+']')
  await wait({op:'inventory',item:'white_banner',count:1})
  const basic=(await see('inventory')).inventory
  const slots=Object.keys(stacks).map(item=>basic.find(s=>s.name===item)?.slot)
  assert.ok(slots.every(Number.isInteger),JSON.stringify(basic))
  assert.ok(basic.every(s=>!s.components))
  const components=Object.fromEntries((await get('observe',{fields:['inventory'],slots})).inventory.map(s=>[s.name,s.components]))
  assert.deepEqual(components.shulker_box.container,{occupied:1,items:[[2,'diamond',3]],truncated:false})
  assert.deepEqual(components.crossbow.charged_projectiles.items,[[0,'arrow',1]])
  assert.deepEqual(components.firework_rocket.fireworks,{flight:2,explosions:1})
  assert.ok(Number.isInteger(components.diamond_chestplate.trim.material))
  assert.equal(components.white_banner.banner_patterns[0][1],14)
  if(wire>=768)assert.deepEqual(components.bundle.bundle_contents.items,[[0,'apple',3]])
  pass('shulker contents, projectiles, fireworks, trim, banner'+(wire>=768?' and bundle':'')+' in a single detail query')
  const final=await see('metrics')
  assert.ok(final.metrics.chunks.received>0)
  assert.equal(final.metrics.inventoryErrors,0)
  pass('cancellation, resync after bounded event loss and packet telemetry')
  const prev=await see('position')
  send('scoreboard players set LabAlice tb 42')
  await event('score',prev)
  const retained=async()=>{
    const book=await get('registry',{kind:'recipe',query:'oak_planks'})
    assert.ok(book.synced&&book.entries.some(e=>e.item==='oak_planks'&&e.count===4),JSON.stringify(book))
    assert.deepEqual((await see('hud')).hud.scores,[['tb',player,42]])
  }
  await retained()
  send('kill LabAlice')
  await wait({op:'health',min:0,max:0})
  const spawn=await call('scenario',{steps:[
    {player,action:{op:'respawn'},expect:{op:'health',min:1}},
    {player,expect:{op:'dimension',name:'overworld'}}
  ]})
  assert.notEqual(spawn.markers[player].session,prev.marker.session)
  await retained()
  await get('act',{action:{op:'look',at:dest},marker:prev.marker},'STALE_MARKER')
  pass('death, confirmed spawn packet, renewed health and stale session guard')
  const next={op:'next_world',name:'the_nether'}
  await wait(next,80,'TIMEOUT')
  const site=await get('survey',{size:[3,3,3]})
  const crossing=call('scenario',{steps:[
    {player,marker:spawn.markers[player],expect:next,timeoutMs:10000},
    {player,expect:{op:'dimension',name:'minecraft:the_nether'}}
  ]})
  // Use the fixture console only after the wait owns this player's lane.
  for(let i=0;i<60;i++){
    if((await call('status')).players.find(p=>p.name===player).busy)break
    await sleep(20)
  }
  send('execute in minecraft:the_nether run tp LabAlice 0.5 130 0.5')
  const changed=await crossing
  assert.equal(changed.completed,2)
  assert.notEqual(changed.markers[player].session,spawn.markers[player].session)
  await get('compare',{ref:site.ref},'STALE_REGION')
  await get('events',{session:spawn.markers[player].session,after:0},'STALE_MARKER')
  await get('act',{action:{op:'look',at:dest},marker:spawn.markers[player]},'STALE_MARKER')
  const switched=await see('world')
  assert.equal(switched.dimension,'minecraft:the_nether')
  // A teleport can precede the first generated column by several seconds.
  // Wait for that column before starting a separate assertion about the HUD.
  await wait({op:'loaded',at:[0,120,0]},10000)
  await retained()
  pass('dimension change, new world marker and invalidated Overworld survey')
  send('recipe take LabAlice minecraft:oak_planks')
  send('scoreboard players reset LabAlice tb')
  await wait({op:'event',kind:'resetScore',after:switched.cursor,session:switched.marker.session},10000)
  const removed=await get('registry',{kind:'recipe',query:'oak_planks'})
  assert.ok(removed.synced&&!removed.entries.some(e=>e.item==='oak_planks'),JSON.stringify(removed))
  assert.deepEqual((await see('hud')).hud.scores,[])
  pass('recipe and scoreboard persist across respawn and dimension change until explicit removal')
  if(version==='26.4.1'){
    // An operator may have selected --target when the matching plugin is
    // absent. A full queue must not turn one timeout into 16 serial timeouts.
    await call('session',{player:other,op:'leave'})
    const target=join(fixture.dir,'missing-observer.json')
    writeFileSync(target,JSON.stringify({...cfg,observer:true,allow:[],commands:[],players:[other]}))
    const peer=await connectNative('--target',target)
    try{
      await peer.call('session',{player:other,op:'join'})
      const responses=await Promise.all(Array.from({length:16},()=>peer.client.callTool(
        {name:'mc_snapshot',arguments:{player:other,include:['pose']}},undefined,{timeout:8500})))
      assert(responses.every(r=>r.isError))
      assert.deepEqual([...new Set(responses.map(r=>r.structuredContent.error))].sort(),
        ['OBSERVER_BUSY','OBSERVER_UNAVAILABLE'])
      assert.equal((await peer.call('status')).players[0].connected,true)
      await peer.call('session',{player:other,op:'leave'})
      pass('missing Observer bounds 16 queued reads, reports no evidence and keeps the connection')
    }finally{await peer.client.close()}
  }
  const warnings=fixture.lines.filter(line=>/Lab(Alice|Bob) moved (too quickly|wrongly)/i.test(line))
  assert.deepEqual(warnings,[])
  pass('no server movement warnings on join, teleport, route, respawn or world change')
  const reportPath=join(fixture.dir,'gameplay.json')
  writeFileSync(reportPath,JSON.stringify({version,binary:digest(executable),checks,metrics:final.metrics,finished:new Date().toISOString()},null,2)+'\n')
  console.log(relative(root,reportPath))
}catch(error){
  if(api){
    console.error(JSON.stringify(await api.call('status')))
    console.error(JSON.stringify(await api.call('events',{player,kinds:['inventoryUnknown','recipesUnknown'],limit:8})))
    console.error(JSON.stringify(await api.call('events',{player,limit:8})).slice(0,2000))
  }
  console.error(fixture.lines.slice(-12).join('\n'))
  throw error
}finally{
  try{await api?.client.close()}finally{await fixture.stop()}
}
