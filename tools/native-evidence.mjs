// Make a portable summary of a full native verification and the six JS
// matrix reports. Keep raw logs, nonces and machine-local paths private.
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync } from 'node:fs'
import { dirname,join } from 'node:path'
import { root,protocols,modern,profiles } from '../src/config.mjs'
import { digest } from '../src/fixtures.mjs'
import { nativePlan,fingerprint } from '../src/verification.mjs'

const [input,...js]=process.argv.slice(2)
assert(input&&js.length===6,'Expected native results.json and six JS matrix report.json paths')
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const native=read(input)
assert.equal(native.status,'pass')
assert.equal(native.source,fingerprint(),'source changed since verification')
assert.equal(native.cargo,digest(join(root,'Cargo.lock')))
assert.match(native.binary,/^[0-9a-f]{64}$/)
assert.deepEqual(native.steps.map(s=>s.id),nativePlan(true).flat().map(t=>t.id))
const locks={native:native.cargo,'261':native.locks['drivers/261/'],'263':native.locks[''],'264':native.locks['']}
const groups={native:{},js:{}},games=[],terrain=[],labs=[],lodges=[],workflows=[],tests=[],plugins={}
const series=['versions','attach','lifecycle','platforms','routing','via']
function collect(report,driver){
  const {group,rows}=report
  assert(series.includes(group)&&!groups[driver][group]&&rows.length)
  if(driver==='native')assert.equal(report.binary,native.binary)
  else assert(!report.binary)
  groups[driver][group]=rows.map(r=>{
    assert.equal(r.status,'pass',r.target)
    assert(!r.only&&!r.cleanup)
    assert.equal(r.lock,locks[r.driver])
    assert.equal(r.driver==='native',driver==='native')
    const {target,client,route,checks:c,sha256,build,channel,java,boots,probe,libraries}=r
    const passed=Object.keys(c).filter(k=>c[k].status==='pass')
    const move=c.movement?.status==='pass'?c.movement:null
    if(move)assert(move.afterReconnect&&c.reconnect.status==='pass')
    const translation=r.translation&&[r.translation.build,r.translation.sha256]
    const transfer=c.transfer&&[c.transfer.from,c.transfer.to,c.transfer.staleSurveyRejected]
    const backends=r.backends?.map(b=>[b.server,b.version,b.sha256])
    return {target,driver:r.driver,client,route,build,channel,sha256,artifactTarget:r.artifactTarget,java,probe,libraries,boots,
      protocol:c.login?.protocol??c.ping?.protocol,advertised:c.login?.advertised,passed,
      from:move?.from,afterReconnect:move?.afterReconnect,afterRestart:c.persistence?.afterRestart,
      transfer,backends,translation}
  })
  if(group==='versions')assert.deepEqual(rows.map(r=>r.version),Object.keys(driver==='native'?modern:protocols))
}

