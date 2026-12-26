// Recompute the field comparison using only checked-in aggregates. No
// credentials, server, private run directories, installed npm packages or CLI.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'

const read=name=>readFileSync(new URL('../../docs/'+name,import.meta.url))
const {binaries,reports,tables}=JSON.parse(read('evidence/field-trials.json'))
const matrix=JSON.parse(read('evidence/studio-matrix.json'))
const current=matrix.binary
const binary=id=>{
  assert(Number.isSafeInteger(id)&&id>=0&&id<binaries.length)
  return binaries[id]
}
const select=task=>reports.filter(t=>t.task===task&&binary(t.binary)===current)
const one=task=>{
  const rows=select(task)
  assert.equal(rows.length,1,task)
  return rows[0]
}
const sum=xs=>xs.reduce((a,b)=>a+b,0)
const median=xs=>{
  assert(xs.length&&xs.every(x=>Number.isFinite(x)&&x>=0))
  return xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length/2)-1]
}
const cost=t=>{
  assert.equal(t.total,t.input+t.result)
  return [t.calls,t.total]
}

assert.equal(new Set(binaries).size,binaries.length)
for(const hash of binaries)assert.match(hash,/^[0-9a-f]{64}$/)
assert.equal(matrix.games.length,21)
assert.deepEqual(matrix.games.map(g=>g.version).sort(),matrix.terrain.map(g=>g.version).sort())
assert(matrix.games.every(g=>g.inventoryErrors===0))
const states=sum(matrix.terrain.map(t=>t.cells))
console.log('Java releases, saved states, gameplay checks',matrix.games.length,states,sum(matrix.games.map(g=>g.passed.length)))
assert.equal(tables.length,13)
console.log('Table bytes before and after',...[0,1].map(i=>sum(tables.map(t=>t.raw[i]))))

const volume=181*79*181
const study=one('analysis')
assert.deepEqual([study.compared,study.changed,study.unknown],[volume,3051,0])
for(const part of ['crop','scene']){
  const png=read('assets/studio/north-'+part+'.png')
  assert.equal(createHash('sha256').update(png).digest('hex'),study.extent[part])
}
const instances=one('instances')
assert.deepEqual([instances.cells,instances.hits,instances.changed,instances.preserved],[volume,20,12644,1348])
const counter=one('counter')
assert.deepEqual([counter.verified,counter.hits,counter.obstructions],[volume,24,4])
const emblem=one('insignia')
assert.equal(emblem.cells,225)
console.log('Crest cells, [calls, tokens] by rectangles and polygon',emblem.cells,cost(emblem.costs.rectangles),cost(emblem.costs.polygon))
const port=one('silkport')
assert.equal(port.verified,1109205)
assert.equal(port.selection.cells,91)
assert.deepEqual(port.deck.reverse,Array(8).fill(0))
const builds=['layers','templates','whole'].flatMap(select)
assert.equal(builds.length,7)
assert(builds.every(b=>b.verified===volume&&b.total===82088))
const sign=builds.find(b=>b.sign)
assert.equal(sign.export.cells,volume)
assert.deepEqual([sign.sign.before,sign.sign.after,sign.sign.gain,sign.sign.changed,sign.sign.restored],
  [[2,5926],[19,5926],17,4,4])
const revisions=select('revisions').filter(b=>b.cycles)
assert.equal(revisions.length,2)
for(const r of revisions){
  const {already,pending,conflict,disputed,unknown}=r.progress
  assert.equal(conflict+disputed+unknown,0)
  assert.equal(r.verified,volume)
  // Progress describes the completed revision. Only the cycle records
  // distinguish work done before and after the interruption.
  assert.deepEqual([already,pending],[study.changed,0])
  const [first,resumed,back,forward]=r.cycles
  assert.equal(r.cycles.length,4)
  assert(first.changed>0&&resumed.changed>0)
  assert.equal(first.changed+resumed.changed,study.changed)
  assert.deepEqual(r.cycles.map(t=>t.already),[0,first.changed,0,0])
  assert.deepEqual([back.changed,forward.changed],[study.changed,study.changed])
  console.log('Revision',r.verification,'[calls, tokens]',r.cycles.map(t=>cost(t.work)))
}
const parties=select('integrated')
assert.equal(new Set(parties.map(p=>p.arena)).size,1)
assert.equal(parties.length,8)
for(const variant of ['separate','full-markers','grouped','integrated']){
  const matches=parties.filter(p=>p.variant===variant)
  assert.equal(matches.length,2)
  for(const p of matches){
    const c=p.checks
    assert.deepEqual([c.verified,c.placed,c.steps,c.eliminated,p.overall.errors],[volume,200,400,7,2])
    assert.deepEqual([c.checkedArmour,c.breaches,c.attacks,c.moved],[16,4,70,63])
    assert.equal(c.guardedCalls,variant==='integrated'?84:0)
  }
  console.log('Eight players',variant,'[calls, tokens]',matches.map(p=>cost(p.overall)))
}
const originals=one('originals')
assert.deepEqual([originals.probes,originals.inventoryErrors,originals.toolDenied,originals.unchangedNonAir],
  [25,0,2,82088])
assert(originals.reconnected&&originals.draw&&originals.grace&&originals.tntReset)
assert.deepEqual(originals.changes.map(t=>t.mode),['SURVIVAL','SPECTATOR','ADVENTURE'])
const [start,draw,reset]=originals.changes.map(t=>t.tick)
const [present,absent]=originals.bedInterval
assert(start<=present&&present<absent&&absent<draw&&draw<reset)
console.log('Last bed, first absence, spectator, reset (ticks)',present,absent,draw,reset)
const poses=select('motion').flatMap(t=>t.poses)
assert.equal(poses.length,24)
assert(poses.every(t=>t.points===t.matched&&t.observed<1e-5))
console.log('Motion samples, matched at tick resolution, matched in full',...['points','once','matched'].map(key=>sum(poses.map(t=>t[key]))))

