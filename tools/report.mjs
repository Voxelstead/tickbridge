
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join,resolve,dirname,basename } from 'node:path'
import { root,profiles } from '../src/config.mjs'
import { sha } from '../src/core.mjs'
import { fingerprint,plan } from '../src/verification.mjs'

// Export only fixture metadata and numeric observations. Leave raw logs,
// worlds, user directories, chat and images inside the respective lab.
const read=path=>JSON.parse(readFileSync(path,'utf8'))
const pathOf=s=>s.replaceAll('\\','/')
const hash=path=>sha(readFileSync(path))
const expected=plan().flat().map(x=>x.id)
const sources=fingerprint()
const groups={attach:4,versions:15,lifecycle:4,platforms:4,routing:2,via:1}
const gates=['login','spawn','position','inventory','movement','reconnect','rights']
const p95=values=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*.95)-1]
const max=(rows,key)=>Math.max(...rows.map(r=>r[key]))
function measurements(input){
  const {runs,...setup}=input
  const order=['A','B','B','A']
  assert.deepEqual(runs.map(r=>[r.run,r.arm,r.n]),order.flatMap((arm,i)=>[1,4,8].map(n=>[i+1,arm,n])))
  assert.equal(new Set(runs.map(r=>r.runId)).size,4)
  assert.equal(setup.readsPerSecond,20)
  assert.equal(setup.seconds,6)
  assert.equal(setup.sha256,profiles['263'].sha256)
  const tiers=[]
  for(const arm of ['A','B'])for(const bots of [1,4,8]){
    const rows=runs.filter(r=>r.arm===arm&&r.n===bots)
    assert.equal(rows.length,2)
    for(const row of rows){
      const reference=runs[arm==='A'?0:3]
      assert.equal(row.observer,reference.observer)
      assert.equal(row.revision,reference.revision)
      assert.equal(row.runId,runs[(row.run-1)*3].runId)
      assert.equal(row.samples.status.length,1)
      assert.equal(row.samples.cancel.length,1)
      assert.equal(row.samples.render.length,6)
      assert.equal(row.calls,138)
      assert.deepEqual(row.meterThreads,row.n===8?[0,0]:[0])
      assert(row.loopSamples.every(s=>s.n>=100))
      assert.equal(row.errors+row.wrong+row.unverified,0)
      assert.equal(row.samples.effect.length,6)
      assert.equal(row.samples.fresh.length,60)
      assert.equal(row.samples.cache.length,60)
      assert(row.tickMs.n>50)
      if(arm==='B')assert(row.overloaded>0)
    }
    const p95Ms=Object.fromEntries(['effect','cache','fresh','render','status','cancel'].map(key=>
      [key,+p95(rows.flatMap(r=>r.samples[key])).toFixed(2)]))
    const values=key=>rows.map(r=>r[key])
    const ordered=rows.flatMap(r=>r.samples.effect).toSorted((a,b)=>a-b)
    tiers.push({arm,bots,effectSamples:ordered.length,effectMedianMs:+ordered[Math.ceil(ordered.length/2)-1].toFixed(2),p95Ms,workerDispatchP95MaxMs:max(rows,'loopP95Ms'),
      rawTimerP95MaxMs:max(rows,'timerP95Ms'),tickP95Ms:rows.map(r=>r.tickMs.p95),
      calls:values('calls'),responseBytes:values('bytes'),falseSuccesses:values('wrong'),
      errors:values('errors'),overloaded:values('overloaded'),
      peakMcpRssBytes:values('mcpPeakRss'),paperRssBytes:values('paperRss')})
  }
  const effectP95Ms=Object.fromEntries(['A','B'].map(arm=>[arm,
    +p95(runs.filter(row=>row.arm===arm).flatMap(row=>row.samples.effect)).toFixed(2)]))
  return {...setup,effectP95Ms,baseline:runs[0].revision,observer:{A:runs[0].observer,B:runs[3].observer},
    order,tiers}
}
function verify(file,replayFile,matrixReplay){
  const report=read(file)
  const dir=dirname(file)
  const home=resolve(dir,'../../..')
  assert.equal(basename(file),'results.json')
  assert.match(basename(dir),/^verify-[a-zA-Z0-9_-]+$/)
  const replays=[]
  const followup=replayFile&&read(replayFile)
  const repeat=matrixReplay&&read(matrixReplay)
  const failed=report.steps.filter(r=>r.status!=='pass')
  if(followup||repeat){
    assert.equal(report.status,'fail')
    assert(!report.error&&report.finished)
    const covered=[...(followup?['packs']:[]),...(repeat?[repeat.group]:[])]
    assert.deepEqual(failed.map(r=>r.id).sort(),covered.sort())
    assert(failed.every(r=>r.status==='fail'))
  }else assert.equal(report.status,'pass')
  if(followup){
    assert.equal(followup.parent,hash(file))
    assert.equal(followup.source,sources)
    assert.equal(followup.status,'pass')
    assert.equal(followup.replay,'node test/packs.mjs')
    assert.equal(followup.proof.replaceAll('\\','/'),'runtime/matrix/'+basename(dirname(replayFile))+'/packs.json')
    const previous=report.steps.find(r=>r.id==='packs')
    replays.push({id:'packs',initialStatus:previous.status,at:previous.at,
      initialMs:previous.ms,status:followup.status,ms:followup.ms,replay:followup.replay,
      proof:pathOf(followup.proof),proofHash:followup.sha256,
      result:'runtime/matrix/'+basename(dirname(replayFile))+'/replay.json',sha256:hash(replayFile)})
  }
  if(repeat){
    assert(Object.hasOwn(groups,repeat.group))
    assert.equal(repeat.source,sources)
    assert.equal(repeat.status,'pass')
    assert.equal(repeat.parent,report.steps.find(r=>r.id===repeat.group).sha256)
    assert.equal(repeat.replay,'node matrix.mjs --group '+repeat.group+' --target '+repeat.target)
    replays.push({id:repeat.group,target:repeat.target,initialStatus:'fail',at:repeat.initialFailure,
      status:repeat.status,ms:repeat.ms,replay:repeat.replay,proof:repeat.proof,proofHash:repeat.sha256,
      result:'runtime/matrix/'+basename(dirname(matrixReplay))+'/replay.json',sha256:hash(matrixReplay)})
  }
  assert.equal(report.source,sources)
  assert.equal(report.fixtures,hash(join(home,'fixtures.json')))
  assert.equal(report.profiles,hash(join(home,'profiles.json')))
  for(const name of ['','drivers/261/','drivers/blockbench/'])
    assert.equal(report.locks[name],hash(join(home,name,'package-lock.json')))
  assert.deepEqual(report.steps.map(s=>s.id),expected)
  const step=id=>id==='packs'&&followup?followup:report.steps.find(r=>r.id===id)
  const proof=id=>{
    const row=step(id),path=pathOf(row.proof)
    assert.match(path,/^runtime\/(?:matrix|suites)\/[\w-][\w.-]*\/[\w-][\w.-]*\.json$/)
    const result=join(home,path)
    assert.equal(hash(result),row.sha256)
    return read(result)
  }
  const recovery=proof('context')
  assert.equal(recovery.status,'pass')
  assert.equal(recovery.checks.length,5)
  const suites=proof('both')
  assert.equal(suites.interrupted,false)
  assert.equal(suites.runs.length,2)
  const managed=suites.runs.map(({profile,results})=>{
    assert.equal(results.length,4)
    assert(results.every(test=>test.passed))
    const live=proof('live-'+profile)
    assert(live.checks.length>=19)
    return {profile,liveChecks:live.checks.length,cases:results.map(test=>test.id)}
  })
  const artifacts={}
  for(const id of ['261','263']){
    const {version,build,sha256,plugins}=step('build-'+id).artifacts
    assert.equal(profiles[id].sha256,sha256)
    artifacts[id]={version,build,sha256,plugins}
  }
  const matrix=[]
  for(const [group,count] of Object.entries(groups)){
    const groupResult=proof(group)
    assert.equal(groupResult.group,group)
    const {rows}=groupResult
    assert.equal(rows.length,count)
    if(repeat?.group===group){
      const failed=rows.filter(row=>row.status!=='pass')
      assert.equal(failed.length,1)
      const [original]=failed
      assert.equal(original.status,'fail')
      assert.equal(original.target,repeat.target)
      assert.equal(original.at,repeat.initialFailure)
      assert.match(repeat.proof,/^runtime\/matrix\/[\w-]+\/report\.json$/)
      const path=join(home,repeat.proof)
      assert.equal(hash(path),repeat.sha256)
      const fresh=read(path)
      assert.equal(fresh.group,group)
      assert.equal(fresh.rows.length,1)
      const [rerun]=fresh.rows
      assert.equal(rerun.status,'pass')
      assert.equal(rerun.only,undefined)
      assert.notEqual(original.setup,rerun.setup)
      for(const field of ['target','server','version','build','driver','client','lock','sha256','java','route'])
        assert.equal(original[field],rerun[field],field)
      rows[rows.indexOf(original)]=rerun
    }
    for(const row of rows){
      const {target,version,build,route,driver,client,java,boots,sha256,translation,probe,libraries,checks}=row
      assert.equal(row.status,'pass')
      assert.equal(row.only,undefined)
      if(group!=='routing'&&row.server!=='pumpkin')
        for(const name of gates)assert.equal(checks[name].status,'pass')
      if(group==='lifecycle')assert.equal(checks.persistence.status,'pass')
      if(row.server==='neoforge')assert.equal(checks.missingClientMod.status,'pass')
      if(row.server==='pumpkin')assert.equal(checks.ping.status,'pass')
      if(row.server==='velocity'){
        assert.equal(row.backends.length,2)
        assert(checks.transfer.staleSurveyRejected)
        assert.notEqual(checks.alpha.epoch,checks.transfer.epoch)
      }
      if(row.server==='folia')for(const k of ['region0','region8192']){
        assert(checks[k].owned&&checks[k].restored&&!checks[k].remoteOwned)
      }
      for(const check of Object.values(checks)){
        if(row.server==='pumpkin'&&check.status==='skipped')continue
        assert.equal(check.status,'pass')
        assert(['server','bot','mcp'].includes(check.source))
      }
      assert.equal(row.lock,report.locks[driver==='261'?'drivers/261/':''])
      const backends=row.backends?.map(({server,version,build,sha256,java,boots})=>({server,version,build,sha256,java,boots}))
      matrix.push({group,target,version,build,route,driver,client,protocol:checks.login?.protocol??checks.ping?.protocol,
        java,boots,sha256,translation,probe,libraries,backends,lock:row.lock,
        sources:Object.fromEntries(Object.entries(checks).map(([k,v])=>[k,v.source])),
        checks:Object.fromEntries(Object.entries(checks).map(([k,v])=>[k,v.status]))})
    }
  }
  const purchases=report.steps.filter(s=>s.id.startsWith('shop-')).map(step=>{
    const {mode,profile,lostReply,retry,durable,witness,artifacts:staged}=proof(step.id)
    for(const key of ['Observer','LabShop'])assert.equal(staged[key],artifacts[profile].plugins[key])
    assert(lostReply&&retry.reconciled&&durable.reconciled)
    assert.equal(witness.checkedBalance,100)
    assert.match(witness.observed,/^LAB SALE [a-f0-9]{64} LabAlice units=4$/)
    for(const r of [retry,durable])assert.deepEqual([r.debits,r.units,r.balance],[1,4,80])
    return {mode,profile,lostReply,witnessBalance:witness.checkedBalance,debits:durable.debits,
      item:durable.item,units:durable.units,balance:durable.balance,reconciledAfterRestart:durable.reconciled}
  })
  const captures=proof('packs')
  assert.deepEqual(captures.map(p=>p.id),['261','263'])
  const packs=captures.map(({id,version,server,client,boots,expected,views,negativeControl,status,clientSessions,recovery})=>{
    assert.equal(server,artifacts[id].sha256)
    assert.equal(version,artifacts[id].version)
    assert.equal(expected.entries,7)
    if(recovery){
      assert.equal(id,'263')
      assert.deepEqual(recovery,{failed:'client-reload',exitCode:3221225477})
    }
    assert.equal(status,'pass')
    assert.equal(boots,1)
    assert.equal(negativeControl,'rejected')
    assert.equal(clientSessions,recovery?2:1)
    assert.equal(views.expected.active,expected.sha256)
    assert.notEqual(views.swapped.active,expected.sha256)
    const view=({source,at,active,sha256,width,height,left,right})=>({source,at,active,screenshotSha256:sha256,width,height,left,right})
    assert.deepEqual(Object.keys(views).sort(),['expected','swapped'])
    for(const [label,frame] of Object.entries(views)){
      assert.equal(frame.source,'client')
      assert.match(pathOf(frame.image),/^runtime\/matrix\/camera-\w+-[\w-]+\/screenshots\/(expected|swapped)\.png$/)
      const image=join(home,pathOf(frame.image))
      assert.equal(basename(image),label+'.png')
      assert.equal(hash(image),frame.sha256)
      assert.equal(hash(join(dirname(dirname(image)),'resourcepacks',label+'.zip')),frame.active)
    }
    return {version,clientSha1:client,boots,clientSessions,recovery,sourceHash:expected.sourceHash,format:expected.format,entries:expected.entries,
      expected:view(views.expected),swapped:view(views.swapped),negativeControl}
  })
  assert.equal(packs.length,2)
  assert.equal(packs[0].sourceHash,packs[1].sourceHash)
  const steps=expected.map(id=>{
    const {replay,status,sha256,tests,ms,proof:raw}=step(id)
    const proof=raw&&pathOf(raw)
    if(id==='packs'&&followup){
      const initial=report.steps.find(r=>r.id===id)
      return {id,replay,status:initial.status,ms:initial.ms,at:initial.at,afterRecheck:status,
        replayProof:proof,replaySha256:sha256}
    }
    if(id===repeat?.group)return {id,replay,status,sha256,tests,ms,proof,recheckedTarget:repeat.target,afterRecheck:'pass'}
    assert.equal(status,'pass')
    return {id,replay,status,sha256,tests,ms,proof}
  })
  const performance=measurements(proof('load'))
  assert.equal(performance.observer.B,artifacts['263'].plugins.Observer)
  const checkStates=matrix.flatMap(r=>Object.values(r.checks))
  const checkCounts={pass:checkStates.filter(s=>s==='pass').length,skipped:checkStates.filter(s=>s==='skipped').length}
  assert.equal(checkCounts.skipped,6)
  const {runner,started,finished,node,platform,arch,fixtures}=report
  const locks=Object.fromEntries(Object.entries(report.locks).map(([dir,hash])=>[dir+'package-lock.json',hash]))
  return {runner,started,finished,node,platform,arch,source:sources,locks,fixtures,profiles:report.profiles,checkCounts,
    originalStatus:report.status,replays,
    result:'runtime/matrix/'+basename(dir)+'/results.json',sha256:hash(file),
    steps,artifacts,managed,recovery:recovery.checks,matrix,purchases,packs,performance}
}

