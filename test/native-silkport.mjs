// End to end, including how an unrelated player sees a site wider than
// the server's view distance. No extra plugin or game commands.
import {stage} from '../tools/native-prepare.mjs'
import {connectNative} from './client.mjs'
import {record} from './native-proof.mjs'
import {silkport,departures,dimensions,livery,deckLivery} from '../examples/silkport.mjs'
import assert from 'node:assert/strict'
const profile=process.argv[2]??'263'
const proof=record('silkport',profile)
const path=stage(['--profile',profile,'--studio','--static-plot','--revisions'])
const {client,call}=await connectNative('--lab',path)
const [player,reader]=['LabAlice','LabBob']
const crew=[player,reader]
const centre=at=>at.map((v,k)=>k===1?v:v+.5)
const pose=async who=>(await call('snapshot',{player:who,include:['pose']})).pose
const stats=async who=>(await call('observe',{player:who,fields:['metrics']})).metrics
const verify=(state,what)=>assert(state,JSON.stringify(what))
const size=dimensions,cells=size.reduce((n,k)=>n*k)
const look=(owner,ref,marksFrom)=>call('view',{player:owner,ref,marksFrom,mode:'camera',width:224,
  shots:['south.inbound','west.plaza','lantern','outlook'],coverage:['south.envelope','hall.cupola'],contrast:true})
const walk=(who,at,together)=>({player:who,together,action:{op:'goto',at,radius:0},
  expect:{op:'paper_position',at:centre(at),radius:.07},timeoutMs:8500})
