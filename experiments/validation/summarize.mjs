// Produce the portable comparison from passing private replays. Only
// aggregated observations leave runtime/. Never concatenate raw reports.
import assert from 'node:assert/strict'
import {hash as checksum} from 'node:crypto'
import {existsSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {inflateSync,deflateSync} from 'node:zlib'
import {basename,join} from 'node:path'
import {parseArgs} from 'node:util'
import {root} from '../../src/config.mjs'

const {values:{out,originals,tables},positionals:runs}=parseArgs({
  options:{out:{type:'string'},originals:{type:'string'},tables:{type:'boolean'}},allowPositionals:true
})
assert(runs.length,'Provide replay names, e.g. analysis-XXXXXX or motion-263-XXXXXX')
const load=file=>JSON.parse(readFileSync(file,'utf8'))
const sum=xs=>xs.reduce((a,b)=>a+b,0)
const hash=v=>{
  assert.match(v,/^[a-f0-9]{64}$/)
  return v
}
const count=n=>{
  assert(Number.isSafeInteger(n)&&n>=0)
  return n
}
const pick=(v,...keys)=>Object.fromEntries(keys.map(k=>[k,count(v[k])]))
function cost(row){
  const n=pick(row,'calls','errors','inB','outB','mediaB','us')
  if(row.p50us!=null)n.latency=pick(row,'p50us','p95us')
  if(row.argT!=null&&row.bodyT!=null){
    n.input=count(row.argT)
    n.result=count(row.bodyT)
    n.total=n.input+n.result
  }
  return n
}
function series(a){
  const attacks=[...a.ports,...a.semi,...a.final]
  const moved=attacks.filter(t=>!t.eliminated&&t.hp<t.before&&t.moved>.005).length
  const eliminated=attacks.filter(t=>t.eliminated).length
  assert(a.rejoined&&a.vault.replayed&&a.guarded)
  assert.match(a.result,/^AF_RESULT winner=red placed=200$/)
  assert.equal(sum(a.routes),400)
  assert.equal(a.placed,200)
  assert.equal(moved+eliminated,attacks.length)
  assert.equal(eliminated,7)
  assert.equal(a.checkedArmour,16)
  assert.equal(a.breaches,4)
  const variant=a.grouped?'grouped':a.separate?'separate':a.fullMarkers?'full-markers':'integrated'
  if(variant==='integrated'&&a.fullMarkers===false)assert(a.guardedCalls>0)
  return {variant,arena:hash(a.blueprintHash),
    checks:{...pick(a,'placed','checkedArmour','breaches','verified'),steps:sum(a.routes),
      shared:count(a.groupedSteps??0),guardedCalls:count(a.guardedCalls??0),attacks:attacks.length,moved,eliminated},
    bridge:cost(a.measures.bridge),combat:cost(a.measures.combat),overall:cost(a.measures.overall)}
}

function construction(a){
  const facts={verification:a.inline?'inline':'separate',...pick(a,'total','station','verified'),
    stages:a.stages.length,build:cost(a.build),read:cost(a.read)}
  assert.equal(sum(a.stages.map(t=>count(t.blocks))),a.total)
  if(a.cycles.length){
    assert.equal(a.cycles.length,4)
    assert(a.guarded)
    facts.cycles=a.cycles.map(q=>({visits:q.visits.route.length,regions:q.segments.length,
      ...pick(q,'changed','already'),work:cost(q.core)}))
    assert.equal(facts.cycles[0].changed+facts.cycles[1].changed,3051)
    assert.equal(facts.cycles[1].already,facts.cycles[0].changed)
    assert(facts.cycles.slice(2).every(t=>t.changed===3051))
    facts.progress=pick(a.progress,'already','pending','unknown','conflict','disputed')
  }else{
    assert.equal(a.total,82088)
    facts.routes=a.stairs.length
    facts.packets=sum(a.stages.map(t=>count(t.packets)))
    if(a.assets)facts.templates=count(a.assets)
    if(a.visits)facts.groups=a.visits.route.length
    if(a.direct!=null)facts.direct=a.direct
  }
  if(a.wayfinding){
    const w=a.wayfinding
    assert.deepEqual(w.visible,[w.original[0]+sum(w.predicted),w.original[1]])
    assert.equal(w.changed,w.restored)
    facts.sign={before:w.original.map(count),after:w.visible.map(count),gain:sum(w.predicted.map(count)),
      ...pick(w,'changed','walked','restored'),work:cost(a.refit)}
    facts.export={...pick(a.export,'cells','states','bytes'),work:cost(a.archive)}
  }
  return facts
}

function design(a){
  assert.equal(a.images.length,130,'Run design.mjs --portfolio --sweep')
  assert(a.images.every(v=>Number.isFinite(v.mean)&&v.mean<=1&&v.mean>=0))
  const signs=a.sight.spots.map(({resource,alternatives,uncover})=>({
    before:count(resource.pixels),alone:count(resource.isolatedPixels),cuts:uncover.cells.length,
    gain:sum(uncover.gain.map(count)),variants:alternatives.map(o=>pick(o,'pixels','visibleCrest','paths'))
  }))
  const material=a.materials
  const ramps=material.ramps.map(({nearestBeforeFamilyFilter:b,errorOklab100:e})=>({
    switches:[b.familyChanges,e.familyChanges],rms:[b.rms,e.rms]}))
  const estimates=material.frames.map(f=>f.bySource.estimated.firstHitPixels/f.firstHitPixels)
  const extent=a.sight.extent&&pick(a.sight.extent,'retained','added','empty','rays','iron','copper')
  if(a.sight.extent?.crop)Object.assign(extent,{crop:hash(a.sight.extent.crop),scene:hash(a.sight.extent.scene)})
  return {extent,unsupported:[a.review.unstable,a.play.unstable],unresolved:[a.review.unresolved,a.play.unresolved],
    ...pick(a.revision,'compared','changed','unknown'),regions:a.revision.regions.length,
    stops:a.revision.visits.route.length,dependencies:count(a.layers.dependencies),paths:cost(a.routes),
    cameras:a.images.length,angles:a.images.filter(i=>i.candidates).map(({angle,fit,smallest,min,mean})=>
      ({angle,fit,smallest,min,mean})),signs,ramps,
    swatches:Object.fromEntries(['measured','family','estimated'].map(k=>[k,pick(material.all.bySource[k],'types','blocks')])),
    estimatedFraction:[Math.min(...estimates),Math.max(...estimates)]}
}

function qualify(task,a){
  assert.equal(a.ok,true)
  if(a.verified!=null)assert.equal(a.verified,2588119)
  switch(task){
    case 'analysis':return design(a)
    case 'counter':
      assert.equal(a.contacts.length,24)
      assert(a.inventory.every(o=>o.exact==='TIMEOUT'&&o.observed>=o.needed))
      return {hits:a.contacts.length,...pick(a,'obstructions','verified'),maxErrorMilli:Math.max(...a.contacts.map(c=>c.errorMilli)),
        thresholds:a.inventory.map(t=>pick(t,'needed','observed')),overall:cost(a.overall)}
    case 'gates':
      assert.equal(a.plans.length,3)
      assert.equal(new Set(a.plans.map(t=>t.checksum)).size,1)
      assert(a.plans.every(t=>t.count===1244&&t.volume===28350))
      return {blocks:1244,cells:28350,checksum:hash(a.plans[0].checksum),
        plans:Object.fromEntries(['explicit','template','stamps'].map(way=>[way,cost(a.plans.find(t=>t.way===way).work)]))}
    case 'insignia':{
      const dims=pick(a.checks,'area','runs','boxes','pixels','cells')
      assert.deepEqual(dims,{area:42527,runs:57,boxes:37,pixels:392,cells:225})
      const rows={},costs={}
      for(const [key,calls] of Object.entries({rectangles:43,picks:14,polygon:2,any:2,half:2,all:2})){
        const c=costs[key]=cost(a.costs[key])
        assert.equal(c.calls,calls)
        assert.equal(c.errors+c.mediaB,0)
        if(key==='rectangles'||key==='picks')continue
        const frame=rows[key]=pick(a.rows[key],'want','painted','both','missed','extra','error')
        frame.cells=key==='polygon'?dims.cells:count(a.rows[key].cells)
        assert.equal(frame.want,25324)
        assert.equal(frame.missed,frame.want-frame.both)
        assert.equal(frame.extra,frame.painted-frame.both)
        assert.equal(frame.error,frame.missed+frame.extra)
      }
      assert.equal(rows.all.extra,0)
      assert(rows.half.error<Math.min(rows.polygon.error,rows.all.error,rows.any.error))
      const boundaries=pick(a.checks.boundaries,'total','selected')
      assert.deepEqual(boundaries,{total:877394,selected:222301})
      return {...dims,coordinates:hash(a.checks.hash),boundaries,rows,costs}
    }
    case 'aperture':{
      assert.equal(a.renders,1152)
      assert.equal(a.rows.length,18)
      let improved=0
      const pair=xy=>{assert.equal(xy.length,2);return xy.map(count)}
      const layouts=a.rows.map(({seed,pixels,projected,deeper,checks},i)=>{
        assert.equal(seed,i)
        assert.equal(checks.length,3)
        const [p,q]=pair(projected)
        assert(p>0&&q>0)
        const value=([x,y])=>x*q+y*p
        const score=checks.map(({pick:blocks,gain,reuseGain,best},j)=>{
          assert(blocks.length<=2&&new Set(blocks).size===blocks.length&&blocks.every(b=>count(b)<6))
          assert.equal(value(pair(gain)),count(best))
          assert(value(pair(reuseGain))<=best)
          if(!j)assert.deepEqual(gain,reuseGain)
          else if(value(reuseGain)<best)improved++
          return {blocks:blocks.map(count),gain:pair(gain),...(j?{reuseGain:pair(reuseGain)}:{})}
        })
        return {projected:[p,q],pixels:pair(pixels),deeper:count(deeper),score}
      })
      return {renders:a.renders,improved,layouts}
    }
    case 'protection':{
      assert.deepEqual(a.orders,['ABC','BCA','CAB','CBA','ACB','BAC'])
      const levels=v=>{
        assert.equal(v.length,24)
        const times=v.map(count).sort((a,b)=>a-b)
        return [times[11],times[22]]
      }
      const arms={}
      for(const key of 'ABC'){
        const {selection,checks}=a.rows[key]
        const {us,input,result}=a.timings[key]
        const picked=pick(selection,'cells','pixels','unprovenCells','excludedCells')
        assert.equal(picked.cells+picked.unprovenCells+picked.excludedCells,124)
        assert.deepEqual(checks.map(v=>v.width),[240,384])
        const reverse=checks.map(({width,pixels})=>{
          assert.equal(pixels.length,85)
          const affected=pixels.map(count).filter(Boolean).length
          if(key==='C')assert.equal(affected,0)
          if(key==='A')assert(affected>0)
          return {width,affected,max:Math.max(...pixels)}
        })
        arms[key]={...picked,reverse,us:levels(us),input:input&&levels(input),result:result&&levels(result),
          tokens:input&&levels(input.map((v,i)=>v+result[i]))}
      }
      return {poses:85,perArm:24,...arms}
    }
    case 'instances':
      return {parts:a.parts.length,hits:sum(a.parts.map(t=>t.matches.length)),...pick(a,'cells','changed','overrides','preserved'),
        core:cost(a.core)}
    case 'orientation':
      assert.equal(a.operations.length,8)
      if(a.limited==null){
        // Earlier control with all-or-none orientation checks.
        assert.equal(a.blocked,a.reasons.unknownCollision+a.reasons.noVerifiedOrbit)
        return {completeOrbits:true,...pick(a,'states','blocked'),
          ...pick(a.reasons,'unknownCollision','noVerifiedOrbit'),
          turns:a.operations.map(t=>({mirror:t.mirror,...pick(t,'rotate','checked','sameName','differentName','paperWrongShape')}))}
      }
      assert.equal(a.reasons.unknownCollision,a.blocked)
      assert.equal(a.reasons.limited,a.limited)
      return {...pick(a,'states','blocked','limited'),...pick(a.reasons,'unknownCollision'),
        turns:a.operations.map(t=>{
          assert.equal(t.checked,t.sameName+t.differentName)
          assert.equal(t.segments,48)
          return {mirror:t.mirror,...pick(t,'rotate','checked','segments','directions','sameName','differentName','paperWrongShape','differentSolid')}
        })}
    case 'integrated':return series(a)
    case 'whole':case 'layers':case 'templates':case 'revisions':return construction(a)
    default:throw Error('Unknown replay family')
  }
}

function product(d){
  assert.equal(d.status,'pass')
  if(d.task==='motion'){
    const trials=d.checks.map(([x])=>x).filter(s=>s.reference)
    assert.equal(trials.length,8,'motion requires --reference')
    assert(trials.every(s=>s.stop==='settled'&&s.reference.matched>=5&&s.reference.end<.005&&s.reference.furthest<.005
      &&s.reference.sentError<.005&&s.reference.observedError<.00001&&s.preview&&s.clientPreview))
    const control=d.checks.map(([s])=>s.afterTransfer).find(Boolean)
    if(control){
      assert(control.step===13&&control.offset>.02&&control.matched+1===control.points)
      assert(trials.every(s=>s.reference.back<.005&&s.reference.replay<.00001&&s.reference.matched===s.reference.points))
    }
    const trace=t=>t&&{...pick(t,'raw','kept','rawBytes','bytes'),max:t.max}
    return {afterTransfer:control&&{...pick(control,'step','points','matched'),offset:control.offset,gap:control.gap},
      poses:trials.map(({name,delta,steps,reference:r,preview,clientPreview,standard,polls,sharedTicks})=>({
      name,delta,steps,polls,sharedTicks,...pick(r,'points','matched'),once:r.once,end:r.end,path:r.furthest,
      gap:r.gap,back:r.back,replay:r.replay,
      sent:r.sentError,observed:r.observedError,preview:trace(preview),clientPreview:trace(clientPreview),standard:trace(standard)
    }))}
  }
  if(d.task==='revisions'){
    const [{blockLight,observer}]=d.checks.find(([s])=>s.blockLight)
    // The final control is beyond the observer radius.
    assert.deepEqual([...blockLight,null],observer)
    const fixtures=d.checks.find(([s])=>String(s).includes('survival fixtures'))
    const [gate]=d.checks.find(([s])=>s.sceneCells)
    return {light:blockLight.length,fixtures:count(Number.parseInt(fixtures[0])),
      garden:count(gate.sceneCells),before:gate.gateBefore.map(count),after:gate.gateAfter.map(count)}
  }
  if(d.task==='silkport'){
    const row=prefix=>d.checks.findLast(([s])=>s.startsWith(prefix)).slice(1)
    const [groups,packets,blocks]=row('verified station')
    const [visible,hidden,samples]=row('approach visible')
    const [cells,vetoed,changed]=row('painted from')
    const [verified,corrections]=row('restored entire')
    assert.equal(sum(corrections),0)
    const trip=d.checks.find(([s])=>s.startsWith('four overlapping captures'))
    if(trip)assert.deepEqual(trip.slice(1),[10,verified])
    const read=trip?{legs:6,tiles:4,calls:1}:undefined
    const region=d.checks.find(([s])=>s.startsWith('protected eye region'))
    let deck
    if(region){
      const [,protectedCells,front,control,protectedRear]=region
      assert.equal(control.length,8)
      assert.equal(protectedRear.length,8)
      assert(control.some(Boolean)&&sum(protectedRear.map(count))===0)
      deck={cells:count(protectedCells),changed:front.map(count),control:control.map(count),reverse:protectedRear}
    }
    return {groups,packets,blocks,verified,corrections,read,walk:{visible,hidden,samples},selection:{cells,vetoed,changed},deck}
  }
  if(d.task==='capacity'||d.task==='lab')return {checks:d.checks.length}
  if(d.measurements){
    assert.equal(d.cycles,5,'rerun discovery without --quick')
    assert.equal(d.measurements.length,80)
    const {A,B,C,D}=d.arms
    assert.equal(B.binary,d.binary)
    assert.equal(C.focus,'design')
    assert.equal(D.focus,'play')
    const summary=arm=>({...pick(arm,'tools','bytes'),tokens:arm.tokens,us:arm.us.map(count),rss:arm.rss?.map(count)})
    return {baseline:hash(A.binary),order:d.order,cycles:d.cycles,control:summary(A),full:summary(B),design:summary(C),play:summary(D)}
  }
  if(d.samples){
    assert.equal(d.rounds,10,'rerun without --quick')
    assert.equal(d.samples.length,Object.keys(d.results).length*4*d.rounds)
    const catalog=entry=>({bytes:count(entry.catalogBytes),tokens:entry.catalogTokens})
    const {A,B,scopes,setupB,results,samples,transport}=d
    return {baseline:hash(A.binary),catalog:{A:catalog(A),B:catalog(B),design:catalog(scopes.design),play:catalog(scopes.play)},
      setupB,results,transport,
      us:Object.fromEntries(Object.keys(results).map(name=>[name,samples.filter(m=>m.task===name).map(m=>count(m.us))]))}
  }
  if(d.outputs){
    assert.equal(d.outputs.length,4,'use TICKBRIDGE_RENDER_CONTROL')
    const images=Object.keys(d.outputs[0].images)
    const digest=row=>images.map(k=>hash(row.images[k].sha256))
    const baseline=hash(d.outputs[0].binary)
    assert.deepEqual(d.outputs.map(o=>o.binary),[baseline,d.binary,d.binary,baseline])
    const frames=digest(d.outputs[0])
    for(const row of d.outputs){
      assert.deepEqual(Object.keys(row.images),images)
      assert.deepEqual(digest(row),frames)
      assert.equal(row.cost.calls,images.length*11)
      for(const image of Object.values(row.images)){
        assert.equal(image.samplesMs.length,10)
        assert(image.samplesMs.every(n=>Number.isFinite(n)&&n>=0))
      }
    }
    const proof=checksum('sha256',JSON.stringify([images,frames]))
    const times=(key,i)=>[d.outputs[i],d.outputs[3-i]].flatMap(row=>row.images[key].samplesMs).sort((a,b)=>a-b)
    const p=(k,i)=>[times(k,i)[9],times(k,i)[18]]
    const previews=d.outputs[0].images[images[0]].photo
    let preview
    if(previews){
      assert.deepEqual(images,['silkport','headland','whale'])
      assert(d.outputs.every(o=>o.cost.calls===33))
      preview=Object.fromEntries(images.map(k=>{
        const values=d.outputs.map(o=>o.images[k])
        const photo=hash(values[0].photo)
        for(const v of values){
          assert.equal(v.photo,photo)
        }
        const cpuMs=values.every(v=>Number.isFinite(v.cpuMs)&&v.cpuMs>=0)?values.map(v=>v.cpuMs):undefined
        const rss=values.every(v=>v.rss!=null)?values.map(v=>count(v.rss)):undefined
        return [k,{photo,cpuMs,rss}]
      }))
    }
    return {baseline,proof,calls:count(d.outputs[0].cost.calls),preview,
      binaryBytes:d.outputs.slice(0,2).map(o=>count(o.bytes)),serverUs:d.outputs.map(o=>count(o.cost.totalUs)),viewMs:Object.fromEntries(images.map(k=>[k,[p(k,0),p(k,1)]]))}
  }
  throw Error('Unsupported report')
}

function vanilla(folder){
  const read=name=>load(join(folder,name+'.json'))
  if(existsSync(join(folder,'departures.json'))){
    const {version,jar,binaries:bins,source,quick,rows}=read('departures')
    assert(!quick&&bins.length<=2&&bins.length>0&&rows.length===12*bins.length+1)
    assert.equal(new Set(bins).size,bins.length)
    const last=bins.length-1
    let i=0
    for(let n=0;n<6;n++){
      for(const idle of (n%2?[9,0]:[0,9])){
        for(const j of (last?(n%2?[1,0]:[0,1]):[0])){
          const r=rows[i++]
          assert.deepEqual([r.index,r.idle,r.delay],[j,idle,200+n%3*60])
          assert(Number.isFinite(r.error)&&r.error>=0&&typeof r.early==='boolean')
          assert(count(r.bytes)>0&&Number.isFinite(r.ms)&&r.ms>0)
          if(r.reset)assert(r.early&&['ECONNRESET','EPIPE','ECONNABORTED'].includes(r.reset))
          if(j===last)assert(r.error<1e-6&&r.source==='stats'&&!r.early)
        }
      }
    }
    const slow=rows.at(-1)
    assert.deepEqual([slow.index,slow.idle,slow.delay,slow.early,slow.source],[last,0,1200,true,'noReply'])
    const arms=bins.map((binary,index)=>({
      binary:identify(binary),
      groups:[0,9].map(idle=>{
        const chosen=rows.slice(0,-1).filter(r=>r.index===index&&r.idle===idle)
        return {idle,early:chosen.filter(r=>r.early).length,resets:chosen.filter(r=>r.reset).length,
          saved:chosen.filter(r=>r.error<1e-6).length,
          waitsUs:chosen.map(r=>count(Math.round(r.ms*1000))),errors:chosen.map(r=>r.error)}
      })
    }))
    return {task:'departures',version,jar:hash(jar),source:hash(source),arms,
      delaysMs:[200,260,320,200,260,320],silent:{delayMs:1200,source:'noReply',waitUs:count(Math.round(slow.ms*1000))}}
  }
  if(existsSync(join(folder,'queries.json'))){
    const {version,binary,source,hashes,arms,quick,status}=read('queries')
    assert(!quick&&status==='pass')
    assert.deepEqual(arms.map(r=>r.kind),['control','current','current','control'])
    const baseline=hash(arms[0].binary)
    const cases={}
    for(const name of ['open','slab','rise','detour','far','local','region','large']){
      const rows=arms.map(a=>{
        assert.equal(a.status,'pass')
        assert.equal(a.binary,a.kind==='control'?baseline:binary)
        const r=a.cases[name]
        assert.equal(r.n,400)
        assert.equal(r.samples.length,r.n)
        assert(r.samples.every(t=>Number.isFinite(t)&&t>=0))
        assert(Number.isFinite(r.handlerUs)&&r.handlerUs>=0)
        return r
      })
      const pair=i=>{
        const times=[...rows[i].samples,...rows[3-i].samples].sort((a,b)=>a-b)
        return {ms:[times[399],times[759]],handlerUs:[rows[i].handlerUs,rows[3-i].handlerUs]}
      }
      cases[name]={sha256:hash(hashes[name]),A:pair(0),B:pair(1)}
    }
    let bursts
    if(arms.some(arm=>arm.bursts)){
      const sample=rows=>{
        assert(rows.every(r=>r.n===100&&r.samples.length===100))
        const seq=rows.flatMap(r=>r.samples).sort((a,b)=>a-b)
        assert(seq.every(n=>Number.isFinite(n)&&n>=0))
        return [seq[99],seq[189]]
      }
      bursts={}
      const proof=arms[0].burstProof
      for(const row of arms)assert.deepEqual(row.burstProof,proof)
      for(const name of ['slab','rise','detour']){
        assert.equal(proof[name].length,2)
        assert(proof[name].map(count).every(v=>v>0))
      }
      for(const key of ['4-0','16-0','16-4']){
        const pair=i=>{
          const rows=[arms[i].bursts[key],arms[3-i].bursts[key]]
          return {paths:sample(rows.map(r=>r.paths)),status:sample(rows.map(r=>r.status))}
        }
        bursts[key]={A:pair(0),B:pair(1)}
      }
    }
    if(arms.some(arm=>arm.resources)){
      assert(bursts)
      const pair=i=>[arms[i],arms[3-i]].map(arm=>pick(arm.resources,'cpuUs','rss'))
      return {task:'queryResources',version,source:hash(source),baseline,binary:identify(binary),A:pair(0),B:pair(1)}
    }
    return {task:'queries',version,source:hash(source),baseline,binary:identify(binary),n:800,cases,bursts,work:bursts&&Object.fromEntries(['slab','rise','detour'].map(k=>[k,arms[0].burstProof[k]]))}
  }
  if(existsSync(join(folder,'batches.json'))){
    const {version,binary,source,arms,status}=read('batches')
    assert.equal(status,'pass')
    assert.deepEqual(arms.map(r=>r.kind),['control','current','current','control'])
    const baseline=hash(arms[0].binary)
    for(const arm of arms){
      assert.equal(arm.status,'pass')
      assert.equal(arm.binary,arm.kind==='control'?baseline:binary)
      assert.equal(arm.trials,512,'rerun batches without --quick')
      assert.equal(arm.samples.latency.length,arm.trials)
      assert.equal(arm.samples.replay.length,64)
    }
    function pair(i){
      const samples=[arms[i],arms[3-i]]
      function quantiles(values){
        const sorted=values.toSorted((a,b)=>a-b)
        assert(sorted.every(t=>Number.isFinite(t)&&t>=0))
        return [.5,.95].map(q=>sorted[Math.ceil(q*sorted.length)-1])
      }
      const time=key=>quantiles(samples.flatMap(row=>row.samples[key]))
      return {ms:time('latency'),replayMs:time('replay'),runs:samples.map(row=>({
        ms:quantiles(row.samples.latency),replayMs:quantiles(row.samples.replay),
        handler:row.handler&&{new:pick(row.handler.new,'us','textBytes'),replay:pick(row.handler.replay,'us','textBytes')},
        cpuUs:row.cpuMs==null?null:count(Math.round(row.cpuMs*1000)),
        rss:row.finalRss==null?null:count(row.finalRss)
      }))}
    }
    return {task:'batches',version,source:hash(source),baseline,binary:identify(binary),
      calls:1024,replays:128,predicates:24,A:pair(0),B:pair(1)}
  }
  const {version,binary,jar,source,rounds,retries,rows}=read('stream')
  assert.equal(rounds,160,'rerun stream without --quick')
  assert.equal(rows.length,2*rounds+1)
  const loads=key=>rows.map(r=>count(r[key].loaded))
  const peak=Math.max(...loads('LabAlice'),...loads('LabBob'))
  assert(peak<=169)
  const received=rows.map(r=>count(r.LabBob.received))
  assert(received.slice(1).every((n,i)=>n-received[i]>=4))
  const memory=rows[0].rss!=null?rows.map(r=>count(r.rss)):null
  return {task:'stream',version,jar:hash(jar),source:hash(source),binary:identify(binary),rounds,
    retries:count(retries),peakColumns:peak,received:received.at(-1),
    rss:memory&&{start:memory[0],end:memory.at(-1),peak:Math.max(...memory)}}
}

const binaries=[]
function identify(binary){
  if(!binaries.includes(hash(binary)))binaries.push(binary)
  return binaries.indexOf(binary)
}
assert.equal(new Set(runs).size,runs.length,'Duplicate input would bias a paired comparison')
const reports=runs.map(name=>{
  assert.equal(name,basename(name))
  if(/^vanilla-\d+\.\d+(?:\.\d+)?-[\w-]{6}$/.test(name))return vanilla(join(root,'runtime','matrix',name))
  const [,task,profile]=/^([a-z]+)(?:-(26[134]))?-[A-Za-z0-9_-]{6}$/.exec(name)??[]
  assert(task,'Use a single replay directory name')
  if(profile||['design','render','discovery'].includes(task)){
    const d=load(join(root,'runtime','matrix',name,'report.json'))
    if(profile){
      assert.equal(d.task,task)
      assert.equal(String(d.profile),profile)
    }
    return {task,profile,binary:identify(d.binary??d.B.binary),...product(d)}
  }
  const folder=join(root,'runtime','asterfall',name)
  const session=load(join(folder,'session.json'))
  const a=load(join(folder,'audit.json'))
  assert.equal(session.version,'26.3')
  if(task==='integrated'){
    const trace=readFileSync(join(folder,'calls.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s))
    assert.deepEqual(trace.flatMap(r=>r.error?[r.error]:[]),['STALE_MARKER','STALE_MARKER'])
    assert.equal(trace.length,a.measures.overall.calls)
  }
  return {task,binary:identify(session.executable),catalogTokens:session.catalog.tokens,...qualify(task,a)}
})
// Optional unchanged historical scripts, run in a separate study folder.
// Keep no raw server output, coordinates, logs or player identifiers.
if(originals){
  const read=(name,file)=>load(join(originals,'probe-'+name,file+'.json'))
  const ids=['time','tnt','axe']
  const builds=ids.map(id=>identify(read(id,'session').executable))
  assert.equal(new Set(builds).size,1)
  const [time,tnt,axe]=ids.map(id=>read(id,'audit'))
  assert([time,tnt,axe].every(r=>r.compact&&r.n===2))
  assert(time.rejoined&&time.grace&&time.bonus&&time.result==='AF_RESULT winner=draw placed=24')
  assert.equal(time.moments.length,25)
  const changes=[]
  for(const sample of time.moments){
    assert(['SURVIVAL','SPECTATOR','ADVENTURE'].includes(sample.mode))
    assert.equal(sample.errors,0)
    if(sample.mode!==changes.at(-1)?.mode)changes.push({tick:count(sample.relative),mode:sample.mode})
  }
  assert.deepEqual(changes.map(r=>r.mode),['SURVIVAL','SPECTATOR','ADVENTURE'])
  assert(tnt.ok&&tnt.restored&&tnt.cleared&&tnt.remaining===0)
  assert.deepEqual(tnt.reset.blocks,tnt.original.blocks)
  assert.deepEqual(tnt.blast.blocks,tnt.built.blocks.with(1,'air'))
  assert.equal(axe.geometry,'AF_CHECK cells=82088 mismatch=0')
  assert.deepEqual(axe.before,axe.after)
  assert.deepEqual(axe.after,axe.reset)
  assert.equal(axe.axe.filter(s=>s.endsWith('item=DENY')).length,2)
  reports.push({task:'originals',binary:builds[0],probes:time.moments.length,changes,bedInterval:time.autoBed.map(count),
    reconnected:true,draw:true,grace:true,inventoryErrors:0,corrections:Math.max(...time.moments.map(s=>count(s.corrections))),
    tntReset:true,toolDenied:2,unchangedNonAir:82088})
}
// Re-expand only the shared layout field. This compares serializations
// of the same versioned records, not memory allocated by a running client.
function storage(){
  const folder=join(root,'native','data')
  const rows=[]
  for(const name of readdirSync(folder).filter(n=>/^\d+\.zlib$/.test(n)).sort()){
    const data=readFileSync(join(folder,name))
    const json=inflateSync(data)
    const registry=JSON.parse(json)
    const {layouts,blocks,states}=registry
    assert(blocks.every(b=>b.length===13)&&layouts.every(l=>l.length===8),'registry format changed')
    const used=new Set()
    const unpacked=blocks.map(([id,start,safe,rgb,key,d,studio,palette,through,samples,friction,speed,bounce])=>{
      used.add(key)
      const [props,geometry,floors,motion,turns,outline,features,occlusion]=layouts[key]
      return [id,start,safe,rgb,props,d,studio,palette,through,geometry,floors,motion,turns,samples,
        outline,friction,speed,features,occlusion,bounce]
    })
    assert.equal(used.size,layouts.length)
    const plain={...registry,blocks:unpacked}
    delete plain.layouts
    const repeated=Buffer.from(JSON.stringify(plain))
    rows.push({file:name,states,blocks:blocks.length,layouts:layouts.length,
      raw:[repeated.length,json.length],packed:[deflateSync(repeated,{level:9}).length,data.length]})
  }
  return rows
}
const data=JSON.stringify({binaries,tokenizer:'o200k_base when present',tables:tables?storage():undefined,reports},null,2)+'\n'
if(out)writeFileSync(out,data,{flag:'wx'})
else process.stdout.write(data)