const departures=reports.filter(t=>t.task==='departures')
assert.equal(departures.length,3)
const control=binary(departures[0].arms[0].binary)
assert.notEqual(control,current)
for(const record of departures){
  assert.deepEqual(record.arms.map(a=>binary(a.binary)),[control,current])
  assert.equal(record.silent.source,'noReply')
  for(const arm of record.arms)for(const group of arm.groups){
    assert.equal(group.errors.length,6)
    assert.equal(group.saved,group.errors.filter(error=>error<1e-6).length)
    if(binary(arm.binary)===current)assert.equal(group.saved,6)
  }
}
console.log('Saved destinations, control and current',...[0,1].map(i=>sum(departures.flatMap(r=>r.arms[i].groups.map(g=>g.saved)))))

// The raw A arm is the first and fourth process. Reverse the labels on
// alternate runs before aggregating. Never mix intermediate builds.
function pairs(task,reference=control){
  const series=reports.filter(t=>t.task===task&&(
    t.baseline===reference&&binary(t.binary)===current||
    t.baseline===current&&binary(t.binary)===reference))
  assert.equal(series.length,8,task)
  assert.equal(series.filter(t=>t.baseline===current).length,4,task)
  const data=series.map(t=>[t,t.baseline===current?1:0])
  return [0,1].map(i=>data.map(([t,flip])=>[t,flip^i]))
}
const cameras=pairs('render')
const render=cameras.map(side=>side.map(([row,i])=>{
  assert.equal(row.calls,132)
  return (row.serverUs[i]+row.serverUs[3-i])/1000
}))
const proofs=cameras[0].map(([row])=>row.proof)
assert.match(proofs[0],/^[0-9a-f]{64}$/)
assert.equal(new Set(proofs).size,1)
console.log('Two runs of 132 images, median server ms',...render.map(median))
const batches=pairs('batches').map(side=>side.flatMap(([row,i])=>{
  assert.equal(row.source,matrix.source)
  assert.deepEqual([row.calls,row.replays,row.predicates],[1024,128,24])
  return (i?row.B:row.A).runs
}))
console.log('24 conditions, median handler µs',...batches.map(side=>median(side.map(t=>t.handler.new.us/512))))
function worldQueries(reference,source){
  console.log('Queries, reference and product',reference.slice(0,12),current.slice(0,12))
  const queries=pairs('queries',reference)
  const rows={}
  for(const key of ['open','slab','rise','detour','far','local','region','large']){
    const seen=new Set()
    const measures=queries.map(side=>side.map(([r,i])=>{
      assert.equal(r.n,800)
      assert.equal(r.source,source)
      seen.add(r.cases[key].sha256)
      return r.cases[key][i?'B':'A']
    }))
    assert.equal(seen.size,1,key)
    const sdk=i=>measures.map(side=>median(side.map(t=>t.ms[i])))
    const us=measures.map(side=>median(side.flatMap(t=>t.handlerUs)))
    const wins=f=>measures[0].filter((a,i)=>f(a)>f(measures[1][i])).length
    const [oldMs,newMs]=sdk(0),[old95,new95]=sdk(1)
    rows[key]={oldMs,newMs,old95,new95,oldUs:us[0],newUs:us[1],
      fasterSDK:wins(t=>t.ms[0]),fasterHandler:wins(t=>sum(t.handlerUs))}
  }
  console.table(rows)
}
worldQueries(control,matrix.source)
// The column-access trial used the previous harness. Its one preliminary
// control vs intermediate comparison identifies both the source and build.
const prior=reports.filter(t=>t.task==='queries'&&t.baseline===control&&binary(t.binary).startsWith('988f719716cf'))
assert.equal(prior.length,1)
worldQueries(binary(prior[0].binary),prior[0].source)

// The scheduling experiment compares the product against a discarded variant.
// Separate resource runs include warm-ups. Never pool them with elapsed times.
const experiments=reports.filter(t=>t.task==='queries'&&t.bursts)
const controls=reports.filter(t=>t.task==='queryResources')
const variant=experiments[0].baseline===current?binary(experiments[0].binary):experiments[0].baseline
assert(![control,current].includes(variant))
for(const series of [experiments,controls]){
  assert.equal(series.length,8)
  for(const [index,row] of series.entries()){
    assert.deepEqual([row.baseline,binary(row.binary)],index%2?[variant,current]:[current,variant])
    if(row.work)assert.deepEqual(row.work,{slab:[6,17],rise:[11,26],detour:[497,142]})
  }
}
for(const key of ['4-0','16-0','16-4']){
  const groups=experiments.map(t=>{
    const {A,B}=t.bursts[key]
    return t.baseline===current?[A,B]:[B,A]
  })
  const quant=(field,i)=>[0,1].map(side=>median(groups.map(g=>g[side][field][i])))
  console.log(key,'[product, experiment] ms',{paths:quant('paths',0),p95:quant('paths',1),
    status:quant('status',0),status95:quant('status',1)})
}
for(const build of [current,variant]){
  const arms=controls.flatMap(t=>t.baseline===build?t.A:t.B)
  assert.equal(arms.length,16)
  console.log(build.slice(0,12),'CPU ms, RSS MiB',median(arms.map(r=>r.cpuUs))/1000,median(arms.map(r=>r.rss))/1048576)
}