const steps=async steps=>{
  const g=await call('scenario',{steps,summary:true})
  verify(g.counts.serverObserved===steps.length&&!g.unconfirmed,g)
  return g.completed
}
const travel=async(who,...via)=>{
  const g=await call('scenario',{steps:[{player:who,timeoutMs:8500,route:{via,source:'paper'}}],summary:true})
  verify(g.counts.serverObserved===via.length&&!g.unconfirmed,g)
  return g.completed
}
try{
  const {capabilities,grants}=await call('status')
  assert(capabilities.studio&&capabilities.revisions&&grants.allow.includes('move'))
  await call('lab',{op:'start'})
  await call('scenario',{join:true,steps:crew.map(player=>({player,together:'login',expect:{op:'paper_plugin',plugin:'TickbridgeStudio'}}))})
  const [x,y,z]=(await pose(player)).server.map(Math.floor)
  const ground=(dx,dz)=>[x+dx,y,z+dz],high=(dx,dz)=>[x+dx,y+18,z+dz]
  const origin=[x-78,y+3,z-78]
  const before=await Promise.all(crew.map(stats))
  const {base,result}=await silkport(call,player,origin)
  const {ref,draft}=result
  const inspect=format=>call('survey',{player,format,ref,limit:64})
  const {connectivity}=await inspect('components')
  const {support}=await inspect('support')
  assert.equal(connectivity.count,1)
  assert.equal(connectivity.blocks,draft.changed)
  assert.equal(support.unresolved+support.unstable,0)
  const {marks}=await inspect('marks')
  const paths=await call('path',{player,ref,from:'hall.dial',at:departures,summary:'route'})
  assert(paths.paths.every(r=>r.ok&&r.steps===58&&r.via.length===2))
  const view=(await look(player,ref)).render.shots
  const visits=[-30,30].flatMap(a=>[-30,30].map(b=>ground(a,b)))
  const plan=await call('compare',{player,ref:base.ref,against:ref,visits,partition:'batch'})
  assert.equal(plan.changed,draft.changed)
  assert.equal(plan.visits.route.length,2)
  assert(plan.visits.minimum)
  const [first,second]=plan.visits.route
  const post=({at:[a,,b]})=>[x+Math.sign(a-x)*39,y,z+Math.sign(b-z)*39]
  const via=ground(-5,5)
  const arrive=async (stop,transit=false)=>{
    // Each player spawns independently. The reader can be up to 59
    // blocks from the first station, beyond a single live search.
    if(!transit){
      const start=(await pose(reader)).server.map(Math.floor)
      const goal=post(stop)
      if(goal.some((n,k)=>Math.abs(n-start[k])>48)){
        await travel(reader,goal.map((n,k)=>Math.floor((n+start[k])/2)))
      }
    }
    await steps([...(transit?[walk(player,via,'cross'),walk(reader,ground(4,-4),'cross')]:[]),
      walk(player,stop.at,'dock'),walk(reader,post(stop),'dock')])
  }
  proof.pass('connected, supported, four routes',cells,plan.changed,plan.regions.length)
  const receipts=[]
  let total=0,packets=0
  for(const stop of plan.visits.route){
    await arrive(stop,stop!==first)
    for(const i of stop.regions){
      const {origin,size,op,deltaSha256,changes,packets:n}=plan.regions[i]
      const done=await call('construct',{player,op,ref:base.ref,batch:true,deltaSha256,
        patch:{to:ref,origin,size},reader,waitMs:9500})
      assert.equal(done.effect.status,'serverObserved')
      assert.equal(done.changed,changes)
      assert.equal(done.parts??1,n)
      assert.equal(done.unsupported+done.unknown+done.newlyUnsupported,0)
      verify(done.synced&&done.undoable&&done.verification.equal,done.verification)
      total+=done.changed
      packets+=n
      receipts.push({stop,ref:done.ref,changes})
    }
    proof.pass('verified station',receipts.length,packets,total)
  }
  assert.equal(total,draft.changed)
  // Capture overlapping quadrants from this reader alone, including
  // all the unauthored air. Every seam must agree. Oldest sample wins.
  function stations(from,spacing){
    const [a,,b]=post(from)
    const dx=Math.sign(a-x),dz=Math.sign(b-z)
    return [[dx,dz],[dx,-dz],[-dx,-dz],[-dx,dz]].map(([i,j])=>({
      at:ground(i*spacing,j*spacing),
      tile:{origin:[x+Math.min(i*78,0),y+3,z+Math.min(j*78,0)],size:[79,45,79]}
    }))
  }
  async function surveyAll(from,design){
    let previous
    const quadrants=[]
    for(const {at,tile} of stations(from,39)){
      if(previous){
        const half=at.map((v,k)=>(v+previous.at[k])/2)
        await travel(reader,half,at)
      }
      const sample=await call('survey',{player:reader,scene:true,...tile,
        ref:previous?.ref,waitMs:9500,format:'brief'})
      verify(!sample.timedOut&&sample.source==='client',sample)
      quadrants.push(sample.known)
      previous={ref:sample.ref,at}
    }
    const proof=await call('compare',{player,ref:design,reader,against:previous.ref,limit:2})
    verify(proof.equal&&proof.independentReader&&proof.backendConfirmed&&proof.compared===cells,proof)
    return {ref:previous.ref,quadrants}
  }
  const audit=await surveyAll(second,ref)
  // Camera names belong to the author. Resolve into world coordinates
  // for the other client. Do not copy pixels or geometry.
  const actual=await call('view',{player:reader,ref:audit.ref,mode:'camera',width:224,contrast:true,
    shots:['south.inbound','west.plaza','lantern','outlook'].map(k=>marks[k]),
    coverage:['south.envelope','hall.cupola'].map(k=>marks[k])})
  assert.deepEqual(actual.render.shots,view)
  proof.pass('independent scene, same visibility, colours and silhouette metrics',audit.quadrants)
  // Match every accumulated sight count and each representative view,
  // using the surveyed geometry alone for the second player.
  const review={from:'hall.dial',to:'south.berth',lookAt:'south.light'}
  const lamp=marks[review.lookAt]
  const projected=await call('view',{player,ref,mode:'camera',walk:review,blockers:2,uncover:{max:4},coverage:[review.lookAt]})
  const recorded=await call('view',{player:reader,ref:audit.ref,mode:'camera',blockers:2,uncover:{max:4},coverage:[[lamp,lamp]],
    walk:{from:marks[review.from],to:marks[review.to],lookAt:lamp.map(v=>v+.5)}})
  const journey=projected.render.walk
  assert.deepEqual(recorded.render.walk,journey)
  assert.deepEqual(recorded.render.uncover,projected.render.uncover)
  assert.equal(recorded.render.uncover.gain.length,journey.frames)
  assert.deepEqual(recorded.render.shots,projected.render.shots)
  assert.equal(journey.frames,59)
  assert.equal(journey.ticks,paths.paths[0].ticks)
  assert(journey.visible>0&&journey.hidden>0)
  assert.equal(journey.unknownPixels,0)
  proof.pass('approach visible, hidden, sampled pixels',journey.visible,journey.hidden,journey.sampledPixels)
  // Work from two fresh, independent client crops. Neither player
  // needs the original geometry to pick out a partial repaint.
  await steps([walk(player,ground(6,48),'ship'),walk(reader,ground(-12,39),'ship')])
  // Enclose the eyes AND the subject. Cropping away foreground on
  // the bridge changes visibility even if the entire ship is loaded.
  const crop={origin:[x-16,y+18,z+22],size:[33,26,76]}
  const sample=async player=>{
    const scan=await call('survey',{player,...crop,waitMs:9500,format:'brief'})
    verify(!scan.unknown&&!scan.timedOut&&scan.source==='client',scan)
    return scan.ref
  }
  const [built,seen]=await Promise.all(crew.map(sample))
  const {extract,...lens}=livery(marks)
  const rear=lens.shots[2]
  const probes=[[0,0,0],[12,0,-9],[-12,0,-9],[11.3,-1.5,-8],[11,4,-8],
    [-11.25,-1.5,-9],[-10,1.5,-8],[-12,-1.5,-9]].map(delta=>({
      ...rear,eye:rear.eye.map((v,i)=>v+delta[i])
    }))
  const recolor=async (request,expected)=>{
    const query=await call('view',{player,ref:built,...request})
    assert.equal(query.render.eyeOutside,undefined)
    const picked=query.render.extract
    assert.equal(picked.protectFromOutside,undefined)
    verify(picked.ref&&picked.cells===expected&&!picked.unknownPixels,picked)
    const template={ref:picked.ref,at:picked.origin,replace:[['red_wool','gold_block']]}
    const paint=await call('model',{player,live:true,template,summary:true})
    assert.equal(paint.plan.targeted,picked.cells)
    const done=await call('construct',{player,op:'revise',reader,ref:paint.ref,strict:true,waitMs:5500,
      deltaSha256:paint.plan.deltaSha256})
    verify(done.effect.status==='serverObserved'&&done.verification.equal&&done.changed===picked.cells,done)
    const painted=await sample(reader)
    const diff=await call('compare',{player:reader,ref:seen,against:painted,limit:1})
    assert.equal(diff.changed,picked.cells)
    const changes=async (shots,width)=>{
      const {render}=await call('view',{player:reader,ref:painted,before:seen,...lens,shots,width})
      assert(render.shots.every(s=>s.delta.gained+s.delta.lost+s.delta.uncertain===0))
      return render.shots.map(s=>s.delta.replaced)
    }
    const pixels=await changes(lens.shots,240)
    assert.equal(pixels[0]+pixels[1],picked.pixels)
    const reverse=await changes(probes,384)
    assert.equal(reverse[0],0)
    const undo=await call('construct',{player,op:'undo',strict:true,ref:paint.ref})
    assert(undo.synced&&undo.changed===picked.cells)
    verify((await call('compare',{player:reader,ref:seen,waitMs:5500,limit:1})).equal,'reader still sees new finish')
    return {picked,pixels,reverse}
  }
  const {picked,pixels,reverse}=await recolor({...lens,extract},91)
  assert.equal(picked.excludedCells,30)
  assert.equal(picked.unprovenCells,3)
  assert.deepEqual(pixels,[1635,3249,0])
  assert(reverse.some(p=>p>0))
  proof.pass('painted from two cameras, protected reverse, independent undo',picked.cells,picked.excludedCells,pixels)
  const deck=await recolor(deckLivery(marks),84)
  assert.equal(deck.picked.unprovenCells,40)
  assert.deepEqual(deck.pixels,[1500,3003,0])
  assert(deck.reverse.every(p=>p===0))
  proof.pass('protected eye region, changed cells, approach, reverse control, protected',deck.picked.cells,
    deck.pixels,reverse,deck.reverse)
  // A temporary flight of stairs gives survival access without a
  // teleport. The promenade itself still belongs to the reviewed design.
  await travel(player,ground(0,39),ground(0,74),ground(0,94))
  const ramp=await call('model',{player,live:true,origin:ground(0,76),size:[1,18,18],waitMs:4500,
    summary:true,pieces:Array.from({length:18},(_,i)=>({from:[0,i,17-i],block:'stone_brick_stairs[facing=north]'}))})
  assert.equal(ramp.plan.diff.missing,18)
  const raised=await call('construct',{player,op:'apply',ref:ramp.ref,strict:true,deltaSha256:ramp.plan.deltaSha256})
  assert(raised.synced&&raised.changed===18)
  await travel(player,high(0,75),...paths.paths[0].via.toReversed(),marks['hall.dial'])
  const checkLocation=async at=>{
    const location=await pose(player)
    assert(Math.hypot(...centre(at).map((v,k)=>v-location.server[k]))<.05)
    assert(location.distance<.05)
  }
  await checkLocation(marks['hall.dial'])
  for(const name of departures.slice(1)){
    const {via}=paths.paths[departures.indexOf(name)]
    await travel(player,...via)
    await checkLocation(marks[name])
    await travel(player,...via.slice(0,-1).reverse(),marks['hall.dial'])
    proof.pass('walked both ways',name)
  }
  await travel(player,...paths.paths[0].via,high(0,75),ground(0,94))
  await checkLocation(ground(0,94))
  const undo=async (ref,n)=>{
    const edit=await call('construct',{player,ref,op:'undo',strict:true,batch:true})
    assert.equal(edit.changed,n)
    assert(edit.synced)
  }
  await undo(ramp.ref,18)
  await travel(player,ground(0,66),second.at)
  for(const stop of [second,first]){
    if(stop===first)await travel(player,via,first.at)
    for(const entry of receipts.filter(r=>r.stop===stop).reverse())await undo(entry.ref,entry.changes)
  }
  const empty=await call('survey',{player,scene:{fill:'air'},origin,size,format:'brief'})
  // Repeat with one ordinary walking scenario. The closer stations
  // keep six verified legs and four independent reads within 60 s.
  const stops=stations(first,30)
  const start=stops[0].at
  await travel(reader,[start[0],y,z],start)
  const check=[]
  for(const [i,{at,tile}] of stops.entries()){
    if(i){
      const half=at.map((v,k)=>(v+stops[i-1].at[k])/2)
      check.push({player:reader,route:{via:[half,at],source:'paper'},timeoutMs:8500})
    }
    check.push({player:reader,capture:tile,timeoutMs:9500})
  }
  const trip=await call('scenario',{steps:check,summary:true})
  verify(trip.completed===10&&trip.counts.serverObserved===6&&!trip.unconfirmed,trip)
  const scene=trip.scenes[reader]
  assert.deepEqual(scene.steps,[0,3,6,9])
  assert.equal(scene.known,cells)
  assert.equal(scene.unknown,0)
  assert.equal(scene.atomic,false)
  const restored=await call('compare',{player,ref:empty.ref,reader,against:scene.ref,limit:2})
  verify(restored.equal&&restored.independentReader&&restored.backendConfirmed&&restored.compared===cells,restored)
  proof.pass('four overlapping captures and six verified walking legs in one call',trip.completed,scene.known)
  const after=await Promise.all(crew.map(stats))
  const corrections=after.map((v,k)=>v.corrections-before[k].corrections)
  assert.deepEqual(corrections,[0,0])
  proof.pass('restored entire air volume, no movement corrections',cells,corrections)
}finally{
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
proof.finish()
