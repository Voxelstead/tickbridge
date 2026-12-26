// End-to-end edit safety with two independent readers on a fresh flat lab.
// No console, op permissions or game-specific test plugin.
import {record} from './native-proof.mjs'
import {dirname,join} from 'node:path'
import {readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import { stage } from '../tools/native-prepare.mjs'
import { connectNative } from './client.mjs'
import { design, inspectGate, adaptGates } from './garden.mjs'
import { pavilion, patina } from './canopy.mjs'
import { anchors } from './anchors.mjs'
import { headland } from '../examples/headland.mjs'
const profile=process.argv[2]??'263'
const proof=record('revisions',profile)
const path=stage(['--profile',profile,'--studio','--static-plot','--revisions'])
const {client,call}=await connectNative('--lab',path)
const [player,reader]=['LabAlice','LabBob']
const crew=[player,reader]
const start=()=>call('scenario',{join:true,steps:crew.map(player=>({player,together:'login',expect:{op:'paper_plugin',plugin:'TickbridgeStudio'}}))})
const edit=(op,plan,args={},error)=>call('construct',{player,op,ref:plan.ref,...args},error)
const confirm=async (plan,expected=true)=>{
  for (const name of crew) {
    const diff=await call('compare',{player,reader:name,ref:plan.ref,waitMs:expected?3500:150,limit:2})
    assert.equal(diff.reader,name)
    assert.equal(diff.independentReader,name!==player)
    assert.equal(typeof diff.backendConfirmed,'boolean')
    assert(Number.isSafeInteger(diff.readerTick.client))
    assert.equal(diff.equal,expected,JSON.stringify({name,changed:diff.changed,unknown:diff.unknown,changes:diff.changes}))
    assert.equal(diff.unknown,0)
    if(!expected)assert(diff.timedOut)
  }
}
try {
  const status=await call('status')
  assert(status.capabilities.revisions && status.capabilities.studio)
  assert.match((await client.readResource({uri:'tickbridge://guide/revisions'})).contents[0].text,/deltaSha256/)
  const tools=(await client.listTools()).tools
  assert(tools.find(t=>t.name==='mc_construct').inputSchema.properties.op.enum.includes('revise'))
  await call('lab',{op:'start',keepEdits:true},'HANDOFF_DISABLED')
  await call('lab',{op:'restart',keepEdits:true},'LAB_NOT_READY')
  await call('lab',{op:'start'})
  const cursor=(await call('logs')).cursor
  const wait=call('logs',{after:cursor,contains:player+' joined',waitMs:10000})
  const team=await start()
  assert((await wait).lines.length>0)
  assert((await call('logs',{after:cursor,contains:'absent_line_42',waitMs:120})).timedOut)
  const [x,y,z]=(await call('snapshot',{player,include:['pose']})).pose.server.map(Math.floor)
  const origin=[x+2,y+3,z],size=[4,3,3]
  const model=(pieces,opts={})=>call('model',{player,live:true,summary:true,origin,size,pieces,waitMs:6500,...opts})
  const block=(block,from=[0,0,0],to=from)=>({block,from,to})
  for(const length of [66,1]){
    // Reuse a still-current live design after an intervening removal.
    // The geometry and model match, but the original undo stays buried.
    const box={origin:[x-Math.floor(length/2),y+5,z+(length===1?4:2)],size:[length,1,1]}
    const stripe=type=>model([block(type,[0,0,0],[length-1,0,0])],box)
    const old=await stripe('stone')
    const settings={strict:true,batch:true}
    const first=await edit('apply',old,settings)
    assert(first.undoable&&first.changed===length)
    await confirm(old)
    const removal=await stripe('air')
    await edit('revise',removal,settings)
    await confirm(removal)
    const repeat={...settings,requestId:'another-'+length,reader}
    const fresh=await edit('apply',old,repeat)
    assert.equal(fresh.ref,old.ref)
    assert(fresh.undoable&&fresh.verification.equal&&fresh.changed===length)
    assert(fresh.undoRef&&fresh.undoRef!==first.ref)
    const read=async offset=>(await call('observe',{player,fields:['edits'],limit:1,offset})).edits
    const latest=await read(0)
    assert.equal(latest.receipts.length,1)
    assert.equal(latest.receipts[0].group,fresh.undoRef)
    assert.equal(latest.next,1)
    const prev=await read(fresh.parts??1)
    assert.equal(prev.receipts[0].group,removal.ref)
    await call('observe',{player,fields:['edits'],limit:0},'INVALID_EDIT_FILTER')
    const replay=await edit('apply',old,repeat)
    assert(replay.replayed&&replay.undoRef===fresh.undoRef)
    await edit('undo',first,settings,'NOT_OWNED')
    await confirm(old)
    await edit('undo',{ref:fresh.undoRef},settings)
    await confirm(removal)
    await edit('undo',removal,settings)
    await confirm(old)
    await edit('undo',first,settings)
    await confirm(removal)
    proof.pass('reused a live model without merging undo histories',length)
  }
  const air=await call('survey',{player,origin,size,waitMs:5000})
  assert.equal(air.unknown,0)
  {
    const scan={requestId:'capture',steps:[
      {player:crew,capture:{origin,size:[2,3,3]}},
      {player,together:'tail',capture:{origin:[x+3,y+3,z],size:[3,3,3]}},
      {player:reader,together:'tail',capture:{origin:[x+5,y+3,z],size:[1,3,3]}}
    ]}
    const visit=await call('scenario',scan)
    assert.deepEqual(visit.steps,Array(4).fill('captured'))
    const replay=await call('scenario',scan)
    assert(replay.replayed)
    assert.deepEqual(visit.scenes,replay.scenes)
    for(const [i,name] of crew.entries()){
      const scene=visit.scenes[name]
      assert.deepEqual(scene.steps,[i,2+i])
      assert.equal(scene.atomic,false)
      assert.equal(scene.known,36-9*i)
      assert.equal(scene.unknown,9*i)
      const check=await call('compare',{player,reader:name,ref:air.ref,against:scene.ref})
      assert.equal(check.equal,i?null:true) // A gap cannot establish equality or a difference.
      assert.equal(check.unknown,9*i)
    }
    await call('scenario',{steps:[{player,capture:{origin:[x+1000,y,z],size:[1,1,1]},timeoutMs:100}]},'CAPTURE_INCOMPLETE')
    proof.pass('per-player scene assembly, overlap, unknown gap, replay and missing chunk')
  }
  {
    const plan=(material,where=origin)=>call('model',{player,origin:where,size:[1,1,1],pieces:[block(material)],summary:true})
    const a=await plan('air'),b=await plan('stone')
    const check=(opts={},e)=>call('compare',{player,ref:a.ref,against:b.ref,progress:crew,...opts},e)
    await check({progress:[player,player]},'INVALID_PLAYERS')
    await check({progress:[]},'INVALID_PLAYERS')
    await check({progress:[player,'Unlisted']},'PLAYER_NOT_CONFIGURED')
    const [{origin:at,size:span,deltaSha256}]=(await check({partition:true})).regions
    const patch={to:b.ref,origin:at,size:span}
    const direct=(args={},error)=>edit('apply',a,{patch,...args},error)
    await direct({},'DELTA_REQUIRED')
    await direct({deltaSha256:'0'.repeat(64)},'DELTA_MISMATCH')
    await direct({deltaSha256,patch:{...patch,size:[2,1,1]}},'PATCH_BOUNDS')
    await edit('undo',a,{patch},'INVALID_ARGUMENTS')
    assert.equal((await direct({deltaSha256,checkOnly:true})).wouldChange,1)
    await confirm(air)
    const alien=await model([block('gold_block')])
    await edit('apply',alien)
    await confirm(alien)
    const {progress}=await check()
    const cross=await call('compare',{player,reader,ref:alien.ref,waitMs:500})
    assert(cross.independentReader&&cross.backendConfirmed&&cross.equal)
    assert.equal(progress.conflict,1)
    assert.deepEqual(progress.seenBy,[0,0,1])
    assert.equal(progress.allAtGoal,false)
    assert.deepEqual(progress.samples[0],[origin,'air',['gold_block','gold_block'],'stone'])
    const conflict=await direct({deltaSha256},'PATCH_CONFLICT')
    assert.deepEqual(conflict.samples,[[origin,'air','gold_block','stone']])
    await confirm(alien)
    await edit('undo',alien)
    await confirm(air)
    const apply={deltaSha256,requestId:'reviewed',reader,waitMs:4500}
    const built=await direct(apply)
    assert(built.verification.equal&&built.verification.compared===1&&built.changed===1)
    assert(built.ref!==a.ref&&built.ref!==b.ref&&built.undoable)
    const again=await direct(apply)
    assert(again.replayed&&again.ref===built.ref)
    const stale=await direct({deltaSha256},'DELTA_MISMATCH')
    assert.equal(stale.already,1)
    await confirm(built)
    assert.equal((await edit('undo',built,{strict:true})).changed,1)
    await confirm(air)
    proof.pass('direct reviewed patch, exact preimage, conflicts, independent verification, replay and undo')
    const far=[x+1000,y,z]
    const distant=await check({ref:(await plan('air',far)).ref,against:(await plan('glass',far)).ref})
    assert.equal(distant.progress.unknown,1)
    assert.deepEqual(distant.progress.seenBy,[1,0,0])
    assert.deepEqual(distant.progress.firstUnknown,far)
    assert.equal(distant.progress.allAtGoal,null)
    proof.pass('third state and unknown space never become completed changes')
  }
  {
    // Both models start from air. The second commit has a correct target
    // but no longer the same surroundings. Full readback must expose it.
    const left=await model([block('gold_block')])
    const right=await model([block('diamond_block',[2,0,0])])
    await edit('apply',left,{reader:player},'INDEPENDENT_READER_REQUIRED')
    await edit('apply',left,{reader:'Unlisted'},'PLAYER_NOT_CONFIGURED')
    await edit('apply',left,{reader,waitMs:10},'INVALID_TIMEOUT')
    await edit('apply',left,{waitMs:100},'READER_REQUIRED')
    await edit('apply',left,{reader,checkOnly:true},'WRITE_REQUIRED')
    await confirm(air)
    const good=await edit('apply',left,{reader})
    assert.equal(good.effect.status,'serverObserved')
    const v=good.verification
    assert.equal(v.reader,reader)
    assert(v.independentReader&&v.equal&&v.backendConfirmed)
    assert.equal(v.scope,'model')
    assert.equal(v.compared,36)
    assert.equal(v.unknown,0)
    const observed=await call('survey',{player:reader,ref:v.against,format:'brief'})
    assert.equal(observed.source,'client')
    const second=await edit('apply',right,{reader,waitMs:200})
    assert.equal(second.effect.status,'serverObserved')
    const w=second.verification
    assert(second.undoable&&w.timedOut)
    assert.equal(w.equal,false)
    assert.equal(w.changed,1)
    assert.deepEqual(w.changes[0],[origin,'air','gold_block'])
    const diff=await call('compare',{player,ref:right.ref,reader,against:w.against})
    assert.deepEqual(diff.changes,w.changes)
    await edit('undo',right)
    await edit('undo',left)
    await confirm(air)
    proof.pass('inline full readback kept a confirmed commit separate from a changed neighbour')
  }
  const unsupported=await model([block('lantern',[1,2,1])])
  const rolled=await edit('apply',unsupported,{strict:true},'UNSUPPORTED_STRUCTURE')
  assert.equal(rolled.unsupported,1)
  assert(rolled.rollback)
  await confirm(air)
  const test=await edit('apply',unsupported)
  assert(test.synced)
  assert.equal((await edit('audit',unsupported)).unsupported,1)
  await edit('undo',unsupported)
  await confirm(air)
  proof.pass('unsupported placement rolled back, ordinary placement audited')
  {
    const sand=block('sand',[2,1,1]),support=block('stone',[2,0,1])
    const suspended=await model([sand])
    const survey=await call('survey',{player,ref:suspended.ref,format:'support'})
    assert.equal(survey.support.byRule.gravity,1)
    const loose=await edit('apply',suspended,{strict:true},'UNSUPPORTED_STRUCTURE')
    assert(loose.rollback&&loose.unsupported===1)
    await confirm(air)
    const column=await model([sand,support])
    assert.equal((await edit('apply',column,{strict:true})).changed,2)
    const takeBase=await model([block('air',[2,0,1])])
    const rejected=await edit('revise',takeBase,{strict:true},'UNSUPPORTED_STRUCTURE')
    assert(rejected.rollback&&rejected.newlyUnsupported===1)
    await confirm(column)
    await edit('undo',column,{strict:true})
    await confirm(air)
    proof.pass('refused suspended sand and protected its existing support against removal')
  }
  const foot=block('red_bed[facing=east,part=foot]',[0,1,1])
  const foundation=block('stone',[0,0,1],[1,0,1])
  const lonely=await model([foundation,foot])
  const risks=await call('survey',{player,ref:lonely.ref,format:'support'})
  assert.equal(risks.support.byRule.bedPair,1)
  const rejected=await edit('apply',lonely,{strict:true},'UNSUPPORTED_STRUCTURE')
  assert.equal(rejected.unsupported,1)
  assert(rejected.rollback)
  await confirm(air)
  const bed=await model([foundation,foot,block('red_bed[facing=east,part=head]',[1,1,1])])
  assert.equal((await edit('apply',bed,{strict:true})).changed,4)
  await confirm(bed)
  assert.equal((await edit('undo',bed,{strict:true})).changed,4)
  await confirm(air)
  const twisted=await model([foundation,block('oak_door[half=lower,facing=east]',[0,1,1]),block('oak_door[half=upper,facing=west]',[0,2,1])])
  assert.equal((await edit('apply',twisted,{strict:true},'UNSUPPORTED_STRUCTURE')).unsupported,2)
  await confirm(air)
  proof.pass('orphan bed and twisted door rolled back, intact pair applied and reversed')
  const stairs='stone_brick_stairs[facing=north]'
  const a=await model([block('stone_bricks',[0,0,0],[3,0,2]),block('lantern',[1,1,1]),block(stairs,[0,1,0])])
  assert.equal(a.plan.diff.missing,14)
  assert.equal(a.palette,undefined)
  await edit('apply',a,{deltaSha256:'0'.repeat(64)},'DELTA_MISMATCH')
  const check=await edit('apply',a,{checkOnly:true})
  assert.equal(check.wouldChange,14)
  assert.equal(check.changed,0)
  await confirm(air)
  const applied=await edit('apply',a,{strict:true,deltaSha256:a.plan.deltaSha256,requestId:'place'})
  assert.equal(applied.effect.status,'serverObserved')
  assert.equal(applied.unsupported,0)
  assert.equal(applied.changed,14)
  assert.equal(applied.synced,true)
  assert((await edit('apply',a,{strict:true,deltaSha256:a.plan.deltaSha256,requestId:'place'})).replayed)
  await confirm(a)
  const full=async()=> (await call('snapshot',{player,include:['states'],blocks:[[origin[0],origin[1]+1,z]]})).blocks[0]
  assert.match((await full()).server,/facing=north/)
  assert((await full()).matches)
  const anchor=await model([block('air',[1,0,1])])
  const blocked=await edit('revise',anchor,{strict:true},'UNSUPPORTED_STRUCTURE')
  assert.equal(blocked.newlyUnsupported,1)
  assert(blocked.rollback)
  await confirm(a)
  const foreign=await model([block('gold_block',[0,0,0]),block('diamond_block',[2,1,2])],{player:reader})
  await edit('revise',foreign,{player:reader},'NOT_OWNED')
  await confirm(a)
  proof.pass('complete block data, protected neighbours, foreign revision refusal, digest and replay')
  const b=await model([block('stone_brick_stairs[facing=south]',[0,1,0]),block('air',[1,1,1]),block('gold_block',[2,1,2])])
  await edit('apply',b,{},'STALE_EDIT')
  const changed=await edit('revise',b,{strict:true})
  assert.equal(changed.changed,3)
  await confirm(b)
  await confirm(a,false)
  assert.match((await full()).server,/facing=south/)
  await edit('undo',a,{},'STALE_EDIT')
  const c=await model([block('waxed_copper_block',[2,1,2])])
  await edit('revise',c,{strict:true})
  await confirm(c)
  for(let i=0;i<12;i++)await call('survey',{player,size:[1,1,1]})
  await call('session',{player,op:'leave'})
  const {marker}=await call('session',{player,op:'join'})
  assert.notDeepEqual(marker,team.markers[player])
  const journal=(await call('observe',{player,fields:['edits']})).edits
  assert(journal.receipts.some(row=>row.ref===a.ref))
  await call('survey',{player,origin,size,waitMs:7000})
  await edit('undo',c,{},'FRESH_MARKER_REQUIRED')
  await edit('undo',c,{marker:team.markers[player]},'STALE_MARKER')
  for(const plan of [c,b,a])assert((await edit('undo',plan,{marker,strict:true})).synced)
  await edit('undo',a,{marker},'NO_UNDO')
  const restored=await call('survey',{player,origin,size})
  assert.deepEqual(restored.palette,[['air',36]])
  await confirm(restored)
  proof.pass('3 overlapping edits reversed after 12 captures and reconnect')
  const fixtures=await anchors({call,player,model,edit,confirm,block,profile},[x,y,z])
  proof.pass(fixtures+' independent survival fixtures match exact Paper coordinates, including negative constraints')
  // Three sealed passages. Two lower slabs admit light, but opposing
  // halves and tinted glass block it. No daylight enters the measurement.
  {
    const room={origin:[x-3,y+2,z-3],size:[7,3,7]}
    const passages=[1,3,5]
    const tunnel=await model([
      block('stone',[0,0,0],[6,2,6]),
      ...passages.flatMap(k=>[block('sea_lantern',[1,1,k]),block('air',[2,1,k],[5,1,k])]),
      block('stone_slab[type=bottom]',[2,1,1],[3,1,1]),
      block('stone_slab[type=bottom]',[2,1,3]),block('stone_slab[type=top]',[3,1,3]),
      block('glass',[2,1,5]),block('tinted_glass',[3,1,5]),
    ],room)
    const points=passages.flatMap(k=>[1,2,3,4,5].map(i=>[x-3+i,y+3,z-3+k]))
    const forecast=await call('survey',{player,ref:tunnel.ref,format:'light',points})
    assert.equal(forecast.possibleMax,undefined)
    assert.deepEqual(forecast.blockLight,[15,14,13,12,11,15,14,0,0,0,15,14,0,0,0])
    assert((await edit('apply',tunnel,{strict:true})).synced)
    await confirm(tunnel)
    const removal=await model([block('air',[1,1,1])],room)
    await edit('apply',removal,{},'STALE_EDIT')
    const observe=()=>call('snapshot',{player,include:['states','light'],blocks:[...points,[x+35,y,z]]})
    let actual=await observe()
    for(let i=0;i<4 && actual.blockLight[0]!==15;i++){
      await call('scenario',{steps:[{player,expect:{op:'ticks',count:3}}]})
      actual=await observe()
    }
    assert(actual.blocks.slice(0,-1).every(b=>b.matches))
    assert.deepEqual(actual.blockLight,[...forecast.blockLight,null])
    await edit('undo',tunnel,{strict:true})
    proof.pass({blockLight:forecast.blockLight,observer:actual.blockLight})
  }
  const box={origin:[x-15,y+9,z-15],size:[32,5,32]}
  const empty=await call('survey',{player,...box,waitMs:7000})
  const filled=block('stone',[0,0,0],[31,4,31])
  const lower=block('oak_door[half=lower]',[31,3,31])
  const invalid=await model([filled,lower],box)
  const refused=await edit('apply',invalid,{batch:true,strict:true},'UNSUPPORTED_PLAN')
  assert.equal(refused.changed,0)
  assert.equal(refused.phase,'plan')
  await confirm(empty)
  // A foreign cell near the end of the second packet must stop the
  // entire revision before the first packet mutates any block.
  const last=[x+16,y+13,z+16]
  const owned=await model([block('gold_block')],{player:reader,origin:last,size:[1,1,1]})
  await edit('apply',owned,{player:reader})
  const occupied=await call('model',{player,...box,summary:true,pieces:[
    block('air',[0,0,0],[31,4,31]),block('gold_block',[31,4,31])
  ]})
  await confirm(occupied)
  const denied=await model([filled],box)
  assert(denied.plan.requiresRevision)
  const late=await edit('revise',denied,{batch:true,strict:true},'NOT_OWNED')
  assert.deepEqual([late.phase,late.part,late.changed,late.at],['check',1,0,last])
  await confirm(occupied)
  await edit('undo',owned,{player:reader})
  await confirm(empty)
  proof.pass('late foreign change detected in packet two, both readers confirmed zero writes')
  // Door lower half at row 4096 and upper half at row 5120.
  const large=await model([filled,lower,block('oak_door[half=upper]',[31,4,31])],box)
  assert(large.plan.limits.over.includes('targets'))
  await edit('apply',large,{},'STUDIO_LIMIT')
  const batch=await edit('apply',large,{batch:true,strict:true})
  assert.equal(batch.parts,2)
  assert.equal(batch.changed,5120)
  await confirm(large)
  assert.equal((await edit('audit',large,{batch:true})).unsupported,0)
  assert.equal((await edit('undo',large,{batch:true,strict:true})).changed,5120)
  await confirm(empty)
  proof.pass('5120 targets across two independently checked commits, two readers, full restoration')
  const second=await edit('apply',large,{batch:true})
  const [first,tail]=second.receipts
  assert(second.undoRef && second.undoRef!==large.ref)
  await edit('undo',large,{batch:true},'NO_UNDO')
  await confirm(large)
  await edit('undo',{ref:tail})
  const incomplete=await edit('undo',{ref:second.undoRef},{batch:true},'INCOMPLETE_GROUP')
  assert.deepEqual(incomplete.remaining,[first])
  await edit('undo',{ref:first})
  await confirm(empty)
  proof.pass('partial withdrawal refused as a complete undo, remaining receipt usable')
  // Cancel while a multi-packet edit is running. The posted packet may
  // finish. Wait for its receipt, then stop before sending any more.
  {
    const box={origin:[x-15,y+9,z-15],size:[32,32,32]}
    const clean=await call('survey',{player,...box,waitMs:9500})
    const part=await model([block('stone',[0,0,0],[31,31,31])],box)
    const requestId='cancel-progress'
    const startEdit=()=>edit('apply',part,{batch:true,requestId},'CANCELLED')
    const pending=startEdit()
    await call('wait',{player,expect:{op:'block',at:box.origin,expected:'stone'},timeoutMs:10000})
    await call('lab',{op:'restart',keepEdits:true},'LAB_BUSY')
    await call('cancel',{player,target:requestId})
    const stopped=await pending
    assert.equal(stopped.batchRollback,false)
    assert(stopped.committed>0 && stopped.committed<32768)
    assert.deepEqual(stopped.completed,stopped.receipts)
    assert.equal(stopped.committed,4096*stopped.completed.length)
    const replay=await startEdit()
    assert(replay.replayed)
    assert.deepEqual(replay.receipts,stopped.receipts)
    const live=await call('survey',{player,...box})
    assert.equal(live.palette.find(([k])=>k==='stone')[1],stopped.committed)
    await confirm(live)
    const known=(await call('observe',{player,fields:['edits']})).edits.receipts
    const rollback=known.filter(row=>row.group===part.ref)
    assert.deepEqual(rollback.map(row=>row.ref),stopped.receipts.toReversed())
    for(const entry of rollback)assert.equal((await edit('undo',entry)).changed,entry.changes)
    await confirm(clean)
    proof.pass('cancelled between packets, verified committed receipts and reversed all changes',stopped.committed)
  }
  // Two distant designs share one unchanged floor inside the op's
  // 48-block range. Verify the reach recommendation by actually walking.
  {
    const strip={origin:[x-42,y-1,z+2],size:[85,7,5]}
    const site=await call('survey',{player,...strip,waitMs:9500,format:'brief'})
    assert.equal(site.unknown,0)
    const posts=await call('model',{player,ref:site.ref,summary:true,pieces:
      [0,84].flatMap(k=>[block('stone_bricks',[k,1,2],[k,3,2]),block('sea_lantern',[k,4,2])])})
    const parts=await call('compare',{player,ref:site.ref,against:posts.ref,visits:true,limit:1})
    assert.equal(parts.regions.length,2)
    assert.equal(parts.visits.route.length,1)
    const visit=parts.visits.route[0]
    assert.equal(visit.regions.length,2)
    const stretch=await call('survey',{player,origin:[x-8,y-1,z-1],size:[17,5,9],waitMs:9500,format:'brief'})
    const walk=async (at,from)=>{
      const frozen=await call('path',{player,ref:stretch.ref,from,at})
      assert.equal(frozen.source,'client')
      const live=await call('path',{player,at,radius:0})
      assert.deepEqual(frozen.end,at)
      assert.deepEqual(live.path.at(-1),at)
      const effect=await call('act',{player,action:{op:'goto',at,radius:0},timeoutMs:8000,
        expect:{op:'paper_position',at:at.map((v,k)=>v+(k===1?0:.5)),radius:.08}})
      assert(effect.effect.status==='serverObserved'||effect.effect.alreadyMatched)
    }
    await walk(visit.at,[x,y,z])
    const edits=[]
    for(const i of visit.regions){
      const {origin,size,deltaSha256}=parts.regions[i]
      const row=await call('model',{player,live:true,origin,size,patch:{from:site.ref,to:posts.ref},summary:true,waitMs:4000})
      assert.equal((await edit('apply',row,{strict:true,deltaSha256})).changed,4)
      edits.push(row)
    }
    await confirm(posts)
    for(const row of edits.reverse())await edit('undo',row,{strict:true})
    await confirm(site)
    await walk([x,y,z],visit.at)
    proof.pass('walked to one common site, built two beacons 84 blocks apart, confirmed and reversed')
  }
  // Ascend a temporary gangway. Its final tread touches the jetty,
  // outside the actual plot. No teleport, console command or flight.
  {
    const dock=[x+6,y,z+24], berth=[x+6,y+19,z+5], home=[x,y,z]
    const start=[x-8,y+2,z-30]
    const go=async (at,dest=at)=>{
      const path=await call('path',{player,at,radius:0,waitMs:9500})
      assert.deepEqual(path.path.at(-1),dest)
      const res=await call('act',{player,action:{op:'goto',at,radius:0},
        expect:{op:'paper_position',at:dest.map((v,k)=>v+(k===1?0:.5)),radius:.08},timeoutMs:5000})
      assert.equal(res.effect.status,'serverObserved')
      return [path.path.length,path.ticks]
    }
    await go(dock)
    const ramp=await model(Array.from({length:19},(_,i)=>block('stone_brick_stairs[facing=north]',[0,i,18-i])),
      {origin:[x+6,y,z+5],size:[1,19,19]})
    const strict={batch:true,strict:true}
    await edit('apply',ramp,{strict:true,deltaSha256:ramp.plan.deltaSha256})
    await go(berth)
    const {template,plan}=await headland(call,player,start)
    const first=await call('model',{player,live:true,template,summary:true,waitMs:9500})
    const built=await edit('apply',first,{...strict,reader,deltaSha256:first.plan.deltaSha256})
    assert(built.verification.equal&&built.verification.compared===35*53*35)
    assert(built.synced&&built.parts>=2&&built.changed===plan.plan.targeted)
    await confirm(plan)
    const {marks}=await call('survey',{player,ref:plan.ref,format:'marks',limit:16})
    const walk=mark=>go({ref:plan.ref,mark},marks[mark])
    await walk('jetty')
    const up=await walk('gallery')
    const down=await walk('jetty')
    assert.deepEqual(up,[51,263])
    assert.deepEqual(down,up)
    await go(berth)
    await edit('undo',first,strict)
    await confirm(await call('model',{player,origin:start,size:plan.size,pieces:[block('air')],summary:true}))
    await go(dock)
    await edit('undo',ramp,{strict:true})
    await go(home)
    proof.pass('walked real stepped turns both ways from jetty to gallery and removed the entire build',built.changed,up,down)
  }
  {
    const start=[x-23,y+5,z-23]
    const {template,plan}=await pavilion(call,player,start)
    const strict={batch:true,strict:true}
    const first=await call('model',{player,live:true,template,summary:true,waitMs:9500})
    const built=await edit('apply',first,{...strict,reader,deltaSha256:first.plan.deltaSha256})
    assert(built.verification.equal&&built.verification.compared===47*29*47)
    assert.equal(built.changed,10460)
    assert(built.synced&&built.parts>=3)
    await confirm(plan)
    const expected=await call('model',{player,template,pieces:[patina],summary:true})
    // Derive the same change independently from the just-built shape. The
    // filter reads the original grid once, including neighbouring layers.
    const recoat=await model([patina],{origin:start,size:plan.size})
    assert.equal(recoat.plan.targeted,717)
    const painted=await edit('revise',recoat,{strict:true,reader,deltaSha256:recoat.plan.deltaSha256})
    assert(painted.verification.equal&&painted.verification.compared===47*29*47)
    assert(painted.synced&&painted.changed===717)
    await confirm(expected)
    await edit('undo',recoat,{strict:true})
    await confirm(plan)
    await edit('undo',first,strict)
    const cleared=await call('model',{player,origin:start,size:plan.size,pieces:[block('air')],summary:true})
    await confirm(cleared)
    proof.pass('assembled curved pavilion in four orientations and reversed 717 exposed cells',built.parts,painted.changed)
  }
  const garden=[x-22,y+6,z-22]
  const {base,variant}=await design(call,player,garden)
  const blank=await call('survey',{player,origin:garden,size:base.size,scene:{fill:'air'},format:'brief'})
  const patchBuild={from:blank.ref,to:base.ref}
  const forecast=await call('compare',{player,ref:blank.ref,against:base.ref,partition:'batch'})
  assert.equal(forecast.regions.length,1)
  const [{origin:corner,size:span,packets,deltaSha256}]=forecast.regions
  const initial=await call('model',{player,origin:corner,size:span,live:true,patch:patchBuild,summary:true,waitMs:9500})
  assert.equal(initial.plan.diff.missing,base.plan.targeted)
  assert.equal(initial.plan.targeted,base.plan.targeted)
  assert.equal(initial.plan.deltaSha256,deltaSha256)
  const strict={batch:true,strict:true}
  const built=await edit('apply',blank,{batch:true,deltaSha256,reader,waitMs:9500,
    patch:{to:base.ref,origin:corner,size:span}})
  assert(built.verification.equal&&built.verification.compared===span.reduce((s,n)=>s*n))
  assert.equal(built.unsupported,0)
  assert.equal(built.parts,packets)
  assert(built.parts>=3&&built.synced)
  await confirm(base)
  const facade=await call('survey',{player,origin:garden,size:base.size,format:'brief'})
  const secondFacade=await call('survey',{player:reader,origin:garden,size:base.size,format:'brief'})
  const {plan,report,camera,named,before}=await inspectGate(call,player,facade,true,base.ref)
  const carving=await edit('revise',plan,{strict:true,deltaSha256:plan.plan.deltaSha256})
  assert.equal(carving.changed,6)
  assert(carving.synced)
  await confirm(plan)
  await call('view',{...camera,scene:[{ref:base.ref},{ref:plan.ref,overlay:true}]}).then(r=>assert.equal(r.source,'mixed'))
  for(const name of crew){
    const review=await call('compare',{player,ref:report.ref,reader:name,limit:1,waitMs:4500})
    assert(review.equal&&review.compared===45*31*45)
    assert.deepEqual(review.sources,['mixed','client'])
    const actual=await call('view',{...(name===player?named:camera),player:name,ref:review.against,before:(name===player?facade:secondFacade).ref})
    assert.deepEqual(actual.render.shots,report.render.shots)
    if(name===player)await call('survey',{player,scene:[{ref:review.against},{ref:plan.ref,overlay:true}]},'OVERLAY_CONFLICT')
  }
  assert.equal((await edit('undo',plan,{strict:true})).changed,6)
  await confirm(base)
  proof.pass('discovered obstruction, both readers matched all cells and three views, facade restored')
  {
    const original=await call('survey',{player,origin:garden,size:base.size,format:'brief'})
    const {fit,camera,visible}=await adaptGates(call,player,original,base.ref,plan)
    assert.equal(fit.source,'mixed')
    await call('survey',{player,ref:fit.ref,pattern:{ref:plan.ref}},'DETACHED_TEMPLATE_REQUIRED')
    const patch={from:original.ref,to:fit.ref}
    await call('model',{player,live:true,patch},'EXPLICIT_REMOVAL_REQUIRED')
    const work=await call('model',{player,live:true,patch:{...patch,remove:true},summary:true})
    assert.equal(work.plan.targeted,41)
    const result=await edit('revise',work,{strict:true,reader,deltaSha256:work.plan.deltaSha256})
    assert.equal(result.changed,41)
    assert(result.verification.equal&&result.verification.compared===62775)
    await confirm(fit)
    const seen=await call('survey',{player,origin:garden,size:base.size,format:'brief'})
    const frame=await call('view',{...camera,ref:seen.ref})
    assert.deepEqual(frame.render.shots.map((s,i)=>s.areas[i].pixels),visible)
    assert.equal((await edit('undo',work,{strict:true})).changed,41)
    await confirm(base)
    proof.pass('found all four gate variants on the server, changed 41 cells, kept the three custom blocks, both readers confirmed and restored',visible)
  }
  const wide=await call('survey',{player,scene:true,origin:[x-26,y+4,z-26],size:[53,36,53],waitMs:6000,format:'brief'})
  assert.equal(wide.unknown,0)
  const checkWide=await call('compare',{player,ref:wide.ref,reader,waitMs:6000,limit:1})
  assert(checkWide.equal&&checkWide.compared===53*36*53)
  assert(checkWide.against.startsWith('scene-'))
  proof.pass({sceneCells:checkWide.compared,readers:crew.length,gateBefore:before.render.shots.map(s=>s.areas[0].pixels),gateAfter:report.render.shots.map(s=>s.areas[0].pixels)})
  // The comparison stores its second ref in the observer's cache.
  const reuse={ref:checkWide.against,pieces:[block('stone')]}
  await call('model',{player,...reuse},'STALE_REGION')
  const draft=await call('model',{player:reader,...reuse})
  assert.equal(draft.source,'mixed')
  assert(draft.scene.readOnly&&draft.draft.changed===1)
  await edit('apply',draft,{player:reader},'MODEL_REQUIRED')
  await confirm(base)
  const progress=(opts={},e)=>call('compare',{player,ref:base.ref,against:variant.ref,progress:crew,...opts},e)
  const comparison=await progress({partition:true})
  assert.equal(comparison.progress.pending,comparison.changed)
  assert.equal(comparison.progress.allAtGoal,false)
  assert(comparison.regions.every(r=>r.changes===r.progress.pending))
  assert.deepEqual(comparison.changes,[])
  assert.equal(comparison.next,undefined)
  const patch={from:base.ref,to:variant.ref}
  const region=({origin,size})=>call('model',{player,live:true,origin,size,patch,summary:true})
  const edits=[]
  for(const scope of comparison.regions){
    const planned=await region(scope)
    assert.equal(planned.patch.pending,scope.changes)
    const {origin,size,deltaSha256}=scope
    const direct={patch:{to:variant.ref,origin,size},reader,waitMs:4000,deltaSha256}
    if(scope.removes)await edit('revise',base,direct,'EXPLICIT_REMOVAL_REQUIRED')
    direct.patch.remove=scope.removes>0
    const result=await edit('revise',base,direct)
    assert(result.verification.equal&&result.verification.compared===size.reduce((s,n)=>s*n))
    assert.equal(result.changed,scope.changes)
    edits.push(result)
    const done=await region(scope)
    assert.deepEqual(done.patch,{pending:0,already:scope.changes})
  }
  await confirm(variant)
  const done=await progress()
  assert.equal(done.progress.already,comparison.changed)
  assert(done.progress.readers.every(r=>r.marker.session&&r.known===done.changed))
  assert.equal(done.equal,false)
  assert.equal(done.progress.allAtGoal,true)
  await call('session',{player,op:'leave'})
  await progress({},'NOT_CONNECTED')
  const old=await call('session',{player,op:'join'})
  const repeated={op:'restart',keepEdits:true,requestId:'transfer'}
  const restart=await call('lab',repeated)
  assert.equal(restart.editsTransferred,true)
  const same=await call('lab',repeated)
  assert(same.replayed&&same.lab.boot===restart.lab.boot)
  assert(!readdirSync(join(dirname(path),'plugins','TickbridgeStudio')).some(k=>k.startsWith('transfer-')))
  await start()
  const joined=await call('observe',{player,fields:['edits']})
  assert(joined.edits.requiresRecheck)
  await edit('undo',edits.at(-1),{marker:old.marker},'STALE_MARKER')
  await edit('undo',edits.at(-1),{},'FRESH_MARKER_REQUIRED')
  await call('survey',{player,origin:garden,size:base.size,waitMs:9500,format:'brief'})
  await confirm(variant)
  proof.pass('controlled restart handed off overlap history, cold marker refused, no transfer files left')
  for(const plan of edits.reverse())await edit('undo',plan,{marker:joined.marker,strict:true})
  await confirm(base)
  assert.equal((await progress()).progress.pending,comparison.changed)
  proof.pass('single-call revision progress after client changes, restart-safe markers and independent readers')
  await edit('undo',built,{marker:joined.marker,...strict})
  const erased=await call('survey',{player,origin:garden,size:base.size})
  assert.deepEqual(erased.palette,[['air',45*31*45]])
  await confirm(erased)
  proof.pass('garden',built.changed,'built,',comparison.changed,'revised, rejoined, reversed, restored')
  const saved=await model([block('stone')])
  await edit('apply',saved)
  await call('lab',{op:'restart'})
  await start()
  const cold=await call('observe',{player,fields:['edits']})
  assert.deepEqual(cold.edits.receipts,[])
  const fresh=await model([block('gold_block')])
  await edit('revise',fresh,{},'NOT_OWNED')
  proof.pass('cold server lost ownership, no implicit adoption')
} catch(error) {
  console.error('connections', (await call('status')).players.map(p=>[p.name,p.connected,p.lastError]))
  throw error
} finally {
  try {await call('lab',{op:'stop'})} finally {await client.close()}
}
proof.finish()
