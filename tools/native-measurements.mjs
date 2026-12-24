// Join full runs without exporting raw traces, user paths or game data.
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync } from 'node:fs'
import { dirname,join } from 'node:path'
import { digest } from '../src/fixtures.mjs'
import { fingerprint } from '../src/verification.mjs'
import { revision } from './baseline-2.mjs'

const paths=process.argv.slice(2)
assert.equal(paths.length,5,'Expected crossover, scale, development, native-batch and native-render reports')
const [crossover,scale,development,batch,render]=paths.map(file=>JSON.parse(readFileSync(file)))
const binary=crossover.executable.sha256,source=fingerprint()
assert.match(binary,/^[0-9a-f]{64}$/)
for(const report of [crossover,scale,development,batch,render]){
  assert.equal(report.status,'pass')
  assert.equal(report.source,source,'Different source fingerprint')
  assert.equal(report.binary??report.executable.sha256,binary)
  assert(!report.quick)
}
for(const report of [crossover,scale,development]){
  assert.equal(report.baseline,revision)
  assert.equal(report.platform,crossover.platform)
  assert.equal(report.node,crossover.node)
}
for(const report of [scale,development]){
  assert.equal(report.paper,crossover.paper.version)
  assert.equal(report.build,crossover.paper.build)
}
assert.equal(development.tokenizer,crossover.tokenizer)
assert.equal(crossover.sustained,true,'Repeat crossover with --sustained')
assert.equal(scale.seconds,60,'Repeat scale with --sustained')
assert.equal(scale.rate,20)
assert([0,13].includes(scale.phaseCycles))
assert.equal(scale.allPlayers,true)
const order=['baseline','native','native','baseline']
function paired(rows){assert.deepEqual(rows.map(row=>row.kind),order)}
paired(crossover.arms)
paired(development.cycles)
assert(development.cycles.every(c=>c.at==='passed'))
assert.equal(scale.runs.length,12)
for(const n of [1,4,8])paired(scale.runs.filter(r=>r.n===n))
for(const row of crossover.arms){
  assert.equal(row.at,'passed')
  assert.equal(row.errors,0)
  assert.equal(row.times.status.n,300)
  for(const name of ['observe','status16','observer','survey','path','compare','view','model','pair','workflow']){
    assert.equal(row.times[name].samples.length,100,name)
  }
  assert.equal(row.times.concurrent.samples.length,16*row.times.status16.n)
  assert.equal(row.workflow.calls,3)
  assert.equal(row.movedBlocks.samples.length,row.times.workflow.n)
  assert(row.movedBlocks.samples.every(n=>n>=.6&&n<=2.6))
  assert.equal(row.workflowCost.calls.n,row.times.workflow.n)
  if(crossover.tokenizer)assert.equal(row.workflowCost.tokens.n,row.times.workflow.n)
  assert.equal(row.modelCells,552)
  if(row.kind==='native'){
    assert(row.workflowClock.ticks>0&&row.workflowClock.ms>0&&Number.isFinite(row.workflowClock.hz))
    const {traces,trials,calls}=row.paperChecks
    assert.equal(trials,100)
    assert.equal(traces.sequential.calls,5)
    assert.equal(traces.grouped.calls,1)
    assert.equal(calls,6*trials+1)
    assert.equal(row.times.paperSeparate.n,trials)
    assert.equal(row.times.paperGrouped.n,trials)
  }
}
for(const row of scale.runs){
  assert.equal(row.phase,'passed')
  assert.equal(row.errors+row.wrong+row.movementWarnings,0)
  assert.equal(row.calls,scale.seconds*(scale.rate+2+2*row.n))
  assert.equal(row.effect.n,scale.seconds*row.n)
  assert.equal(row.samples.scheduledEffect.length,row.effect.n)
  assert.equal(row.samples.movedBlocks.length,row.effect.n)
  assert(row.samples.movedBlocks.every(n=>n>=.5&&n<=2.6))
  assert.equal(row.fresh.n+row.cache.n,scale.seconds*scale.rate)
  assert.equal(row.samples.scheduledRead.length,scale.seconds*scale.rate)
  assert.equal(row.samples.render.length,scale.seconds)
  assert.equal(row.samples.status.length,scale.seconds)
  assert(row.samples.tickMs.length>scale.seconds*10)
  assert(row.samples.idleTickMs.length>100)
  assert(row.idle.end<=row.start)
  assert.equal(Object.values(row.waitOutcomes).reduce((a,b)=>a+b),40)
}
assert(batch.arms.length&&batch.arms.some(r=>r.binary===binary))
assert(batch.arms.every(r=>r.status==='pass'&&r.trials===512))
assert(render.outputs.length&&render.outputs.some(r=>r.binary===binary))
const images=Object.fromEntries(Object.entries(render.outputs[0].images).map(([k,v])=>[k,v.sha256]))
for(const r of render.outputs){
  assert.equal(Object.keys(r.images).length,12)
  assert.equal(r.cost.calls,132)
  for(const [k,v] of Object.entries(r.images))assert.equal(v.sha256,images[k])
  delete r.images
}
render.hashes=images

// Keep the full per-arm summaries. For pooled percentiles use every
// original observation, never an average of quantiles.
function quantiles(samples,signed=false){
  assert(samples.length&&samples.every(v=>Number.isFinite(v)&&(signed||v>=0)))
  const sorted=samples.toSorted((a,b)=>a-b)
  const p=q=>sorted[Math.ceil(q*sorted.length)-1]
  return {n:samples.length,p50:p(.5),p95:p(.95),p99:p(.99),max:p(1)}
}
const pooled={}
for(const kind of ['baseline','native']){
  const rows=crossover.arms.filter(r=>r.kind===kind)
  const times=Object.fromEntries(Object.keys(rows[0].times).map(key=>[key,quantiles(rows.flatMap(r=>r.times[key].samples))]))
  const workflowCost=Object.fromEntries(Object.keys(rows[0].workflowCost)
    .map(key=>[key,quantiles(rows.flatMap(r=>r.workflowCost[key].samples))]))
  const load={}
  for(const n of [1,4,8]){
    const runs=scale.runs.filter(r=>r.kind===kind&&r.n===n)
    // Scheduler offset can be negative when a timer fires before its target.
    load[n]=Object.fromEntries(Object.keys(runs[0].samples).map(k=>[k,quantiles(runs.flatMap(r=>r.samples[k]),k==='scheduler')]))
  }
  const movedBlocks=quantiles(rows.flatMap(r=>r.movedBlocks.samples))
  pooled[kind]={times,workflowCost,load,movedBlocks}
}
const summary={binary,source,inputs:paths.map(digest),pooled,crossover,scale,development,batch,render}
const text=JSON.stringify(summary,(k,v)=>k==='samples'||k==='samplesMs'?undefined:v,2)
assert(!/([a-z]:\\\\|\/Users\/|\/home\/|access_token|Bearer )/i.test(text),'Review private data before export')
const output=join(dirname(paths[0]),'measurements.json')
writeFileSync(output,text+'\n')
console.log(output)
