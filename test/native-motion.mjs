// Two real survival clients and an empty Paper lab. --reference additionally
// runs the same impulse on a mannequin under server physics.
// Compare the damage event, the impulse and the independently sampled path.
import {parseArgs} from '../src/config.mjs'
import {record,diagnostics} from './native-proof.mjs'
import assert from 'node:assert/strict'
import {stage} from '../tools/native-prepare.mjs'
import {connectNative} from './client.mjs'
const profile=process.argv[2]??'263'
const proof=record('motion',profile)
const reference=process.argv.includes('--reference')
const args=['--profile',profile]
if(reference)args.push('--project',diagnostics(parseArgs(args,{native:true}),{commands:['/labmirror','/labmirror low','/labmirror reset','/labmirror slow','/labmirror still']}))
const path=stage([...args,'--studio','--static-plot','--revisions','--combat'])
const {client,call}=await connectNative('--lab',path)
const [a,b]=['LabAlice','LabBob']
const snap=(player=b,raw=false)=>call('snapshot',{player,include:['pose','vitals','events','motion'],
  ...(raw?{motionSamples:160}:{})})
const ticks=count=>call('wait',{player:a,expect:{op:'ticks',source:'paper',count},timeoutMs:8000})
const centre=([x,y,z])=>[x+.5,y,z+.5]
const distance=(p,q)=>Math.hypot(...p.map((v,i)=>v-q[i]))
const go=async(player,at)=>{
  const change=await call('act',{player,action:{op:'goto',at,radius:0},expect:{op:'paper_position',at:centre(at),radius:.05},timeoutMs:6500})
  assert(change.effect.status==='serverObserved'||change.effect.alreadyMatched)
}
const eye=async (player,at)=>call('act',{player,action:{op:'look',at}})
const shift=(at,n)=>[at[0],at[1],at[2]+n]
const platform=async (origin,size,pieces,mirror=false)=>{
  if(mirror&&reference){
    origin=shift(origin,-6)
    size=shift(size,6)
    pieces=[...pieces,...pieces.map(p=>({...p,from:shift(p.from,6),to:shift(p.to,6)}))]
  }
  const model=await call('model',{player:a,live:true,origin,size,pieces,summary:true,waitMs:4500})
  assert.equal(model.plan.diff.missing,model.plan.targeted)
  const built=await call('construct',{player:a,ref:model.ref,op:'apply',strict:true})
  assert(built.synced)
  assert((await call('compare',{player:a,reader:b,ref:model.ref,waitMs:4500})).equal)
  return model.ref
}
const undo=ref=>call('construct',{player:a,op:'undo',ref})
const stats=async()=>(await call('observe',{player:b,fields:['metrics']})).metrics
// Check the returned budget, retained source measurements and worst
// deviation without using the encoder's choice of split or segments.
function shortTrace(full,source,key,limit){
  const short=source[key]
  assert.equal(source.captured,full.length)
  assert(short.length>=2&&short.length<=(limit??64))
  assert.deepEqual(short[0],full[0])
  assert.deepEqual(short.at(-1),full.at(-1))
  const frames=key==='positions'
  if(frames)assert.equal(source.indices.length,short.length)
  const time=j=>frames?source.indices[j]:short[j][3]
  let max=0,j=1
  for(const [i,sample] of full.entries()){
    const at=frames?i:sample[3]
    if(at>time(j))j++
    const left=short[j-1],right=short[j]
    const t=(at-time(j-1))/(time(j)-time(j-1))
    assert(t>=0&&t<=1)
    if(t===1)assert.deepEqual(right,sample)
    const p=left.slice(0,3).map((value,k)=>value*(1-t)+right[k]*t)
    max=Math.max(max,distance(p,sample))
  }
  assert(Math.abs(max-source.maxDeviation)<1e-10)
  const size=points=>Buffer.byteLength(JSON.stringify(points))
  return {raw:full.length,kept:short.length,rawBytes:size(full),bytes:size(short),max}
}

// Minimum worst geometric error when assigning every observed player
// sample to an ordered reference point. Several positions can arrive in
// one server tick. Reverse coverage is reported separately.
function alignedError(path,points){
  let cost=points.map(()=>0)
  for(const p of path){
    let best=Infinity
    cost=points.map((q,i)=>{
      best=Math.min(cost[i],best)
      return Math.max(best,distance(p,q))
    })
  }
  return cost.at(-1)
}