const args=process.argv.slice(2)
function optional(flag){
  const pos=args.indexOf(flag)
  if(pos<0)return undefined
  return resolve(args.splice(pos,2)[1])
}
const localReplay=optional('--local-pack-replay')
const ciReplay=optional('--ci-pack-replay')
const localMatrix=optional('--local-matrix-replay')
const ciMatrix=optional('--ci-matrix-replay')
assert.equal(args.length,2,'Use node tools/report.mjs <local-results.json> <ci-results.json>')
if(args[0]==='--check'){
  const single=verify(resolve(args[1]),localReplay??ciReplay,localMatrix??ciMatrix)
  console.log(single.runner,single.steps.length,'steps,',single.matrix.length,'target runs,',single.checkCounts.pass,'live checks passed,',
    single.checkCounts.skipped,'skipped,',single.replays.length,'verified recheck(s)')
  console.table(single.performance.tiers.map(row=>({arm:row.arm,bots:row.bots,...row.p95Ms,
    dispatch:+row.workerDispatchP95MaxMs.toFixed(2),timer:+row.rawTimerP95MaxMs.toFixed(2)})))
  process.exit(0)
}
const [local,ci]=args.map((f,i)=>verify(resolve(f),[localReplay,ciReplay][i],[localMatrix,ciMatrix][i]))
assert.equal(local.runner,'local')
assert(['act','ci'].includes(ci.runner))
for(const k of ['node','platform','arch','fixtures','profiles'])assert.equal(ci[k],local[k],k)
assert.deepEqual(ci.locks,local.locks)
assert.equal(local.steps.find(r=>r.id==='unit').tests,ci.steps.find(r=>r.id==='unit').tests)
assert.deepEqual(ci.performance.observer,local.performance.observer)
assert.equal(ci.performance.baseline,local.performance.baseline)
assert.deepEqual(ci.artifacts,local.artifacts)
assert.deepEqual(ci.managed,local.managed)
assert.deepEqual(ci.recovery,local.recovery)
assert.deepEqual(ci.matrix,local.matrix)
assert.deepEqual(ci.purchases,local.purchases)
const packIds=rows=>rows.map(p=>[p.version,p.clientSha1,p.sourceHash,p.expected.active,p.swapped.active])
assert.deepEqual(packIds(ci.packs),packIds(local.packs))
const output=(file,data)=>writeFileSync(join(root,'docs',file),JSON.stringify(data,null,2)+'\n')
output('benchmark-v2.json',{local:local.performance,ci:ci.performance})
delete local.performance
output('verification.json',{...local,ci:{runner:ci.runner,started:ci.started,finished:ci.finished,source:ci.source,
  result:ci.result,sha256:ci.sha256,checkCounts:ci.checkCounts,originalStatus:ci.originalStatus,replays:ci.replays,verifiedSame:['locks','artifacts','managed','recovery','matrix','purchases','activePackHashes'],
  packs:ci.packs.map(({version,boots,clientSessions,recovery,expected,swapped})=>({
    version,boots,clientSessions,recovery,screenshots:[expected.screenshotSha256,swapped.screenshotSha256]})),
  steps:ci.steps.map(({id,status,ms,sha256,recheckedTarget,afterRecheck,at,replaySha256})=>
    ({id,status,ms,sha256,recheckedTarget,afterRecheck,at,replaySha256}))}})
