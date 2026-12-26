// Public, offline checks. Run with only Node. No Paper, SDK, jar or private
// recordings required. This is a consistency check, not a live replay.
import {readFileSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {lane,rotate} from './lanes.mjs'
import {schedule} from './prototypes/schedule.mjs'
const dir=dirname(fileURLToPath(import.meta.url))
const cache=process.argv.includes('--local')?join(dir,'../../runtime/asterfall/evidence'):join(dir,'evidence')
const read=name=>JSON.parse(readFileSync(join(cache,name+'.json'),'utf8'))
const {builds,arena,design,environment,experiments,readback,scene,stairs,failures,play}=read('study')
const pairs=read('pairs')
const sum=vs=>vs.reduce((s,n)=>s+n,0)
const q=(xs,p)=>xs.toSorted((a,b)=>a-b)[Math.ceil(p*xs.length)-1]
for(const [name,series] of Object.entries(pairs)){
  const [a,b]=Object.keys(experiments[name])
  assert.deepEqual(series.map(x=>x.kind),Array.from({length:10},()=>[a,b,b,a]).flat())
  for(const kind of [a,b]){
    const summary=experiments[name][kind],rows=series.filter(s=>s.kind===kind)
    assert.equal(rows.length,20)
    assert.equal(summary.n,20)
    for(const entry of rows){
      entry.totalT=entry.argT+entry.bodyT
      assert(Object.entries(entry).every(([k,v])=>k==='kind'||(Number.isSafeInteger(v)&&v>0)))
    }
    for(const k of Object.keys(rows[0]).filter(k=>k!=='kind'))
      assert.deepEqual([.5,.95].map(p=>q(rows.map(r=>r[k]),p)),summary[k],name+' '+kind+' '+k)
  }
}
assert.equal(arena.volume,arena.size.reduce((n,d)=>n*d))
assert.equal(arena.volume,2588119)
assert.equal(arena.blocks,sum(arena.parts.map(p=>p.blocks)))
assert(arena.parts.length===9&&arena.parts.every(p=>p.detached===0))
const teams=['red','blue','yellow','lime']
for(const name of new Set(arena.routes.map(v=>v.name))){
  const r=arena.routes.filter(v=>v.name===name)
  assert.deepEqual(r.map(v=>v.team),teams)
  assert(r.every(v=>v.steps===r[0].steps&&v.blocks===r[0].blocks))
}
const spans=new Set()
for(let i=0;i<8;i++){
  let previous=rotate(i,lane(i,0))
  for(let n=1;n<=(i<4?24:26);n++){
    const [x,z]=rotate(i,lane(i,n))
    assert.equal(Math.abs(previous[0]-x)+Math.abs(previous[1]-z),1)
    spans.add([x,z].join())
    previous=[x,z]
  }
}
assert.equal(spans.size,200)
for(const v of Object.values(builds)){
  assert.equal(v.variant,'stock')
  assert(v.serverBeforeRestart&&v.serverAfterRestart)
  assert.equal(v.all.calls,sum(Object.values(v.phases)))
  assert.equal(v.core.calls,sum(Object.values(v.toolCalls)))
  assert.equal(v.edits,v.toolCalls.construct)
  assert.equal(v.core.errors,0)
  assert(v.core.us>v.serverUs)
}
for(const v of [builds.build3,builds.boxes1,builds.ribbons1]){
  assert.equal(v.map,builds.build3.map)
  assert.equal(v.total,readback.atlas1.blocks)
}
assert.equal(builds.final2.total,arena.blocks)
for(const proof of Object.values(readback)){
  assert.equal(proof.known,arena.volume)
  assert.equal(proof.differences,0)
  assert.equal(proof.geometryOnly.calls,proof.boxes+proof.exports)
}
assert.equal(readback.atlas2.digest,arena.schematic)
for(const k of ['atlas3','atlas4','aftergame']){
  assert.equal(readback[k].digest,arena.schematic)
  assert.equal(readback[k].blocks,arena.blocks)
}
assert.equal(readback.aftergame.variant,'stock')
const ship=arena.playable
assert.equal(builds.play1.map,ship.sha)
assert.equal(builds.final2.map,arena.sha)
assert.notEqual(ship.schematic,arena.schematic)
assert.equal(ship.changes.length,44)
assert.equal(new Set(ship.changes.map(c=>c.at.join())).size,44)
assert(ship.changes.every(c=>c.from!=='air'&&c.to!=='air'&&c.from!==c.to))
for(const name of ['blocks','states','materials','size','volume','routes'])assert.deepEqual(ship[name],arena[name])
for(const run of [readback.atlas5,readback.playproof,readback.orderproof,readback.instanceproof1,readback.instanceproof2,readback.instanceproof4]){
  assert.equal(run.variant,'stock')
  assert.equal(run.blocks,ship.blocks)
  assert.equal(run.digest,ship.schematic)
}
for(const trial of [builds.order1,builds.order2]){
  assert.equal(trial.map,ship.sha)
  assert.equal(trial.core.calls,builds.play1.core.calls)
  assert.equal(trial.phases.support,54)
  assert.equal(trial.stages.length,27)
  const done=new Set(),pending=new Map()
  for(const s of trial.stages){
    assert(!done.has(s.name))
    done.add(s.name)
    pending.delete(s.name)
    for(const [name,n]of s.requires)if(!done.has(name))pending.set(name,(pending.get(name)??0)+n)
    assert.equal(s.missing,sum([...pending.values()]))
    assert.equal(s.observed,s.missing)
  }
  assert.equal(pending.size,0)
  assert.equal(trial.stages.at(-1).count,ship.blocks)
}
assert.deepEqual(...[builds.order1,builds.order2].map(b=>b.stages.map(s=>s.name).sort()))
assert.equal(sum(builds.order1.stages.map(t=>t.observed)),270)
assert.equal(builds.order1.stages.filter(t=>t.observed).length,11)
assert.equal(sum(builds.order2.stages.map(t=>t.observed)),0)
assert.equal(scene.after.alias,arena.schematic)
assert.equal(scene.join.retained+scene.join.added+scene.join.empty,scene.join.pixels)
assert.equal(scene.join.pixels,scene.after.matching)
assert.equal(scene.before.matching+scene.before.differences.length,scene.join.pixels)
assert.equal(scene.after.executable,environment.binaries.combined)
const {orientation:ori,reuse,instances}=design
assert.equal(ori.allowed,19474)
assert.equal(ori.operations.length,8)
assert.equal(ori.collision.cases.length,8)
for(const [i,op] of ori.operations.entries()){
  const counts=ori.collision.cases[i]
  for(const cells of [op,counts.paper,counts.js])assert.equal(sum(Object.values(cells)),ori.allowed)
  assert.equal(ori.collision.covered[i],counts.js.same)
  assert(ori.collision.covered[i]>=ori.lookup.accepted)
}
assert.equal(ori.lookup.accepted+ori.lookup.rejected,ori.allowed)
assert.equal(ori.lookup.accepted,19318)
assert.equal(ori.operations[4].different,2446)
assert.equal(ori.collision.cases[4].paper.different,2515)
assert.equal(ori.collision.cases[4].js.different,75)
assert.equal(ori.laws.compound,1564)
assert.equal(ori.arena.sha,ship.schematic)
for(const source of [ori.gate,ori.arena]){
  assert.equal(source.excluded,0)
  assert(source.operations.every(t=>t.same===source.blocks&&t.different+t.refused===0))
}
for(const [kind,v] of Object.entries(reuse)){
  assert.equal(v.kind,kind)
  assert.equal(v.source,ori.gate.sha)
  assert.equal(v.blocks*4,v.proof.blocks)
  assert.equal(v.proof.known,45*14*45)
  assert.equal(v.proof.unknown+v.proof.differences,0)
  assert.equal(v.proof.schematic,reuse.full.proof.schematic)
  assert.equal(v.placed.length,4)
  assert(v.placed.every(t=>t.changed===v.blocks&&t.verified===v.blocks&&t.effect==='serverObserved'))
  assert(v.variants.every(t=>t.diff===0&&t.blocks===v.blocks))
  const extras=kind==='mixed'?[v.models.import,...v.variants.filter(t=>t.id.startsWith('turn')).flatMap(t=>[v.models[t.id],t.exportCost])]:[]
  for(const k of ['argT','bodyT','mediaB'])assert.equal(v.workflow[k],v.build[k]+sum(extras.map(r=>r[k]??0)))
  assert.equal(v.workflow.calls,v.build.calls+extras.length)
}
assert.deepEqual(reuse.mixed.copy.drift,[6,0,2])
assert.equal(reuse.mixed.copy.autoLinks.length,4)
assert.equal(reuse.mixed.copy.naiveBlocks,312)
assert.equal(reuse.mixed.copy.fullDiff,0)
assert.equal(reuse.mixed.variants.length,8)
assert.equal(reuse.template.variants.length,4)
assert.equal(reuse.template.guards.length,9)
assert.deepEqual([reuse.full,reuse.mixed,reuse.template].map(v=>v.workflow.calls),[12,25,13])
const gap=design.journalGap
assert(gap.checkedAfterStop&&gap.stage===4&&gap.done===3)
assert.deepEqual(gap.plan,instances.planned.plan)
assert.deepEqual(gap.confirmed,instances.planned.placements.slice(0,4).map(p=>p.verified))
assert.deepEqual(gap.stages,gap.confirmed.map((n,i)=>[sum(gap.confirmed.slice(0,i+1)),0]))
assert.equal(gap.steps[0].effect,'observed')
assert.equal(gap.steps[1].tool,'logs')
assert.equal(instances.files.files,builds.order2.tiles)
assert.deepEqual(instances.files.build,builds.order2.core)
for(const [kind,v]of Object.entries(instances)){
  assert.equal(v.withTravel.calls,v.build.calls+v.station)
  if(kind==='files')continue
  assert(v.serverBeforeRestart&&v.serverAfterRestart&&v.ok)
  assert.equal(v.variant,'template')
  assert.equal(v.map,ship.sha)
  assert.equal(v.all.errors,v.misses)
  assert.equal(v.placements.length,27)
  assert.equal(new Set(v.placements.map(p=>p.id)).size,9)
  assert.equal(new Set(v.placements.map(p=>p.tile)).size,v.files)
  assert.equal(v.files,12)
  assert.equal(v.build.calls,sum(Object.values(v.toolCalls)))
  // Reconstruct source residency independently from the observed order.
  const lru=[],unique=new Set()
  let previous,stops=0,reloads=0
  for(const p of v.placements){
    if(previous!==p.id)stops++
    previous=p.id
    if(p.id==='sol')continue
    const slot=lru.indexOf(p.tile)
    if(slot!==-1)lru.splice(slot,1)
    else if(unique.has(p.tile))reloads++
    unique.add(p.tile)
    lru.push(p.tile,null,null)
    if(lru.length>8)lru.splice(0,lru.length-8)
  }
  assert.equal(stops,v.station)
  assert.equal(reloads,v.misses)
  assert.equal(unique.size+reloads,v.loads)
  if(kind==='planned'){
    const {path,...metrics}=schedule()
    assert.deepEqual(v.plan,{...metrics,order:path})
    assert.equal(v.loads,v.plan.loads+1)
    assert.equal(v.station,v.plan.trips+5)
    assert.equal(v.misses,0)
  }
  assert.equal(v.toolCalls.construct,27)
  assert.equal(v.toolCalls.model,20+v.misses)
  assert.equal(v.toolCalls.schematic,v.loads+7)
  assert(v.placements.every(p=>p.confirmed===p.verified&&p.effect==='serverObserved'&&p.unsupported===0))
  assert.equal(sum(v.placements.map(p=>p.verified)),ship.blocks)
  assert.equal(sum(v.placements.map(p=>p.changed)),design.delta.instancing.overrides)
}

const d=design.delta
assert.equal(d.total,sum(Object.values(d.groups).map(v=>v.changed+v.added+v.removed)))
assert.equal(d.second-d.first,sum(Object.values(d.groups).map(v=>v.added-v.removed)))
assert.equal(d.forward.hash,d.partial.hash)
assert.equal(d.forward.hash,d.replay.hash)
assert.equal(d.replay.committed,0)
assert(d.guards.every(t=>t.committed===0))
const live=design.layers
assert(live.ok&&live.eviction.undo==='STALE_REGION')
assert.equal(live.base+live.blocks.A,d.first)
assert.equal(live.base+live.blocks.B,d.second)
assert.equal(live.changes.length,7)
assert.equal(live.first,d.total)
for(const v of live.cycles){
  assert.equal(sum(v.work.map(t=>t.erased)),live.blocks[v.from])
  assert.equal(sum(v.work.map(t=>t.placed)),live.blocks[v.to])
  assert.equal(v.againstFinal,v.to==='B'?0:d.total)
  assert(v.work.every(t=>t.airTicks>0))
}
for(const [kind,run] of Object.entries(design.owned)){
  assert(run.ok&&run.newMarker&&run.builders===1)
  assert.equal(run.first,d.first)
  assert.equal(run.executable,environment.binaries[run.variant])
  assert.equal(run.guards.mixed,'NOT_OWNED')
  assert.equal(run.guards.lostOwner,'NOT_OWNED')
  assert.equal(run.guards.pressure,'STALE_REGION')
  assert(run.guards.replayed)
  assert.deepEqual(run.guards.unchanged,['stone','gold_block'])
  for(const name of ['repeat','apply','stale'])assert.equal(run.guards[name],'STALE_EDIT')
  if(run.checkHash)assert(run.guards.wrongBefore)
  assert.deepEqual(run.cycles.map(c=>c.tag),['revise','revert','repeat'])
  for(const c of run.cycles){
    assert.equal(c.targets,d.total)
    assert.equal(c.againstFinal,c.tag==='revert'?d.total:0)
    assert.equal(c.add+c.restoreAir,d.second-d.first)
    assert.equal(c.edits,c.phases.construct)
    assert.equal(sum(Object.values(c.phases)),c.measured.calls)
    assert.equal(c.total.errors,0)
    for(const k of ['calls','argT','bodyT','us','inB','outB'])
      assert.equal(c.total[k],c.measured[k]+c.review[k])
    if(run.checkHash)assert.equal(c.hashes,c.edits)
    assert.equal(c.review.calls===0,!!run.fast)
    if(kind==='draft')assert(c.preparedBytes>0)
  }
}
assert.deepEqual(['verbose','compact','draft'].map(k=>design.owned[k].cycles[0].total.calls),[77,37,35])
const retry=design.resume
assert(retry.ok&&retry.newMarker&&retry.guards.wrongBefore)
assert.equal(retry.first,d.first)
assert.equal(retry.variant,'digest')
assert.equal(retry.executable,environment.binaries.digest)
assert.equal(retry.guards.lostOwner,'NOT_OWNED')
assert.deepEqual(retry.interruption.map(s=>[s.tag,s.done,s.skipped,s.writes,s.conflict]),[
  ['partial',2049,0,5,false],['foreign',0,2049,0,true],['continue',1002,2049,2,false],['settled',0,d.total,0,false]
])
assert.equal(retry.interruption[1].stoppedAt,'lime')
for(const s of retry.interruption){
  assert.equal(s.done,s.verified)
  assert.equal(s.tools.construct??0,s.writes)
  assert.equal(s.measured.calls,sum(Object.values(s.tools)))
  assert.equal(s.measured.errors,0)
}
assert.equal(scene.sight.executable,environment.binaries.sight)
assert.equal(scene.sight.frames.length,28)
for(const r of scene.sight.frames)assert.equal(r.surface+r.noHitInVolume,scene.join.pixels)
assert.equal(scene.sight.near.surface,scene.join.retained)
assert.equal(scene.sight.metrics.mediaB,0)
for(const [v,binary] of [[scene.pendant,'sight'],[scene.pendantFine,'fine']]){
  assert.equal(v.executable,environment.binaries[binary])
  assert(v.ok&&v.variants.slice(1).every(t=>t.geometry==='serverObserved'&&t.undo==='serverObserved'))
  assert.deepEqual(v.variants.map(s=>s.targets??0),[0,7,21])
  const [base,single,jewel]=v.variants
  for(const [i,view] of base.frames.entries()){
    const s=single.frames[i],j=jewel.frames[i]
    assert.equal(view.id,s.id)
    assert.equal(view.id,j.id)
    assert.equal(view.well,j.well)
    assert.equal(view.well,s.well)
    assert(view.gem===0&&s.gem>0&&j.gem>s.gem)
  }
  const upper=v.variants.map(t=>t.frames.find(f=>f.id==='near').upper)
  assert(upper[0]>upper[1]&&upper[1]>upper[2])
}
assert.equal(scene.pendantFine.variants[1].frames[0].gem,155)
assert.equal(scene.pendant.variants[1].frames[0].gem,336)
assert.equal(scene.fineTables.tables,scene.fineTables.detail.length)
assert.equal(scene.fineTables.totalStates,sum(scene.fineTables.detail.map(v=>v.states)))
assert.equal(scene.fineTables.newStates,535)
assert.equal(scene.fineTables.bytesNew-scene.fineTables.bytesOld,1734)
assert.equal(experiments.primed.files.calls[0],scene.join.contributing)
assert.equal(experiments.camera.files.calls[0],2*scene.join.tiles)
assert.equal(scene.fineTables.newStates,sum(scene.fineTables.detail.map(v=>v.newStates)))
assert.equal(stairs.baseline.passed,0)
assert.equal(stairs.candidate.passed,4)
assert.equal(stairs.candidate.corrections,0)
assert.equal(stairs.fine.passed,4)
assert.equal(stairs.fine.corrections,0)
assert.equal(stairs.fine.legs.filter(t=>t.effect==='serverObserved'&&t.ok).length,8)
assert.equal(failures.emptyInventory[0].after.errors,2)
assert.equal(failures.emptyInventory[1].after.errors,0)
assert(failures.causes.length===2&&failures.causes.every(v=>v.includes('entity_position_sync')))
for(const crew of [play.crew2,play.crew3,play.siege2,play.siege3]){
  assert.equal(crew.placed,spans.size)
  assert.equal(crew.bridge.confirmed,300)
  assert.equal(crew.bridge.calls,13)
  assert(crew.guarded&&crew.vault.replayed&&crew.protected===4)
  assert.equal(crew.vault.giver+crew.vault.receiver,sum(crew.vault.after))
}
assert(play.siege2.restored&&play.siege2.breaches===4&&play.siege2.out===7)
assert.equal(play.siege2.lethal,play.siege2.out)
assert(play.siege3.restored&&play.siege3.breaches===4&&play.siege3.out===7)
assert.equal(play.siege3.lethal,play.siege3.out)
assert.equal(play.siege3.variant,'combined')
const surfaces=play.surfaces
assert.equal(surfaces.lostQuantity.error,'TIMEOUT')
assert.equal(surfaces.lostScope.error,'MENU_EXPECTATION_REQUIRED')
for(const s of [surfaces.baseline,surfaces.aim]){
  assert(s.ok&&s.bought&&s.stops.length===24)
  assert.equal(s.stops.filter(t=>t.blocked).length,4)
  assert.equal(s.opened,s.stops.filter(t=>t.menu==='observed'&&t.lore).length)
  assert.equal(s.same,s.stops.filter(t=>t.menu&&t.aimed===t.packet).length)
  for(const t of s.stops){
    if(t.blocked)assert.deepEqual(t.seen,[t.at[0],t.at[1]+1,t.at[2]])
    else assert.deepEqual(t.seen,t.at)
    if(!t.menu)continue
    assert.equal(t.errorMilli,Math.max(...t.sent.map((n,i)=>Math.abs(n-t.hit[i]))))
  }
  assert.equal(s.matching,s.stops.filter(t=>t.menu&&t.errorMilli<=1).length)
}
assert.equal(surfaces.baseline.same,8)
assert.equal(surfaces.baseline.matching,0)
assert.equal(surfaces.aim.same,24)
assert.equal(surfaces.aim.matching,24)
for(const v of surfaces.aim.stops.filter(t=>t.blocked)){
  assert.equal(v.refused,'NO_CLEAR_HIT')
  assert.deepEqual(v.corrected,v.at)
}
for(const v of surfaces.aim.threshold)assert(v.have>4&&v.minimum===v.have&&v.exact==='TIMEOUT')
const contact=play.contact
assert(contact.attacks.every(t=>t.effect==='unconfirmed'))
assert.equal(contact.impulses.length,sum(contact.events))
assert.equal(contact.impulses.length,contact.attacks.filter(a=>a.hp1<a.hp0).length)
assert.equal(new Set(contact.attacks.filter(a=>a.mode==='SURVIVAL').map(v=>v.pose.join())).size,1)
assert(play.charge.ok&&play.charge.seen&&play.charge.targets===1&&play.charge.remaining===0)
assert.deepEqual(play.charge.blast.blocks,['glass','air','air','red_bed','red_bed','smooth_sandstone','red_wool'])
assert.deepEqual(play.charge.reset.blocks,play.charge.original.blocks)
assert(play.clock.autoBed[0]<14400&&play.clock.autoBed[1]>=14400)
assert(play.clock.bonus&&play.clock.grace&&play.clock.result.includes('draw'))
assert(play.boot.boots[0].guard&&play.boot.boots.slice(1).every(run=>run.ready&&run.started&&run.clean))
assert(play.install.boots[0].guard&&play.install.boots.slice(1).every(run=>run.ready&&run.started&&run.clean))
const {review,play:patched}=play.support
for(const [v,geometry]of [[review,arena],[patched,ship]]){
  assert.equal(v.blueprint,geometry.sha)
  assert.equal(v.different,0)
  assert.equal(v.checked,geometry.blocks)
  assert.equal(v.unsupported,v.points.length)
  assert.equal(v.unsupported,sum(v.groups.map(g=>g.count)))
  assert.equal(v.effects.length,4)
  assert(v.effects.every(e=>e==='serverObserved'))
  assert.equal(v.changes,v.samples.filter(s=>s.before[0]!==s.after[0]).length)
  for(const s of v.samples)assert.deepEqual([s.before[1],s.built[1],s.after[1]],['air','red_wool','air'])
  const c=v.classifier
  assert.equal(c.total,sum(Object.values(c.types)))
  assert.equal(c.server,v.unsupported)
  assert.equal(c.joined.caught,v.unsupported)
  assert.equal(c.joined.falseAlert+c.joined.unknown,0)
  for(const name of ['touch','axis','single','progress','naive','capture','joined']){
    const r=c[name]
    assert.equal(r.caught+r.missed+r.unseenBad,v.unsupported)
    assert.equal(r.clear+r.caught+r.missed+r.falseAlert+r.unknown,c.total)
  }
}
assert.equal(review.unsupported,40)
assert.equal(review.classifier.touch.missed,40)
assert.equal(review.classifier.axis.caught,16)
assert.equal(review.classifier.single.unknown,270)
assert.equal(review.classifier.naive.falseAlert,266)
assert.equal(review.changes,2)
assert(review.final.includes('mismatch=2 '))
assert.equal(patched.unsupported+patched.changes,0)
assert(patched.final.endsWith('mismatch=0'))
assert.equal(patched.classifier.naive.falseAlert,270)
for(const s of review.samples)assert(review.points.some(t=>t.join()===s.subject.join()))
assert(play.drift[0].some(v=>!v.ok&&v.fades>0))
assert(play.drift[1].every(v=>v.ok&&v.fades===0))
const f=join(dir,'dist','Asterfall-26.3.schem')
if(existsSync(f))assert.equal(createHash('sha256').update(readFileSync(f)).digest('hex'),ship.schematic)
console.log('PASS 120 ABBA observations, 9 islands, 200 bridge blocks, full readback, 19,474 transforms x 8, templates, revisions, cameras and match evidence')