async function hit(name,at,settle=32,transfer=false){
  await eye(a,at)
  let after
  if(reference){
    after=(await call('logs',{contains:'LAB ARC',limit:64})).cursor
    await call('act',{player:b,action:{op:'command',text:name==='low gravity'?'/labmirror low':'/labmirror'},expect:{op:'response',contains:'LAB MIRROR'}})
  }
  await ticks(14)
  const before=await snap()
  assert(distance(centre(at),before.pose.server)<.05)
  const sight=await call('observe',{player:a,fields:['entities','position'],entity:'player',radius:3})
  const [victim]=sight.entities
  assert.equal(sight.entities.length,1)
  assert(distance(victim.at,before.pose.server)<.05)
  const attack=await call('act',{player:a,action:{op:'attack',entityId:victim.id,uuid:victim.uuid,expected:'player'},
    expect:{op:'paper_event',action:'attack',target:victim.uuid,cancelled:false,followUp:true},timeoutMs:4500})
  assert.equal(attack.effect.status,'serverObserved')
  const damage=attack.condition.observed
  assert.equal(damage.victim,victim.uuid)
  assert(damage.damage>0)
  await ticks(settle)
  const seen=await snap(b,true)
  const event=seen.events.find(e=>e.seq>before.paperMarker.after&&e.pair===damage.pair&&e.action==='damage')
  assert(event&&event.attacker===damage.attacker&&!event.cancelled)
  assert(event.healthBefore===damage.healthBefore)
  const {motion,clientMotion:track,pose}=seen
  const p=pose.server,delta=p.map((v,i)=>v-before.pose.server[i])
  const sample={name,damage:event.damage,impulse:motion?.knockback,delta,bounces:track?.bounces,steps:track?.steps,stop:track?.status,disagreement:pose.distance}
  assert(motion&&motion.seq>before.paperMarker.after&&motion.positions.length>4)
  assert.equal(track?.status,'settled',JSON.stringify(track))
  assert(motion.combined,JSON.stringify(Object.keys(motion)))
  assert(distance(track.vector,motion.combined)<.001,JSON.stringify([track.vector,motion.combined]))
  assert.equal(motion.target,damage.attacker)
  assert.deepEqual(motion.candidatePairs,[damage.pair])
  assert(motion.firstHealth<damage.healthBefore)
  assert.deepEqual(event.followUp,damage.followUp)
  assert.equal(damage.followUp.health,motion.firstHealth)
  assert(damage.tick<damage.followUp.tick&&damage.followUp.tick<=attack.condition.tick)
  const rise=name==='low sill' ? .5 : .51
  assert(track.steps>4&&track.peakY>=before.pose.server[1]+rise)
  assert(pose.distance<.05&&distance(track.predicted,p)<.05)
  assert(motion.positions.some(row=>row[1]>=before.pose.server[1]+rise))
  assert.equal(motion.end,'stationary',JSON.stringify(sample))
  assert.equal(motion.captured,undefined)
  assert(distance(motion.positions.at(-1).slice(0,3),p)<.00001)
  assert.equal(motion.sampling,'clientTickEnd')
  assert(motion.positions.every((row,i,rows)=>!i||((row[3]-rows[i-1][3])|0)>=0))
  sample.polls=motion.polls?.length??0
  sample.sharedTicks=motion.positions.filter((row,i,rows)=>i&&row[3]===rows[i-1][3]).length
  assert(motion.positions.length-sample.polls>=track.steps)
  assert(distance(motion.from,before.pose.server)<.00001)
  assert(distance(track.from,motion.from)<.00001)
  assert.equal(track.steps,track.sent.length)
  assert(track.sent.every((row,i,rows)=>!i||row[3]===rows[i-1][3]+1))
  assert.deepEqual(track.sent.at(-1).slice(0,3),track.predicted)
  const brief=await call('snapshot',{player:b,include:['motion'],motionSamples:8})
  assert.equal(brief.motion.seq,motion.seq)
  assert.equal(brief.clientMotion.cursor,track.cursor)
  sample.preview=shortTrace(motion.positions,brief.motion,'positions',8)
  sample.clientPreview=shortTrace(track.sent,brief.clientMotion,'sent',8)
  if(motion.positions.length>64){
    const standard=await call('snapshot',{player:b,include:['motion']})
    assert.equal(standard.motion.seq,motion.seq)
    assert.equal(standard.clientMotion.sent,undefined)
    sample.standard=shortTrace(motion.positions,standard.motion,'positions',64)
    const raw=await call('observe',{player:b,motionSamples:160})
    assert.deepEqual(raw.motion,track)
  }
  if(reference){
    const hits=await call('logs',{after,contains:'LAB ARC',limit:64})
    const arc=[]
    let complete=false
    for(const row of hits.lines){
      assert(!complete)
      const [age,...coords]=row.text.split('LAB ARC ')[1].split(' ')
      const values=coords.map(v=>Number(v)/100000)
      assert(values.length%3===0&&values.length<=12&&values.every(Number.isFinite))
      for(let i=0;i<values.length;i+=3)arc.push(values.slice(i,i+3))
      complete=age.endsWith('!')
      assert.equal(arc.length,Number(age.replace('!','')))
    }
    assert(complete&&arc.length<160,JSON.stringify([name,arc.length,hits.lines.length]))
    // The Paper observer and entity simulation sample at different
    // phases. Compare geometry, without asserting equal wall-clock ticks.
    const relative=pos=>before.pose.server.map((x,k)=>pos[k]-x)
    const path=[motion.from,...motion.positions].map(relative)
    const sent=[track.from,...track.sent].map(relative)
    const furthest=alignedError(path,arc)
    const end=distance(delta,arc.at(-1))
    const misses=arc.map(q=>Math.min(...path.map(p=>distance(p,q))))
    const matched=misses.filter(d=>d<.005).length
    const sentError=Math.max(alignedError(sent,arc),alignedError(arc,sent))
    const observedError=alignedError(path,sent)
    const perTick=[motion.from,...new Map(motion.positions.map(row=>[row[3],row])).values()].map(relative)
    const once=arc.filter(q=>perTick.some(p=>distance(p,q)<.005)).length
    const check={points:arc.length,matched,once,end,furthest,sentError,observedError,gap:Math.max(...misses)}
    assert(arc.length>=track.steps&&end<.005&&furthest<.005&&sentError<.005&&observedError<.00001,
      JSON.stringify({name,check,arc,path,sent}))
    if(transfer){
      // These pinned Paper builds can skip one small move after a prior
      // teleport. Neither a move event nor the exact final pose proves it.
      assert.equal(motion.moveMismatches,1,JSON.stringify({name,check,motion}))
      const first=motion.firstMismatch
      assert.deepEqual(brief.motion.firstMismatch,first)
      const received=motion.positions[first.index]
      assert.deepEqual(received,[...first.observed,first.sampleTick])
      assert(!motion.polls?.includes(first.index))
      const step=sent.findIndex(q=>distance(q,relative(first.eventTarget))<1e-6)
      const absent=sent.flatMap((q,i)=>path.some(p=>distance(p,q)<1e-6)?[]:[i])
      assert.deepEqual(absent,[step])
      assert.equal(step,13)
      assert.equal(matched,arc.length-1)
      assert(distance(relative(first.observed),sent[step-1])<1e-6)
      proof.pass({name,afterTransfer:{...check,step,offset:distance(first.eventTarget,first.observed)}})
      return {delta,track}
    }
    sample.reference=check
    const back=alignedError(arc,path),replay=alignedError(sent,path)
    assert(!motion.firstMismatch&&matched===arc.length&&back<.005&&replay<.00001,JSON.stringify({sample,back,replay,first:motion.firstMismatch}))
    Object.assign(check,{back,replay})
  }
  proof.pass(sample)
  return {delta,track}
}
try{
  const {capabilities,grants}=await call('status')
  const item=grants.orderItem
  assert(capabilities.impulses&&capabilities.revisions&&grants.allow.includes('combat'))
  await call('lab',{op:'start'})
  await call('scenario',{join:true,steps:[a,b].map(player=>({player,together:'login',expect:{op:'paper_plugin',plugin:'AgentObserver'}}))})
  const home=await call('act',{player:a,action:{op:'command',text:'/labhome'},expect:{op:'response',contains:'LAB HOME'}})
  const [hx,y,hz]=home.position.map(Math.floor)
  const x=hx+6,z=hz+8
  const start=[x,y,z],target=[x+2,y,z]
  // Joining and observer readiness do not imply that another client has
  // received the destination chunk.
  await call('scenario',{steps:[a,b].map(player=>({player,together:'floor',expect:{op:'loaded',at:target},timeoutMs:6000}))})
  await go(b,target)
  await go(a,start)
  await ticks(65)
  const initial=await stats()
  // The target center is behind its cap. A lower side is still exposed.
  const at=[x+1,y,z],slab=[x-2,y,z]
  const screen=await platform([x-2,y,z-1],[4,3,3],[
    {block:'stone',from:[3,0,0],to:[3,2,2]},
    {block:'oak_slab[type=bottom]',from:[0,0,1]}])
  const [victim]=(await call('observe',{player:a,entity:'player',radius:3})).entities
  const action={op:'attack',entityId:victim.id,uuid:victim.uuid,expected:'player'}
  await call('act',{player:a,action,expect:{op:'paper_event',action:'attack',target:'00000000-0000-0000-0000-000000000000'}},'EVENT_TARGET_MISMATCH')
  await call('act',{player:a,action},'NO_CLEAR_HIT')
  await eye(a,at)
  const probe=async aimAt=>(await call('observe',{player:a,aimAt})).aim
  const next=await probe(at)
  assert.equal(next.current,false)
  assert.equal(next.face,'west')
  await call('observe',{player:a,aimAt:at,aimFace:'east'},'NO_CLEAR_HIT')
  assert.equal((await call('observe',{player:a,aimAt:at,aimFace:'west'})).aim.face,'west')
  await call('observe',{player:a,aimFace:'up'},'INVALID_ARGUMENTS')
  const activate=(aim,error)=>call('act',{player:a,action:{op:'activate',at,expected:'stone',aim}},error)
  assert.deepEqual((await activate('current','NO_CLEAR_HIT')).first.at,[x+1,y+1,z])
  const turned=await activate('auto')
  assert.equal(turned.contact.method,'aimed')
  assert.equal(turned.contact.face,'west')
  assert.equal(turned.contact.cursor[0],0)
  assert((await probe(at)).current)
  await call('act',{player:a,action:{op:'look',at,face:'west'}})
  const exact=await activate('current')
  assert(distance(exact.contact.cursor,[0,.5,.5])<1e-5)
  const partial=await probe(slab)
  assert.equal(partial.face,'up')
  assert.equal(partial.cursor[1],.5)
  await undo(screen)
  proof.pass('concealed target, blocked attack, side and half-height hits')
  // The target center is beyond 4.5, but its nearest side is in reach.
  // Proposals, act and the final socket check must agree on the hit.
  const far=[x+4,y,z+2]
  assert(Math.hypot(4,2,1.12)>4.5)
  const lid=await platform(far,[1,1,1],[{block:'oak_trapdoor[half=top,facing=east]',from:[0,0,0]}])
  const turn=open=>({player:a,action:{op:'activate',at:far,expected:'oak_trapdoor[open='+open+',*]',aim:'auto'},
    expect:{op:'paper_block',at:far,expected:'oak_trapdoor[open='+!open+',*]',sync:true}})
  for(const open of [false,true]){
    const proposal=await probe(far)
    assert(proposal.distance<=4.5)
    const actual=await call('act',turn(open))
    assert.equal(actual.effect.status,'serverObserved')
    assert.deepEqual(actual.contact.cursor,proposal.cursor)
    assert.equal(actual.contact.face,proposal.face)
  }
  const tile={player:a,capture:{origin:far,size:[1,1,1]}}
  const conflict=await call('scenario',{steps:[tile,turn(false),tile,turn(true)]},'SCENE_CONFLICT')
  assert.deepEqual(conflict.completed,[0,1])
  assert.equal(conflict.step,2)
  assert.equal(conflict.firstStep,0)
  assert.deepEqual(conflict.at,far)
  assert.deepEqual(conflict.layers,[0,1])
  assert.match(conflict.states[0],/open=false/)
  assert.match(conflict.states[1],/open=true/)
  assert(!conflict.scenes)
  assert.equal((await call('act',turn(true))).effect.status,'serverObserved')
  proof.pass('capture conflict identifies both steps and halts before close')
  await undo(lid)
  await call('observe',{player:a,aimAt:[x+6,y-1,z]},'OUT_OF_REACH')
  proof.pass('surface within reach despite distant block center, trapdoor open and close independently observed')
  const switchAt=[x,y,z-2]
  const button=await platform(switchAt,[1,1,1],[{block:'stone_button[face=floor,facing=north,powered=false]',from:[0,0,0]}])
  const touch=await probe(switchAt)
  assert.equal(touch.face,'up')
  assert.equal(touch.cursor[1],1/8)
  const press={op:'activate',at:switchAt,expected:'stone_button[powered=false,*]',aim:'auto'}
  const powered={at:switchAt,expected:'stone_button[powered=true,*]'}
  await call('act',{player:a,action:{...press,...powered}},'BLOCK_MISMATCH')
  const pressed=await call('act',{player:a,action:press,expect:{op:'paper_all',checks:[
    {op:'paper_event',action:'interact',target:'RIGHT_CLICK_BLOCK',cancelled:false},
    {op:'paper_block',...powered,sync:true}
  ]}})
  assert.equal(pressed.effect.status,'serverObserved')
  assert.equal(pressed.contact.cursor[1],1/8)
  const state=(await call('snapshot',{player:b,include:['states'],blocks:[switchAt]})).blocks[0]
  assert(state.matches&&state.server.includes('powered=true'))
  assert.equal((await probe(switchAt)).cursor[1],1/16)
  await call('wait',{player:a,expect:{op:'block',at:switchAt,expected:press.expected},timeoutMs:4000})
  await undo(button)
  proof.pass('1/8 and 1/16 button outlines and independent powered state')
  // A carpet occludes all nine conventional samples of the narrow face.
  await go(b,[x+2,y,z+2])
  const slit=[x+4,y,z]
  const panel='oak_trapdoor'
  const setup=await platform([x+2,y,z],[3,2,1],[
    {block:'stone',from:[0,0,0]},
    {block:'white_carpet',from:[0,1,0]},
    {block:'stone',from:[2,1,0]},
    {block:panel+'[half=top,facing=east,open=true]',from:[2,0,0]}])
  await eye(a,slit)
  const camera={player:a,origin:[x,y,z-1],size:[6,3,3],mode:'camera',width:320,
      eye:[x+.5,y+1.62,z+.5],focus:[x+4,y+.5,z+.5],coverage:[[slit,slit]],occlusion:true}
  const angle=(await call('view',camera)).render.coverage.areas[0]
  assert(angle.pixels>0&&angle.pixels<angle.blocked&&angle.pixels+angle.blocked===angle.isolatedPixels)
  const narrow=(await call('observe',{player:a,aimAt:slit,aimFace:'west'})).aim
  assert(narrow.cursor[1]>.8&&narrow.cursor[1]<1&&narrow.cursor[0]===0)
  const cursors=[]
  const after=reference?(await call('logs',{contains:'LAB SIGHT'})).cursor:undefined
  for(const open of [true,false]){
    const actual=await call('act',{player:a,action:{op:'activate',at:slit,expected:panel+'[open='+open+',*]',aim:'auto'},
      expect:{op:'paper_block',at:slit,expected:panel+'[open='+!open+',*]',sync:true}})
    assert.equal(actual.effect.status,'serverObserved')
    assert.equal(actual.contact.face,'west')
    if(open)assert.deepEqual(actual.contact.cursor,narrow.cursor)
    cursors.push(actual.contact.cursor)
  }
  if(reference){
    const hits=await call('logs',{after,contains:'LAB SIGHT',waitMs:4500})
    assert.equal(hits.lines.length,2)
    for(const [i,row] of hits.lines.entries()){
      const [face,aim,...values]=row.text.split('LAB SIGHT ')[1].split(' ')
      assert.equal(face,'WEST')
      assert.equal(aim,face)
      assert.equal(values.length,6)
      const coordinates=values.map(Number)
      assert(distance(coordinates.slice(0,3),cursors[i])<.001)
      assert(distance(coordinates.slice(3),cursors[i])<.001)
    }
  }
  await undo(setup)
  await go(b,target)
  proof.pass('narrow carpet sightline, both trapdoor directions'+(reference?', independent Paper hit and packet cursor':''))
  const pace=async mode=>{
    await call('act',{player:b,action:{op:'command',text:'/labmirror '+mode},expect:{op:'response',contains:'LAB RESET'}})
    await ticks(5)
  }
  if(reference){
    const walk=async(at,expected)=>{
      const plan=await call('path',{player:b,at,radius:0})
      assert.equal(plan.ticks,expected)
      const before=await stats()
      await go(b,at)
      const after=await stats()
      assert(after.clientTick-before.clientTick>=expected-1)
      assert.equal(after.corrections,before.corrections)
    }
    await walk([x+6,y,z],19)
    await pace('slow')
    assert.equal((await stats()).physics.movementSpeed,Math.fround(.05))
    await walk(target,38)
    const steps=await platform([x+3,y,z],[1,1,1],[{from:[0,0,0],block:'oak_stairs[facing=east]'}])
    await walk([x+3,y+1,z],10)
    await walk(target,10)
    await undo(steps)
    await pace('still')
    const at=[x+3,y,z]
    await call('path',{player:b,at,radius:0},'MOVEMENT_RESTRICTED')
    for(const action of [{op:'walk',direction:'left',ms:100},{op:'goto',at,radius:0}])
      await call('act',{player:b,action},'MOVEMENT_RESTRICTED')
    await ticks(3)
    assert(distance(centre(target),(await snap()).pose.server)<.01)
    proof.pass('four blocks at normal and half speed (19/38), ten strides per stair, movement speed zero blocks voluntary steps')
  }
  await call('snapshot',{player:b,include:['pose'],motionSamples:8},'INVALID_FIELDS')
  let transfer
  if(reference){
    // Identical coordinates, direction, attributes and hit. The first
    // approach includes a transfer. For the control, walk back normally.
    await pace('reset')
    assert.equal((await stats()).corrections,initial.corrections)
    await call('act',{player:b,action:{op:'command',text:'/labhome'},expect:{op:'response',contains:'LAB HOME'}})
    initial.corrections=(await stats()).corrections
    await go(b,target)
    await pace('still')
    transfer=await hit('after teleport',target,32,true)
    await pace('reset')
    await go(b,target)
    await pace('still')
  }
  const flat=await hit('flat',target)
  if(transfer)assert(distance(flat.delta,transfer.delta)<1e-6)
  assert(Math.abs(flat.delta[0]-1.98857)<.002&&Math.abs(flat.delta[1])<.001)
  if(reference){
    assert.equal((await stats()).physics.movementSpeed,0)
    await pace('reset')
    proof.pass('external impulse still resolved at zero walking speed')
    await go(b,target)
    const light=await hit('low gravity',target,42)
    const lightStart=await stats()
    assert.equal(lightStart.physics.gravity,.04)
    await call('act',{player:b,action:{op:'jump'}})
    assert((await stats()).clientTick-lightStart.clientTick>=18)
    await ticks(5)
    assert((await snap()).pose.distance<.01)
    assert(light.track.peakY>flat.track.peakY+.4)
    await call('act',{player:b,action:{op:'command',text:'/labmirror reset'},expect:{op:'response',contains:'LAB RESET'}})
    await ticks(5)
    assert.equal((await stats()).physics,undefined)
  }
  await go(b,target)
  const wall=await platform([x+3,y,z-1],[1,4,3],[{block:'bricks',from:[0,0,0],to:[0,3,2]}],true)
  const blocked=await hit('wall',target)
  assert(blocked.track.collisions>0&&Math.abs(blocked.delta[0]-.2)<.01)
  await undo(wall)
  await go(b,[x+2,y,z+1])
  await go(b,target)
  const sill=await platform([x+3,y,z-1],[4,1,3],[
    {block:'oak_slab[type=bottom]',from:[0,0,0],to:[3,0,2]}],true)
  const lifted=await hit('low sill',target)
  assert.equal(lifted.track.collisions,0)
  assert.equal(lifted.track.peakY,y+.5)
  assert(lifted.delta[0]>1&&lifted.delta[0]<1.1&&lifted.delta[1]===.5)
  await go(b,[x+3,y,z+2])
  await undo(sill)
  await go(a,[x-2,y,z+2])
  const slideAt=[x+2,y+1,z]
  for(const [name,block,settle] of [['blue ice after landing','blue_ice',56],['bed','red_bed',50],
    ['slime','slime_block',profile==='261'?65:138]]){
    const landing=name==='bed'?['foot','head'].map((part,k)=>({
      block:'red_bed[facing=south,part='+part+']',from:[4,0,k],to:[10,0,k]
    })):[{block,from:[4,0,0],to:[10,0,1]}]
    const rink=await platform([x-1,y,z],[11,1,2],[
      {block:'stone',from:[0,0,0],to:[3,0,1]},...landing],true)
    await go(b,slideAt)
    await go(a,[x,y+1,z])
    const {delta,track}=await hit(name,slideAt,settle)
    if(block==='blue_ice'){
      assert(Math.abs(delta[0]-2.69378)<.003&&delta[1]===0)
      assert(track.steps>flat.track.steps+10)
    }else{
      assert(track.bounces>=2)
      assert.equal(delta[1],name==='bed'?-.4375:0)
    }
    if(name==='bed'){
      // An occupied partial block cannot be removed. Use the fixture's
      // deliberate teleport only after proving the whole measured path.
      assert.equal((await stats()).corrections,initial.corrections)
      await call('act',{player:b,action:{op:'command',text:'/labhome'},expect:{op:'response',contains:'LAB HOME'}})
      initial.corrections=(await stats()).corrections
    }
    await undo(rink)
    await ticks(15)
    assert.equal((await snap()).pose.server[1],y)
    await go(b,[x+3,y,z+2])
    await go(a,[x-2,y,z+2])
  }
  await go(b,[x+3,y,z+1])
  await go(a,[x-4,y,z+2])
  const tower=await platform([x-3,y,z+2],[6,3,2],[
    {block:'stone',from:[0,0,0],to:[5,0,1]},{block:'stone',from:[1,1,0],to:[5,1,1]},
    {block:'stone',from:[2,2,0],to:[5,2,1]}],true)
  const edge=[x+2,y+3,z+2]
  await go(b,edge)
  await go(a,[x,y+3,z+2])
  const drop=await hit('edge',edge)
  assert(drop.delta[0]>1&&Math.abs(drop.delta[1]+3)<.001)
  // Hovering over the gap would not be a valid support. Lean just far
  // enough to see the outward side, then stand on each confirmed block.
  const route={from:[x,y+2,z+2],moves:'nnee',source:'paper',place:item,aim:'edge'}
  await call('scenario',{steps:[{player:a,route:{...route,moves:'nU'}}]},'INVALID_ROUTE')
  await call('scenario',{steps:[
    {player:a,action:{op:'command',text:'/labshop'},expect:{op:'menu',item,slot:4}},
    {player:a,action:{op:'click',ref:'$menu',expected:item},expect:{op:'paper_inventory',item,count:4,closed:true,sync:true}},
    {player:a,action:{op:'hotbar',item},expect:{op:'paper_held',item}}
  ]})
  const first={op:'place',item,at:[x,y+2,z+1],against:'south'}
  for(const aim of ['auto','visible'])await call('act',{player:a,action:{...first,aim}},'NO_CLEAR_HIT')
  const walk={requestId:'bend',summary:true,steps:[{player:a,route}]}
  const laid=await call('scenario',walk)
  assert.equal(laid.completed,8)
  assert.equal(laid.contacts.aimed,4)
  assert.equal(laid.counts.serverObserved,8)
  assert((await call('scenario',walk)).replayed)
  const blocks=[[x,y+2,z+1],[x,y+2,z],[x+1,y+2,z],[x+2,y+2,z]]
  const blocksSeen=await call('snapshot',{player:[a,b],include:['blocks','pose'],blocks})
  for(const name of [a,b])assert(blocksSeen.players[name].blocks.every(r=>r.matches&&r.server==='minecraft:'+item))
  assert(distance(centre([x+2,y+3,z]),blocksSeen.players[a].pose.server)<.05)
  await call('wait',{player:a,expect:{op:'paper_inventory',item,count:0,closed:true,sync:true}})
  await go(a,[x,y+3,z+2])
  proof.pass('safe edge approach, four aimed side hits, corner, two readers, one replay')
  await undo(tower)
  await ticks(17)
  const fall=await snap(a)
  assert.equal(fall.clientMotion.kind,'fall')
  assert.equal(fall.clientMotion.status,'settled')
  assert.equal(fall.pose.server[1],y)
  assert.equal((await stats()).corrections,initial.corrections)
  proof.pass('matched damage pairs, independent paths, wall, edge, support loss, no corrections')
  assert.equal((await call('session',{player:a,op:'leave'})).drain,'observer')
  proof.pass('reuse the last ordered Observer reply when leaving after the fall')
}finally{
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
proof.finish()