for(const step of native.steps){
  assert.equal(step.status,'pass')
  if(step.artifacts)plugins[step.artifacts.profile]=step.artifacts.plugins
  if(!step.proof)continue
  const path=join(root,step.proof)
  assert.equal(digest(path),step.sha256)
  const r=read(path)
  if(r.rows){collect(r,'native');continue}
  if(step.id.startsWith('terrain-')){
    assert.equal(r.binary,native.binary)
    assert.equal(r.cells,393216)
    assert.equal(r.jar,groups.native.versions.find(row=>row.target==='vanilla-'+r.version).sha256)
    const {version,cells,states,biomes,packed,received}=r
    terrain.push({version,cells,states,biomes,packed,received})
    continue
  }
  if(step.id.startsWith('lodge-')){
    assert.equal(r.status,'pass')
    assert.equal(r.source,native.source)
    assert.equal(r.binary,native.binary)
    assert.equal(r.studio,plugins[r.profile].Studio)
    assert.equal(r.design,digest(join(root,'examples/lodge.json')))
    assert.equal(r.version,profiles[r.profile].server)
    assert.equal(r.build,profiles[r.profile].build)
    assert.deepEqual([r.cells,r.blocks,r.samples,r.views.length,r.exports.length],[11340,1596,32,3,2])
    assert.equal(new Set(r.views).size,1)
    assert.equal(new Set(r.exports).size,1)
    const {profile,version,build,dataVersion,states,blocks,cells,samples}=r
    lodges.push({profile,version,build,dataVersion,states,blocks,cells,samples,png:r.views[0],file:r.exports[0]})
    continue
  }
  // Extended fixtures use structured checks (e.g. arrays of positions).
  // Keep the summary independent of player names, local paths and raw rows.
  if(r.task || step.id==='arrivals-263'){
    assert.equal(r.binary,native.binary)
    assert(r.checks.length>0)
    const row={id:step.id,checks:r.checks.length}
    if(r.task){
      assert.equal(r.status,'pass')
      assert.equal(r.source,native.source)
      assert.equal(step.id,[r.task,r.profile].filter(Boolean).join('-'))
      if(r.task==='motion'){
        const paths=r.checks.map(([s])=>s.reference).filter(Boolean)
        assert.equal(paths.length,8)
        row.referencePaths=paths.length
        row.maxEndError=Math.max(...paths.map(p=>p.end))
        row.maxPathError=Math.max(...paths.map(p=>p.furthest))
        row.maxSentError=Math.max(...paths.map(p=>p.sentError))
        row.maxObservedError=Math.max(...paths.map(p=>p.observedError))
        assert(row.maxSentError<.005&&row.maxObservedError<.00001)
        row.referenceSamples=paths.reduce((sum,p)=>sum+p.points,0)
        row.referenceMatches=paths.reduce((sum,p)=>sum+p.matched,0)
        assert.equal(row.referenceMatches,row.referenceSamples)
        row.perTickMatches=paths.reduce((sum,p)=>sum+p.once,0)
        row.maxReverseError=Math.max(...paths.map(p=>p.back))
        row.maxReplayError=Math.max(...paths.map(p=>p.replay))
        assert(row.maxReverseError<.005&&row.maxReplayError<.00001)
        const control=r.checks.map(([s])=>s.afterTransfer).filter(Boolean)
        assert.equal(control.length,1)
        const [{step:missed,offset,points,matched}]=control
        assert(missed===13&&offset>.02&&matched===points-1)
        row.afterTransfer={missed,offset,points,matched}
        const traces=r.checks.map(([s])=>s.preview).filter(Boolean)
        assert.equal(traces.length,8)
        row.captured=traces.reduce((sum,t)=>sum+t.raw,0)
        row.retained=traces.reduce((sum,t)=>sum+t.kept,0)
        row.maxPreviewError=Math.max(...traces.map(t=>t.max))
      }
    }else{
      assert.equal(r.profile,'263')
      assert(r.studio && r.project && r.waves.length===8 && r.waves.every(w=>w.ackMs.length===8))
      row.arrivals=r.waves.flatMap(w=>w.ackMs).length
    }
    workflows.push(row)
    continue
  }
  if(!r.checks)continue
  assert.equal(r.binary,native.binary)
  const passed=r.checks.map(test=>{
    if(!tests.includes(test))tests.push(test)
    return tests.indexOf(test)
  })
  if(r.version){
    const {chunks,inventoryErrors}=r.metrics
    assert.equal(inventoryErrors,0)
    games.push({version:r.version,passed,received:chunks.received,loaded:chunks.loaded,inventoryErrors})
  }else labs.push({profile:r.profile,project:r.project,studio:r.studio,passed})
}
for(const path of js)collect(read(path),'js')
for(const data of Object.values(groups))assert(series.every(name=>data[name]))
assert.deepEqual(games.map(r=>r.version),Object.keys(modern))
assert.deepEqual(terrain.map(r=>r.version),Object.keys(modern))
assert.equal(labs.length,2*Object.keys(profiles).length)
assert.deepEqual(workflows.map(r=>r.id),native.steps.map(s=>s.id)
  .filter(id=>/^(design$|arrivals-|capacity-|silkport-|motion-|revisions-)/.test(id)))
assert.deepEqual(lodges.map(r=>r.profile),Object.keys(profiles))
for(const [id,pin] of Object.entries(profiles)){
  const runs=labs.filter(l=>l.profile===id)
  assert.deepEqual(runs.map(l=>l.project),[false,true])
  assert(runs.every(l=>l.studio))
  for(const r of runs)Object.assign(r,{version:pin.server,build:pin.build,channel:pin.channel})
}
const {finished,platform,arch,node,binary,source,fixtures}=native
const summary={finished,platform,arch,node,binary,source,fixtures,profiles:native.profiles,locks,plugins,tests,games,terrain,labs,lodges,workflows,...groups}
const file=join(dirname(input),'matrix.json')
writeFileSync(file,JSON.stringify(summary,null,2)+'\n')
console.log(file)