console.log('Verified',local.matrix.length,'targets,',local.purchases.length,'shop runs and',local.packs.length,'packs per environment.')

// Keep the review table reproducible. Rows are pooled by bot count and arm,
// with a maximum over the sampled processes for timer and dispatch p95.
const performanceReport=join(root,'docs/performance.md')
const table=[
  '| Run | Bots | Effect p95 | Cache p95 | Fresh p95 | Cancel p95 | Dispatch p95 | Raw timer p95 |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
]
for(const [run,report] of Object.entries(read(join(root,'docs/benchmark-v2.json')))){
  for(const row of report.tiers){
    const {effect,cache,fresh,cancel}=row.p95Ms
    const values=[effect,cache,fresh,cancel,row.workerDispatchP95MaxMs,row.rawTimerP95MaxMs]
    table.push('| '+[run+' '+row.arm,row.bots,...values.map(v=>v.toFixed(2))].join(' | ')+' |')
  }
}
writeFileSync(performanceReport,readFileSync(performanceReport,'utf8').replace(
  /<!-- measured:start -->[\s\S]*?<!-- measured:end -->/,
  '<!-- measured:start -->\nAll values are milliseconds. A is the 1.2 baseline and B is Tickbridge 2.0.\n\n'+
  table.join('\n')+'\n<!-- measured:end -->'))

