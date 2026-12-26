// Real isolated Paper run, including lifecycle, pinned third-party deployment
// and actual plugin side effects. Run after operator EULA consent + preparation.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs,root } from '../src/config.mjs'
import { stage } from '../tools/native-prepare.mjs'
import { connectNative,executable } from './client.mjs'
import { digest,scratch } from '../src/fixtures.mjs'
import { diagnostics } from './native-proof.mjs'

const id=process.argv[2]??'263'
const args=['--profile',id]
const cfg=parseArgs(args,{native:true}), item=cfg.item, player=cfg.players[0]
const arrivals=process.argv.includes('--arrivals')
if(arrivals)assert(['263','264'].includes(id),'arrival stress test needs profile 263 or 264')
const project=arrivals||process.argv.includes('--project')
const studio=process.argv.includes('--studio')
const rosterNames=[...cfg.players,'LabCara','LabDino','LabEmber','LabFinn','LabGrace','LabHugo']
if(studio)args.push('--studio','--static-plot')
if(project){
  const file=join(cfg.home,'bin','LabShop.jar')
  args.push('--project',diagnostics(cfg,{players:rosterNames,shop:false,
    plugins:[{name:'LabShop',file,sha256:digest(file)}],
    commands:['/labshop','/labbalance','/labdiagnose','/laboverlap','/labtray']}))
}
const path=stage(args)
const {client,call}=await connectNative('--lab',path)
const steps=cfg.players.map(player=>({player,together:'ready',expect:{op:'paper_plugin',plugin:'LabShop'}}))
const checks=[],waves=[]
async function checkSpawns(names,cursor){
  const summary=await call('observe',{player:names,fields:['metrics']})
  const waits=names.map(name=>{
    const spawn=summary.players[name].metrics.spawn
    assert.equal(spawn.ack,'chunks',name)
    return spawn.waitMs
  })
  const warnings=await call('logs',{after:cursor,contains:'moved too quickly'})
  assert.equal(warnings.lines.length,0)
  return waits
}
function pass(s){checks.push(s);console.log('PASS',s)}
try{
  assert.equal((await call('status')).lab.phase,'stopped')
  assert.equal((await client.listTools()).tools.some(t=>t.name==='mc_purchase'),!project)
  await call('session',{player,op:'join'},'LAB_NOT_READY')
  const unexpected=join(dirname(path),'plugins','unlisted.JAR')
  const properties=join(dirname(path),'server.properties')
  const original=readFileSync(properties)
  writeFileSync(unexpected,'invalid fixture',{flag:'wx'})
  try { await call('lab',{op:'start'},'UNEXPECTED_PLUGIN') }
  finally { unlinkSync(unexpected) }
  try {
    writeFileSync(properties,'# modified after staging\n')
    await call('lab',{op:'start'},'HASH_MISMATCH')
  } finally { writeFileSync(properties,original) }
  assert.equal((await call('status')).lab.phase,'stopped')
  assert.equal(existsSync(join(cfg.home,'owner.lock')),false)
  pass('rejected extra plugin and changed configuration before JVM spawn, released ownership')
  const {lab}=await call('lab',{op:'start'})
  assert.equal(lab.phase,'ready')
  assert.equal(lab.boot,1)
  assert.ok(lab.plugins.includes(project?'project-0':'LabShop'))
  assert.equal((await call('lab',{op:'start'})).lab.boot,1)
  const other=await connectNative('--lab',path)
  try {
    await other.call('lab',{op:'start'},'PROFILE_BUSY')
    assert.equal((await other.call('status')).lab.phase,'stopped')
  }finally{await other.client.close()}
  assert.ok((await call('logs',{after:0,limit:2})).more)
  const found=await call('logs',{contains:'observer_ready'})
  assert.ok(found.lines.length>0&&found.lines.every(l=>l.text.includes('OBSERVER_READY')))
  const diag=await call('logs',{diagnose:true})
  assert.equal(diag.boot,lab.boot)
  assert.equal(diag.pinnedJars.Observer,digest(join(cfg.home,'bin','Observer.jar')))
  assert.equal(diag.incidents.length,0,JSON.stringify(diag.incidents))
  pass('owned Paper run, readiness, coexisting profile lock and paginated logs')
  const bad=await call('scenario',{join:true,steps:[...steps,{player,action:{op:'command',text:'/not-granted'}}]},'NOT_ALLOWED')
  assert.equal(bad.step,2)
  for(const [sample,error] of [[{sample:['menu','menu']},'INVALID_FIELDS'],
    [{sample:{slots:[5,5]}},'INVALID_SLOTS'],[{sample:{items:['stone'],slots:[8]}},'INVALID_SLOTS'],
    [{sample:{blocks:[[30000001,0,9]]}},'INVALID_BLOCKS'],
    [{sample:{include:['motion']}},'INVALID_FIELDS'],[{sample:{include:['light']}},'INVALID_FIELDS'],
    [{sample:{}},'INVALID_FIELDS'],
    [{sample:['inventory'],expect:{op:'ticks',count:1}},'INVALID_SAMPLE'],
    [{sample:['pose'],route:{from:[0,0,0],moves:'n',source:'paper'}},'INVALID_ROUTE']]){
    await call('scenario',{join:true,steps:[...steps,{player,...sample}]},error)
  }
  await call('scenario',{join:true,steps:Array.from({length:9},()=>({player,sample:['vitals']}))},'SAMPLE_LIMIT')
  for(const [players,error] of [[[player,player],'REPEATED_PLAYER_IN_GROUP'],
    [[player,'LabUnknown'],'PLAYER_NOT_CONFIGURED'],[[player],'INVALID_PLAYERS']]){
    await call('scenario',{join:true,steps:[{player:players,sample:['vitals']}]},error)
  }
  await call('scenario',{join:true,steps:[{player:cfg.players,action:{op:'command',text:'/not-granted'}}]},'NOT_ALLOWED')
  await call('scenario',{join:true,steps:[{player:cfg.players,marker:{},sample:['pose']}]},'INVALID_PLAYERS')
  const capture=(x=0,size=[1,1,1],p=player)=>({player:p,capture:{origin:[x,0,0],size}})
  const large=capture(0,[256,128,128])
  for(const [steps,error] of [
    [[capture(0,[385,1,1])],'SCENE_BOUNDS'],
    [[capture(0),capture(384)],'SCENE_BOUNDS'],
    [[{...capture(),action:{op:'look',at:[1,64,1]}}],'INVALID_CAPTURE'],
    [[{...capture(),route:{from:[0,0,0],moves:'n',source:'paper'}}],'INVALID_ROUTE'],
    [[{...large,player:cfg.players}],'SCENE_WORK_LIMIT'],
    [[large,large,large],'SCENE_WORK_LIMIT']
  ])await call('scenario',{join:true,steps},error)
  assert.ok((await call('status')).players.every(p=>!p.connected))
  await call('scenario',{join:true,markersFrom:'missing',steps},'MARKERS_WITH_JOIN')
  await call('scenario',{markersFrom:null,steps},'INVALID_REQUEST_ID')
  assert.ok((await call('status')).players.every(p=>!p.connected))
  const team=await call('scenario',{requestId:'roster',join:true,steps})
  assert.equal(team.completed,2)
  assert.deepEqual(team.steps,['paper','paper'])
  const guarded={requestId:'guarded',markersFrom:'roster',steps:[{player:cfg.players,sample:['vitals']}]}
  const tied=await call('scenario',guarded)
  assert.equal(tied.markers,undefined)
  assert.equal(tied.markersFrom,guarded.markersFrom)
  assert(tied.steps.every(row=>row.sample.tick>0&&row.sample.marker===undefined))
  assert((await call('scenario',guarded)).replayed)
  await call('scenario',{markersFrom:'missing',steps},'MARKERS_UNAVAILABLE')
  await call('scenario',{markersFrom:'guarded',steps},'MARKERS_UNAVAILABLE')
  await call('scenario',{requestId:'solo',steps:steps.slice(0,1)})
  await call('scenario',{markersFrom:'solo',steps},'MARKER_REQUIRED')
  const mismatch=await call('scenario',{markersFrom:'roster',steps:[steps[0],{...steps[1],marker:team.markers[player]}]},'STALE_MARKER')
  assert.equal(mismatch.step,1)
  pass('one roster guard, no dangling references, uncovered and conflicting players refused')
  pass('preflight before join and independent proof for both players')
  if(project){
    for(let i=0;i<2;i++){
      const sent=await call('act',{player,action:{op:'command',text:'/labdiagnose'}})
      assert.equal(sent.effect.status,'unconfirmed')
    }
    let rows
    for(let i=0;i<50;i++){
      rows=(await call('logs',{diagnose:true,after:diag.cursor,contains:'Invalid widget size'})).incidents
      if(rows[0]?.count===2)break
      await sleep(100)
    }
    assert.equal(rows.length,1,JSON.stringify(rows))
    assert.equal(rows[0].count,2)
    assert.match(rows[0].cause,/IllegalArgumentException: Invalid widget size/)
    assert.match(rows[0].frame,/Probe\.onCommand\(Probe\.java:\d+\)/)
    const raw=await call('logs',{after:diag.cursor,limit:64})
    assert(raw.lines.some(v=>v.text==='[sensitive log line withheld]'))
    assert(!JSON.stringify(raw).includes('synthetic-redaction-canary'))
    pass('real Paper command exceptions grouped with root cause, source frame and synthetic token redaction')
  }
  const region=await call('survey',{player,size:[3,3,3],waitMs:7000})
  assert.equal(region.unknown,0)
  if(studio){
    const [x,y,z]=(await call('snapshot',{player,include:['pose']})).pose.server.map(Math.floor)
    // Both spawns are random. Prove a blocked edit fails, then build
    // on the side away from the second player, still in Observer range.
    const unsafe=await call('model',{player,live:true,waitMs:3500,origin:[x,y+1,z],size:[1,1,1],
      pieces:[{from:[0,0,0],block:'stone'}]})
    await call('construct',{player,ref:unsafe.ref,op:'apply'},'PLAYER_IN_CELL')
    const other=await call('snapshot',{player:cfg.players[1],include:['pose']})
    const origin=[x+(other.pose.server[0]>x+0.5?-6:3),y+1,z]
    const survey=await call('survey',{player,origin,size:[4,3,4],waitMs:7000})
    assert.equal(survey.unknown,0)
    const plan=await call('model',{player,ref:survey.ref,pieces:[
      {from:[0,0,0],to:[3,2,3],shape:'shell',block:'stone'},
      {from:[0,1,1],to:[3,1,1],shape:'line',block:'oak_log[axis=x]'}
    ]})
    assert.equal(plan.source,'simulation')
    assert.equal(plan.plan.diff.missing,46)
    assert.equal(plan.plan.outsideStudioPalette,0)
    const preview=await call('view',{player,ref:plan.ref,mode:'iso'})
    assert.equal(preview.render.clientPixels,false)
    const attempt={player,ref:plan.ref,op:'apply',requestId:'place'}
    const result=await call('construct',attempt)
    assert.equal(result.verified,46)
    assert.equal(result.changed,46)
    assert.equal(result.synced,true)
    assert.equal((await call('construct',attempt)).replayed,true)
    await call('construct',{player,ref:plan.ref,op:'apply'},'STALE_EDIT')
    const built=await call('compare',{player,ref:plan.ref})
    assert.equal(built.equal,true)
    assert.deepEqual(built.sources,['simulation','client'])
    const evidence=await call('snapshot',{player,include:['blocks'],blocks:[origin,[origin[0],y+2,z+1]]})
    assert.equal(evidence.blocks[0].server,'minecraft:stone')
    assert.equal(evidence.blocks[1].server,'minecraft:oak_log')
    const support=await call('scenario',{steps:[
      {player,together:'panel',sample:{include:['states','light','inventory'],blocks:[[origin[0],y+2,z+1]],slots:[6,45]}},
      {player:cfg.players[1],together:'panel',sample:{items:['stone']}}
    ]})
    const [mine,peer]=support.steps.map(v=>v.sample)
    assert.equal(mine.blocks[0].matches,true)
    assert.match(mine.blocks[0].server,/oak_log\[axis=x\]/)
    assert.equal(mine.blockLight[0],0)
    assert(mine.inventory.slots.every(row=>row.matches))
    assert.deepEqual(peer.inventory.server,{'minecraft:stone':0})
    assert(peer.inventory.matches&&peer.player===cfg.players[1]&&!peer.pose)
    assert.equal(mine.evidence.blockScope,'state')
    assert.equal((await call('construct',{player,ref:plan.ref,op:'undo'})).changed,46)
    assert.equal((await call('compare',{player,ref:survey.ref})).equal,true)
    pass('signed Studio apply, stale preview and replay checks, independent verification and undo')
  }
  await call('act',{player,action:{op:'command',text:'/labshop'},expect:{op:'menu',item,slot:4}})
  await call('wait',{player,expect:{op:'menu',item}},'AMBIGUOUS_MENU_ITEM')
  await call('wait',{player,expect:{op:'menu',item,slot:4,title:'Wrong shop'},timeoutMs:100},'TIMEOUT')
  const {ref}=await call('observe',{player,fields:['menu']})
  assert.ok(ref)
  const purchaseProof={op:'paper_all',checks:[
    {op:'paper_event',action:'click',target:'4:LEFT',cancelled:true},
    {op:'paper_inventory',item,count:4,sync:true,closed:true},
    {op:'paper_slot',slot:36,item,count:4,enchantments:{}},
    {op:'paper_slot',slot:45,item:'empty'}
  ]}
  const checkout={player,requestId:'checkout',action:{op:'click',ref,slot:4,expected:item},
    expect:purchaseProof}
  const checked=await call('act',checkout)
  assert.equal(checked.effect.status,'serverObserved')
  const [click,amount]=checked.condition.observed
  assert.equal(click.target,'4:LEFT')
  assert.equal(click.cancelled,true)
  assert.ok(click.tick<=checked.condition.tick)
  assert.equal(amount,4)
  assert.deepEqual(checked.condition.observed.slice(2),[{name:'minecraft:'+item,count:4},{name:'empty',count:0}])
  assert.deepEqual(checked.condition.slots,{36:{matches:true},45:{matches:true}})
  await call('wait',{player,expect:{op:'paper_slot',slot:36,item,enchantments:{'minecraft:protection':1}},timeoutMs:200},'TIMEOUT')
  await call('wait',{player,expect:{op:'paper_slot',slot:4,item}},'INVALID_EXPECTATION')
  assert.deepEqual(checked.condition.storage[item],{client:4,server:4,matches:true})
  await call('wait',{player,expect:purchaseProof,timeoutMs:250},'TIMEOUT')
  pass('one Observer snapshot checks a fresh cancelled menu click and the resulting inventory')
  assert.equal((await call('act',checkout)).replayed,true)
  await call('act',{...checkout,requestId:'new-checkout'},'STALE_WINDOW')
  await call('act',{...checkout,action:{...checkout.action,slot:1}},'REQUEST_ID_CONFLICT')
  await call('wait',{player,expect:{op:'inventory',item,count:4}})
  await call('act',{player,action:{op:'command',text:'/labbalance'},expect:{op:'response',contains:'LAB STATE balance=80 count=4'}})
  const snapshot=await call('snapshot',{player,include:['inventory','events','performance']})
  assert.equal(snapshot.inventory.server['minecraft:'+item],4)
  assert.ok(snapshot.inventory.matches)
  const balance={op:'command',text:'/labbalance'}
  const clock={op:'ticks',source:'paper',count:3}
  const paced=await call('act',{player,action:balance,expect:clock})
  assert.equal(paced.effect.status,'unconfirmed')
  assert.equal(paced.condition.source,'paperClock')
  assert.equal(paced.condition.tick-paced.condition.fromTick,paced.condition.observed)
  assert.ok(paced.condition.observed>=3)
  await call('wait',{player,expect:{...clock,count:180},timeoutMs:100},'TIMEOUT')
  pass('Paper tick boundaries, timeout and no clock-based effect confirmation')
  const same=await call('act',{player,action:balance,expect:{op:'paper_inventory',item,count:4}})
  assert.deepEqual(same.effect,{status:'unconfirmed',alreadyMatched:true})
  const since=same.condition.paperMarker
  const command={op:'paper_event',since,action:'command',target:'/labbalance',cancelled:false}
  await call('act',{player,action:balance,expect:{...command,since:{...since,after:since.after+500}}},'STALE_MARKER')
  const record=await call('act',{player,action:balance,expect:command})
  assert.equal(record.effect.status,'serverObserved')
  assert.ok(record.condition.observed.seq>since.after)
  const previous=await call('act',{player,action:balance,expect:command})
  assert.deepEqual(previous.effect,{status:'unconfirmed',alreadyMatched:true})
  pass('pre-existing Paper conditions, old events and future cursors cannot prove an action')
  pass('plugin GUI, stale click rejection, exact retry, independent balance and inventory')
  const secondPlayer=cfg.players[1]
  await call('scenario',{steps:[{player:secondPlayer,action:{op:'click',ref:'$menu',slot:4,expected:item}}]},'MENU_EXPECTATION_REQUIRED')
  const checkoutFlow={requestId:'gui',steps:[
    {player:secondPlayer,action:{op:'command',text:'/labshop'},expect:{op:'menu',item,title:'Lab Shop',slot:4,count:4}},
    {player:secondPlayer,sample:['menu']},
    {player:secondPlayer,action:{op:'click',ref:'$menu',expected:item},expect:purchaseProof},
    {player:secondPlayer,sample:['inventory','vitals']},
    {player:secondPlayer,action:{op:'command',text:'/labbalance'},expect:{op:'response',contains:'LAB STATE balance=80 count=4'}}
  ]}
  const purchased=await call('scenario',checkoutFlow)
  assert.equal(purchased.completed,5)
  assert(purchased.steps[1].sample.menu.client)
  assert.equal(purchased.steps[2],'serverObserved')
  const sampled=purchased.steps[3].sample
  assert.equal(sampled.player,secondPlayer)
  assert.equal(sampled.source,'paper')
  assert(sampled.tick>0&&sampled.vitals.serverHealth>0)
  assert(sampled.inventory.matches)
  assert.equal(sampled.inventory.server['minecraft:'+item],4)
  assert(!sampled.marker&&purchased.markers[secondPlayer].session)
  const replay=await call('scenario',checkoutFlow)
  assert.equal(replay.replayed,true)
  assert.deepEqual(replay.steps,purchased.steps)
  pass('one-call menu purchase with revision guard and server check')
  {
    // The failed predicate belongs to Alice. Bob's action in the same group
    // may already have reached the server. No future group should be named.
    const action={op:'command',text:'/labbalance'}
    const cursor=(await call('snapshot',{player:secondPlayer,include:['events']})).paperMarker
    const uncertain={requestId:'paired-timeout',steps:[
      {player,action},
      {player,together:'live',expect:{op:'ticks',source:'paper',count:160},timeoutMs:800},
      {player:secondPlayer,together:'live',action,expect:{op:'paper_inventory',item,count:99},timeoutMs:4500},
      {player:secondPlayer,action}
    ]}
    const fault=await call('scenario',uncertain,'TIMEOUT')
    assert.deepEqual(fault.completed,[0])
    assert.deepEqual(fault.unconfirmed,[0])
    assert.deepEqual(fault.reconcile,[{player:secondPlayer,step:2}])
    const repeat=await call('scenario',uncertain,'TIMEOUT')
    assert(repeat.replayed)
    assert.deepEqual(repeat.reconcile,fault.reconcile)
    const evidence=await call('snapshot',{player:secondPlayer,include:['events']})
    const fired=evidence.events.filter(e=>e.seq>cursor.after&&e.action==='command'&&e.target===action.text)
    assert.equal(fired.length,1)
    pass('failed group separates completed, uncertain and possibly in-flight action indices')
  }
  const roster=cfg.players
  const items=[item,'diamond_sword']
  const all=await call('snapshot',{player:roster,include:['inventory'],items})
  assert.equal(all.atomic,false)
  const local=await call('observe',{player:roster,items})
  for(const name of roster){
    const row=all.players[name]
    assert.equal(row.inventory.matches,true)
    assert.equal(row.evidence.inventoryScope,'selectedStorage')
    assert.deepEqual(row.inventory.server,{['minecraft:'+item]:4,'minecraft:diamond_sword':0})
    assert.deepEqual(row.inventory.server,local.players[name].inventory)
    assert.equal(row.marker.session,local.players[name].marker.session)
    assert(Number.isInteger(row.tick))
  }
  const factored=await call('snapshot',{player:roster,include:['inventory','plugins'],items,common:true})
  const compactRoster=await call('observe',{player:roster,fields:['inventory','sync'],items,common:true})
  assert.equal(factored.atomic,false)
  assert.deepEqual(factored.common.inventory,all.players[player].inventory)
  assert.deepEqual(compactRoster.common.inventory,local.players[player].inventory)
  assert(factored.common.plugins)
  for(const name of roster){
    const row=factored.players[name], client={...compactRoster.common,...compactRoster.players[name]}
    assert.equal(row.inventory,undefined)
    assert.equal(row.paperMarker.session,client.marker.session)
    assert.equal(row.marker.session,local.players[name].marker.session)
    assert.equal(client.sync.inventorySync,true)
    assert.equal(client.sync.pendingClick,false)
    assert.equal(client.sync.inventoryErrors,0)
    assert.equal(client.evidence.inventorySync,client.sync.inventorySync)
    assert(Number.isInteger(row.tick)&&Number.isInteger(client.cursor))
  }
  await call('observe',{player:roster,items,common:1},'INVALID_ARGUMENTS')
  await call('snapshot',{player,items,common:true},'INVALID_ARGUMENTS')
  pass('shared roster values retain reader-specific cursors, ticks and evidence')
  const gear=await call('snapshot',{player:roster,include:['inventory'],slots:[36,5,8,9,37,44,45]})
  for(const name of roster){
    const slots=gear.players[name].inventory.slots
    assert.deepEqual(slots[0],{slot:36,matches:true,server:{name:'minecraft:'+item,count:4}})
    assert(slots.slice(1).every(s=>s.matches&&s.server.name==='empty'&&s.server.count===0))
  }
  for(const slots of [[],[4],[46],[5,5]])await call('snapshot',{player,slots},'INVALID_SLOTS')
  await call('snapshot',{player,slots:[36],items},'INVALID_SLOTS')
  await call('snapshot',{player:[player,player],items},'INVALID_PLAYERS')
  await call('observe',{player:[player,'Unknown'],items},'PLAYER_NOT_CONFIGURED')
  await call('observe',{player,slots:[36],items},'INVALID_ITEMS')
  await call('snapshot',{player,items:['unknown_item']},'INVALID_ITEMS')
  await call('wait',{player,expect:{op:'inventory',item,count:3,atLeast:true,closed:true}})
  await call('act',{player,action:{op:'hotbar',slot:1,item}},'HOTBAR_MISMATCH')
  await call('act',{player,action:{op:'hotbar',slot:1},expect:{op:'paper_held',item:'air',slot:1}})
  const selected=await call('act',{player,action:{op:'hotbar',item},expect:{op:'paper_held',item}})
  assert.equal(selected.effect.status,'serverObserved')
  assert.deepEqual(selected.condition.observed,{slot:0,item:'minecraft:'+item})
  assert.equal((await call('snapshot',{player,include:['inventory']})).held.predicted,false)
  const again=await call('act',{player,action:{op:'command',text:'/labshop'},expect:{op:'menu',item,slot:4}})
  const close=await call('act',{player,action:{op:'close',ref:again.condition.ref},
    expect:{op:'paper_inventory',item,count:4,closed:true,sync:true}})
  assert.equal(close.effect.status,'serverObserved')
  await call('wait',{player,expect:{op:'inventory',item,count:4,closed:true}})
  assert.equal((await call('observe',{player,fields:['menu']})).evidence.menu,undefined)
  pass('named clients, matched storage, client close and selected stack both confirmed on Paper')
  const transfer=(from,to)=>call('scenario',{steps:[
    {player,expect:{op:'slot',slot:from,item,count:4}},
    {player,action:{op:'click',slot:from,ref:'$menu',expected:item},expect:{op:'cursor',item,count:4}},
    {player,action:{op:'click',slot:to,ref:'$menu',expected:'empty'},expect:{op:'cursor',item:'empty'}},
    {player,expect:{op:'paper_all',checks:[
      {op:'paper_slot',slot:from,item:'empty'},
      {op:'paper_slot',slot:to,item,count:4},
      {op:'paper_inventory',item,count:to===45?0:4,sync:true,closed:true}
    ]}}
  ]})
  assert.equal((await transfer(36,45)).completed,4)
  const open=await call('act',{player,action:{op:'command',text:'/labshop'},expect:{op:'menu',item,slot:4}})
  const offhand=await call('snapshot',{player,include:['menu','inventory'],slots:[36,45]})
  assert(offhand.inventory.slots.every(row=>row.matches))
  const freshMenu=await call('observe',{player,fields:['menu','sync']})
  assert.equal(open.condition.ref,freshMenu.ref)
  await call('act',{player,action:{op:'close',ref:freshMenu.ref},expect:{op:'paper_inventory',item,count:0,sync:true,closed:true}})
  assert.equal((await transfer(45,36)).completed,4)
  pass('occupied offhand preserves the active menu, checked outside storage in both directions')
  if(id==='263'&&!project){
    // Exceed the burst with equivalent read-only commands in a single
    // workflow. Require a distinct server event for every step.
    const expect={op:'paper_event',action:'command',target:'/labbalance',cancelled:false}
    const steps=Array.from({length:18},()=>({player,action:balance,expect}))
    const series=await call('scenario',{steps,details:true})
    assert.equal(series.completed,steps.length)
    const ids=series.steps.map(s=>s.condition.observed.seq)
    assert(ids.every((v,i)=>Number.isInteger(v)&&(i===0||v>ids[i-1])))
    const last=series.steps.at(-1).condition.paperMarker
    const waiting=await call('observe',{player,fields:['metrics']})
    assert(waiting.metrics.messageWaitTicks>0)
    const target='paced-command'
    const parked=call('act',{player,action:balance,requestId:target},'CANCELLED')
    for(let i=0;i<50;i++){
      if((await call('status')).players.find(p=>p.name===player).busy)break
      await sleep(5)
    }
    await call('cancel',{player,target})
    assert.equal((await parked).effect.status,'unconfirmed')
    await call('act',{player:secondPlayer,action:balance,expect})
    await call('wait',{player,expect:{...expect,since:last},timeoutMs:1500},'TIMEOUT')
    assert((await call('status')).players.every(p=>p.connected&&!p.busy))
    pass('paced command sequence, cancellation before send and independent player progress')
  }
  const buy={player,order:'persistentOrder1',requestId:'desk'}
  if(!project){
    await call('purchase',{player,order:'invalid/command'},'INVALID_ORDER_ID')
    const paid=await call('purchase',buy)
    assert.deepEqual([paid.reconciled,paid.units,paid.balance,paid.debits],[false,8,60,2])
    assert.equal((await call('purchase',buy)).replayed,true)
    assert.equal((await call('purchase',{...buy,requestId:'again'})).reconciled,true)
  }
  if(project){
    // Track a real carried stack across a client close. A read of the
    // player's view AND the credited storage must agree before the next click.
    const shard='amethyst_shard'
    const tray=await call('act',{player,action:{op:'command',text:'/labtray'},
      expect:{op:'menu',slot:2,item:shard,count:3}})
    const carrying=await call('act',{player,action:{op:'click',slot:2,expected:shard,ref:tray.condition.ref},
      expect:{op:'cursor',item:shard,count:3}})
    const occupied=await call('snapshot',{player,include:['inventory'],slots:['cursor',37]})
    assert(occupied.inventory.slots.every(row=>row.matches))
    assert.deepEqual(occupied.inventory.slots[0],{slot:'cursor',server:{name:'minecraft:'+shard,count:3},matches:true})
    assert.equal(occupied.inventory.slots[1].server.name,'empty')
    await call('wait',{player,expect:{op:'paper_slot',slot:'cursor',item:'empty'},timeoutMs:200},'TIMEOUT')
    const deposited=await call('act',{player,action:{op:'close',ref:carrying.condition.ref},
      expect:{op:'paper_all',checks:[
        {op:'paper_event',action:'close',target:'CHEST',cancelled:false},
        {op:'paper_slot',slot:'cursor',item:'empty'},
        {op:'paper_slot',slot:37,item:shard,count:3},
        {op:'paper_inventory',item:shard,count:3,closed:true,sync:true}
      ]}})
    assert.equal(deposited.effect.status,'serverObserved')
    assert.deepEqual(deposited.condition.slots,{cursor:{matches:true},37:{matches:true}})
    assert.equal(deposited.condition.observed[0].target,'CHEST')
    const afterClose=await call('observe',{player,fields:['menu','sync']})
    assert.equal(afterClose.sync.closed,true)
    assert.equal(afterClose.cursorItem,null)
    assert(afterClose.ref)
    const credited=await call('snapshot',{player,include:['inventory'],slots:[36,37,'cursor']})
    assert(credited.inventory.slots.every(row=>row.matches))
    assert.equal(credited.inventory.slots[1].server.name,'minecraft:'+shard)
    assert.equal(credited.inventory.slots[1].server.count,3)
    assert.equal(credited.inventory.slots[2].server.name,'empty')
    pass('close event, released cursor, credited player slot and total at a single observation tick')
    const cursor=(await call('logs',{limit:1,contains:'observer_ready'})).cursor
    const joined=await call('scenario',{join:true,steps:[{player:rosterNames.slice(2),
      expect:{op:'paper_plugin',plugin:'TickbridgeDiagnostics'}}]})
    assert.equal(joined.completed,6)
    assert(joined.steps.every(s=>s==='paper'))
    await call('wait',{player:'LabCara',expect:{op:'ticks',source:'paper',count:65},timeoutMs:8000})
    const poses=await call('snapshot',{player:rosterNames,include:['pose']})
    if(['263','264'].includes(id))await checkSpawns(rosterNames,cursor)
    assert.equal(poses.atomic,false)
    assert.deepEqual(Object.keys(poses.players).sort(),[...rosterNames].sort())
    const rosterCheck={requestId:'crew_check',summary:true,steps:[{player:rosterNames,sample:['pose','vitals']}]}
    const check=await call('scenario',rosterCheck)
    const again=await call('scenario',rosterCheck)
    assert(again.replayed)
    assert.deepEqual(again.samples,check.samples)
    assert.equal(check.completed,8)
    assert.equal(check.samples.length,8)
    assert.deepEqual(check.counts,{})
    for(const [i,s] of check.samples.entries()){
      assert.equal(s.step,i)
      assert.equal(s.player,rosterNames[i])
      assert.equal(s.source,'paper')
      assert.equal(s.pose.mode,poses.players[s.player].pose.mode)
      assert.equal(check.markers[s.player].session,poses.players[s.player].marker.session)
    }
    const hit=await call('act',{player,action:{op:'command',text:'/laboverlap'},
      expect:{op:'paper_event',action:'attack',followUp:true},timeoutMs:2500},'AMBIGUOUS_EVENT')
    assert.equal(hit.effect.status,'unconfirmed')
    const events=await call('snapshot',{player:rosterNames.slice(0,3),include:['events']})
    const damage=events.players.LabCara.events.filter(e=>e.action==='damage')
    assert.equal(damage.length,2)
    assert.equal(damage[0].tick,damage[1].tick)
    assert.notEqual(damage[0].attacker,damage[1].attacker)
    for(const [i,d] of damage.entries()){
      const pair=events.players[rosterNames[i]].events.find(e=>e.action==='attack'&&e.pair===d.pair)
      assert(pair&&!pair.cancelled)
      assert.equal(pair.followUp.error,'AMBIGUOUS_EVENT')
      assert.equal(pair.followUp.overlap,'attack')
      assert.deepEqual(pair.followUp,d.followUp)
      assert.equal(pair.followUp.health,undefined)
    }
    pass('eight managed players, overlapping attackers and no shared damage attribution')
  }
  await call('scenario',{requestId:'before-boot',steps:steps.slice(0,1)})
  const second=await call('lab',{op:'restart'})
  assert.equal(second.lab.runId,lab.runId)
  assert.equal(second.lab.boot,2)
  if(project)assert.deepEqual((await call('logs',{diagnose:true,contains:'Invalid widget size'})).incidents,[])
  assert.ok((await call('status')).players.every(p=>!p.connected))
  if(!project){
    // Exercise the first order after spawn. No intervening read or tick
    // delay. Other players' paid orders must not claim this player's key.
    await call('session',{op:'join',player:secondPlayer})
    const immediate={player:secondPlayer,order:buy.order,requestId:'spawn-order'}
    const paid=await call('purchase',immediate)
    assert.deepEqual([paid.reconciled,paid.units,paid.balance,paid.debits],[false,8,60,2])
    assert.equal((await call('purchase',immediate)).replayed,true)
    const inventory=(await call('snapshot',{player:secondPlayer,include:['inventory']})).inventory
    assert.equal(inventory.server['minecraft:'+item],8)
    assert(inventory.matches)
    pass('immediate post-login order confirmed once with a player-scoped receipt')
  }
  if(arrivals){
    for(let i=0;i<8;i++){
      const cursor=(await call('logs',{contains:'observer_ready',limit:1})).cursor
      const start=performance.now()
      const joined=await call('scenario',{join:true,steps:rosterNames.map(player=>({
        player,together:'login',expect:{op:'paper_plugin',plugin:'LabShop'}}))})
      const ms=Math.round(performance.now()-start)
      assert.equal(joined.completed,8)
      const snap=await call('snapshot',{player:rosterNames,include:['pose']})
      for(const name of rosterNames)assert.ok(snap.players[name].pose.distance<.01,name)
      await call('wait',{player,expect:{op:'ticks',source:'paper',count:12},timeoutMs:8000})
      waves.push({ms,ackMs:await checkSpawns(rosterNames,cursor)})
      await Promise.all(rosterNames.map(player=>call('session',{player,op:'leave'})))
    }
    pass('64 arrivals on a warm lab with verified poses and no movement warnings or fallback')
  }
  await call('session',{op:'join',player})
  await call('survey',{player,ref:region.ref},'STALE_REGION')
  await call('act',{player,marker:team.markers[player],action:{op:'command',text:'/labbalance'}},'STALE_MARKER')
  const stale=await call('scenario',{markersFrom:'before-boot',steps:[{player,action:{op:'command',text:'/labshop'}}]},'STALE_MARKER')
  assert.deepEqual(stale.completed,[])
  assert.equal(stale.step,0)
  await call('wait',{player,expect:{op:'closed'},timeoutMs:500})
  await call('wait',{player,expect:{op:'paper_inventory',item,count:project?4:8}})
  if(!project){
    const receipt=await call('purchase',{...buy,requestId:'recover'})
    assert.deepEqual([receipt.reconciled,receipt.units,receipt.balance,receipt.debits],[true,8,60,2])
    pass('persisted order recovered after Paper restart with no duplicate debit')
  }
  pass('world and inventory survive restart while older markers and surveys expire')
} catch(error){
  for(const name of cfg.players)console.error(name,JSON.stringify((await call('events',{player:name,limit:10,kinds:['inventory','menu','inventoryUnknown']})).events))
  console.error((await call('logs',{limit:16})).lines.map(l=>l.text).join('\n'))
  throw error
} finally {
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
assert.ok(!existsSync(join(cfg.home,'owner.lock')))
pass('clean shutdown and release')
const proof=join(scratch('lab-'+id),'lab.json')
writeFileSync(proof,
  JSON.stringify({profile:id,project,studio,binary:digest(executable),checks,waves,finished:new Date().toISOString()},null,2)+'\n')
console.log(relative(root,proof))