// The offline viewer uses only the validated local client captures. Its
// links stay relative so neither usernames nor absolute paths are embedded.
const review=read(join(root,'docs/verification.json'))
const bench=read(join(root,'docs/benchmark-v2.json'))
const captures=read(join(dirname(localReplay??resolve(args[0])),'packs.json'))
const images=captures.map(({views})=>Object.fromEntries(['expected','swapped'].map(id=>
  [id,pathOf(views[id].image).slice('runtime/'.length)])))
const template=readFileSync(join(root,'tools/report.html'),'utf8')
const data=JSON.stringify({local:review,ci:review.ci,bench,images}).replaceAll('<','\\u003c')
writeFileSync(join(root,'runtime/verification.html'),template.replace('__DATA__',()=>data))

const {tiers}=bench.local
const arm=id=>tiers.filter(row=>row.arm===id)
const before=arm('A'),after=arm('B')
const values=(rows,f)=>rows.flatMap(f)
const mean=(rows,f)=>values(rows,f).reduce((a,b)=>a+b)/values(rows,f).length
const between=(rows,f)=>{
  const series=values(rows,f)
  return [Math.min(...series),Math.max(...series)].map(n=>n.toFixed(2)).join('–')
}
const effect=rows=>rows.map(r=>r.p95Ms.effect.toFixed(2)).join(', ')
const pooled=bench.local.effectP95Ms
const workflow=bench.ci.effectP95Ms
const pctEffect=(pooled.A-pooled.B)/pooled.A*100
const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:0})
const mem=(rows,key)=>mean(rows,r=>r[key])/1048576
const pct=(mean(after,r=>r.responseBytes)/mean(before,r=>r.responseBytes)-1)*100
const diff=mem(after,'peakMcpRssBytes')-mem(before,'peakMcpRssBytes')
const summary=[
  '### Local results','',
  'The matched run covered 1,440 known-block reads and 72 movements across both arms with zero observed false successes or errors. At 1, 4 and 8 bots respectively, time to verified movement changed from '+
    effect(before)+' ms to '+effect(after)+' ms at p95. Pooling 36 walks per revision across the three bot counts gives '+pooled.A.toFixed(2)+' ms for A and '+pooled.B.toFixed(2)+' ms for B, a '+Math.abs(pctEffect).toFixed(1)+'% '+(pctEffect>=0?'reduction':'increase')+'. Status and cancellation remained responsive under saturation.','',
  'In the clean workflow, pooled movement p95 changed from '+workflow.A.toFixed(2)+' to '+workflow.B.toFixed(2)+' ms. The same 1,440 reads and 72 movements passed there. These are repeated measurements on the same host. Zero observed errors in these finite runs cannot prove that the underlying error rate is zero.','',
  'Each per-tier p95 is the maximum of only 12 observations. With eight bots, the median changed from '+before[2].effectMedianMs.toFixed(2)+' ms to '+after[2].effectMedianMs.toFixed(2)+' ms. One long observation can change the direction of the p95 comparison. The table retains each tier and both environments.','',
  '| Metric across the six local intervals per arm | Baseline | 2.0 |',
  '| --- | ---: | ---: |',
  ...[
    ['MCP calls per interval',rows=>fmt(mean(rows,r=>r.calls))],
    ['Mean total SDK reply bytes per interval',rows=>fmt(mean(rows,r=>r.responseBytes))],
    ['Mean of sampled peak MCP RSS, MiB',rows=>mem(rows,'peakMcpRssBytes').toFixed(2)],
    ['Mean of Paper RSS samples, MiB',rows=>mem(rows,'paperRssBytes').toFixed(2)],
    ['Range of tick time p95, ms',rows=>between(rows,r=>r.tickP95Ms)],
    ['Range of render request p95, ms',rows=>between(rows,r=>r.p95Ms.render)]
  ].map(([label,f])=>'| '+label+' | '+f(before)+' | '+f(after)+' |'),'',
  'The reply volume changed by '+pct.toFixed(1)+'% and the mean of sampled MCP peaks by '+diff.toFixed(2)+' MiB. The rendering p95 figures exclude the first warm-up render. The decision to keep the worker prioritizes request handling while rendering. The effect measurements include concurrent rendering.','',
  '### Original short benchmark'
]
writeFileSync(performanceReport,readFileSync(performanceReport,'utf8').replace(
  /### Local results[\s\S]*?### Original short benchmark/,()=>summary.join('\n')))
