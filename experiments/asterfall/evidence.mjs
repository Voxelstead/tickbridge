// Curate the original campaign. The public evidence folder is self-contained.
// New campaign runs go to runtime unless --save is explicitly requested.
// Only aggregate counters, pinned fixtures and the allowlisted scalar fields
// below may leave the working directory. Never copy logs or whole sessions.
import {join} from 'node:path'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {work,dir,quant,read,sum,totals,sha} from './mcp.mjs'
import {readAtlas} from './atlas.mjs'
import {state,xyz,Y} from './canvas.mjs'
const folder=join(process.argv.includes('--save')?dir:work,'evidence')
mkdirSync(folder,{recursive:true})
const json=(id,file='audit')=>read(join(work,id,file+'.json'))
const rows=id=>readFileSync(join(work,id,'calls.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s))
const audit=id=>json(id)
const select=(obj,...keys)=>Object.fromEntries(keys.map(k=>[k,obj[k]]))
const group=(arr,f)=>Object.fromEntries(Object.entries(Object.groupBy(arr,f)).map(([k,v])=>[k,v.length]))
const write=(name,object,pretty=2)=>{
  const raw=JSON.stringify(object,null,pretty)+'\n'
  assert(!/Lab(?:Alice|Bob|Cara|Dino|Ember|Finn|Grace|Hugo)|[a-z]:[\\/]|\/Users\/|\/home\/|localhost|127\.0\.0\.1|\b[0-9a-f]{8}-[0-9a-f]{4}-|"(?:auth|session|secret|key|token|keypair|nonce|uuid|username|manifest|marker|cmd|path)"\s*:/i.test(raw))
  writeFileSync(join(folder,name+'.json'),raw)
  console.log(name,Buffer.byteLength(raw),sha(raw))
}

const session=json('final2','session')
const binaries={stock:session.executable,codec:json('crew2','session').executable,combined:json('siege2','session').executable,
  steps:json('climb1','session').executable,sight:json('sight2','session').executable,fine:json('jewel2','session').executable,
  template:json('copy7','session').executable,revise:json('change1','session').executable,digest:json('change2','session').executable,aim:json('sightline6','session').executable}
const variant=id=>{
  const hash=json(id,'session').executable
  const tag=Object.keys(binaries).find(t=>binaries[t]===hash)
  assert(tag,id+' unknown build')
  return tag
}
const environment={revision:'69c72445a99e18aa2ee49eacab456cffe33c0633',java:25,paper:'26.3-277',protocol:777,
  ...select(session,'lock','node','platform','tokenizer','version','profile'),binaries,
  startup:{...select(session,'initUs','listUs'),tools:session.catalog.tools.length,...select(session.catalog,'bytes','tokens')}}
const geometry=json('','geometry-review')
const {routes,shapes,diamondToCentre}=json('','routes')
const arena={...geometry,shapes,routes:routes.map(r=>select(r,'team','name','steps','blocks')),
  sideToCentre:Array.isArray(diamondToCentre)?diamondToCentre.map(r=>select(r,'steps','blocks')):select(diamondToCentre,'steps','blocks')}
const shipped=json('','geometry-play')
const initial=readAtlas('atlas2'),safe=readAtlas('atlas5')
assert.equal(initial.size,safe.size)
const changes=[]
for(const [k,id]of safe){
  const before=initial.get(k)
  assert(before)
  if(before!==id){
    const [x,y,z]=xyz(k)
    changes.push({at:[x,y+Y,z],from:state(before).key,to:state(id).key})
  }
}
arena.playable={...select(shipped,'sha','schematic','blocks','states','materials','size','volume'),
  changes,routes:json('','routes-play').routes.map(r=>select(r,'team','name','steps','blocks'))}
const pilot=json('pilot','findings')
const cases=audit('cases1')
const design={
  gate:pilot.gate,revision:pilot.tests.revision,revisionCost:json('pilot','summary').revision,
  diagonal:pilot.tests.diagonal,cache:pilot.tests.retained,limits:cases.bounds,orientation:cases.revision,undo:cases.undo,
  noOp:select(cases.noOp,'state','writes'),palette:audit('palette2'),delta:json('','revision')
}
const orientation=audit('orient2')
assert.deepEqual(orientation,audit('orient3'))
assert.equal(orientation.lookup.sha,sha(readFileSync(join(work,'turns.bin'))))
design.orientation=orientation
design.reuse={}
for(const id of ['copy4','copy5','copy7']){
  const a=audit(id),run=rows(id),main=run.filter(t=>['build','import'].includes(t.phase))
  assert(a.ok&&a.proof.differences===0)
  assert.equal(variant(id),a.kind==='template'?'template':'stock')
  assert.deepEqual(totals(main),a.build)
  assert.equal(main.filter(t=>t.tool==='construct'&&t.effect==='serverObserved'&&t.verified===311).length,4)
  assert.equal(a.proof.schematic,audit('copy4').proof.schematic)
  design.reuse[a.kind]={...a,variant:variant(id)}
}
// Publish layer ordinals only. Do not copy private filesystem path fields.
const ordinals=({loads,trips,searched,path})=>{
  assert(Array.isArray(path)&&path.length===16&&path.every(n=>Number.isInteger(n)&&n>=0&&n<16))
  return {loads,trips,searched,order:path}
}
const early=rows('instance3')
const stages=json('instance3','stages')
const attempt=audit('instance3')
const committed=early.filter(r=>r.tool==='construct')
assert(!attempt.ok&&attempt.placements.length+1===stages.length&&committed.length===stages.length)
assert.equal(sum(committed,'verified'),stages.at(-1)[0])
assert(committed.every(t=>t.effect==='serverObserved'&&t.changed===t.verified))
const last=early.filter(r=>r.phase==='support').slice(-2)
assert(last[0].effect==='observed'&&last[1].tool==='logs'&&!last[1].error)
design.journalGap={variant:variant('instance3'),plan:ordinals(attempt.plan),stage:stages.length,stages,
  confirmed:committed.map(t=>t.verified),done:attempt.placements.length,steps:last,checkedAfterStop:true}
const baseline=rows('order2')
const masters=read(join(json('order2','run.local').folder,'tiles.json'))
design.instances={files:{files:masters.length,bytes:sum(masters,'bytes'),station:baseline.filter(t=>t.phase==='station'&&t.tool==='scenario').length,
  build:totals(baseline.filter(t=>t.phase==='per-tile')),
  withTravel:totals(baseline.filter(t=>t.phase==='per-tile'||t.phase==='station'&&t.tool==='scenario'))}}
for(const id of ['instance1','instance2','instance4']){
  const a=audit(id),run=rows(id),build=run.filter(t=>t.phase==='build')
  assert.equal(variant(id),'template')
  assert(a.ok&&a.serverBeforeRestart&&a.serverAfterRestart)
  assert.equal(a.map,shipped.sha)
  assert.deepEqual(totals(build),a.build)
  assert.deepEqual(totals(run.filter(t=>['build','station'].includes(t.phase))),a.withTravel)
  assert.equal(sum(build.filter(t=>t.tool==='construct'&&t.effect==='serverObserved'),'verified'),shipped.blocks)
  assert.equal(run.filter(t=>t.phase==='support'&&t.effect==='observed').length,a.placements.length)
  assert.equal(a.misses,run.filter(t=>t.error==='STALE_REGION').length)
  assert.equal(a.misses,a.all.errors)
  design.instances[a.style]={...a,plan:a.plan&&ordinals(a.plan),variant:variant(id),toolCalls:group(build,r=>r.tool)}
}
const builds={}
for(const id of ['boxes1','ribbons1','build3','final2','play1','order1','order2']){
  const d=audit(id),all=rows(id),core=all.filter(t=>t.phase==='per-tile')
  const edits=core.filter(t=>t.tool==='construct')
  assert(d.status==='pass'&&d.serverBeforeRestart&&d.serverAfterRestart)
  assert(edits.every(e=>e.effect==='serverObserved'&&e.changed===e.verified))
  assert.equal(sum(edits,'verified'),d.total)
  const result={
    variant:variant(id),...select(d,'map','style','total','throughSecondPlayerMs','serverBeforeRestart','serverAfterRestart'),
    tiles:d.tiles.length,edits:edits.length,serverUs:sum(edits,'serverUs'),
    phases:group(all,r=>r.phase),all:totals(all),core:totals(core),
    toolCalls:group(core,r=>r.tool),secondWaits:all.filter(t=>t.phase==='second-player'&&t.tool==='wait').length,
    sampled:sum(d.groups,'samples'),identicalViews:d.tiles.filter(t=>t.identicalPreview).length
  }
  if(d.stages){
    result.order=d.order
    result.stages=d.stages
    const probes=all.filter(t=>t.phase==='support')
    assert.equal(probes.length,2*d.stages.length)
    assert(probes.every(t=>!t.error&&(t.tool==='logs'||(t.tool==='act'&&t.effect==='observed'))))
  }
  builds[id]=result
}
const layer=audit('layers1')
assert(layer.ok)
design.layers={...layer,variant:variant('layers1'),total:totals(rows('layers1')),plans:json('layers1','summary').plans}
design.owned={}
for(const [kind,id]of Object.entries({verbose:'change1',cross:'change2',compact:'change3',draft:'change4'})){
  const a=audit(id),run=rows(id)
  assert(a.ok&&a.newMarker)
  assert.equal(a.executable,binaries[variant(id)])
  for(const cycle of a.cycles){
    const counted=run.filter(r=>r.phase===cycle.tag)
    const station=counted.filter(r=>r.tool==='act')
    const edits=counted.filter(r=>r.tool==='construct')
    assert(edits.every(r=>r.effect==='serverObserved'&&r.verified===r.changed))
    assert.equal(sum(edits,'verified'),cycle.targets)
    assert.equal(station.length,cycle.posts)
    cycle.stationUs=sum(station,'us')
    cycle.phases=group(counted,r=>r.tool)
    cycle.total=totals(run.filter(r=>r.phase===cycle.tag||r.phase===cycle.tag+'-review'))
  }
  design.owned[kind]={...a,variant:variant(id)}
}
const interruption=audit('change5')
const continuation=rows('change5')
design.resume={...select(interruption,'studio','executable','first','ok','guards','newMarker','interruption'),variant:variant('change5')}
for(const step of design.resume.interruption){
  const events=continuation.filter(r=>r.phase===step.tag)
  const writes=events.filter(r=>r.tool==='construct')
  assert(writes.every(e=>e.effect==='serverObserved'&&e.changed===e.verified))
  assert.equal(sum(writes,'verified'),step.verified)
  assert.equal(writes.length,step.writes)
  assert.deepEqual(totals(events),step.measured)
  step.tools=group(events,r=>r.tool)
}
const trace=rows('build1')
const divergence={attempt:trace.filter(r=>r.id>=149&&r.id<=151).map(a=>select(a,'id','tool','phase','changed','verified','effect','us')),
  afterRestart:json('build1-readback','readback').map(x=>select(x,'tile','compared','changed','unknown'))}
const readback={}
for(const id of ['atlas1','atlas2','atlas3','atlas4','aftergame','atlas5','playproof','orderproof','instanceproof1','instanceproof2','instanceproof4']){
  const {tiles,...d}=json(id,'proof')
  assert(tiles.every(t=>!t.unknown&&!t.changed))
  const all=['owner','reader0','reader1'].flatMap(role=>rows(id+'/'+role))
  readback[id]={...d,variant:variant(id+'/owner'),exports:tiles.filter(t=>!!t.file).length,phases:group(all,r=>r.phase),
    all:totals(all),geometryOnly:totals(all.filter(t=>['survey','export'].includes(t.phase)))}
  assert.equal(d.digest,sha(readFileSync(join(work,id,'Asterfall-26.3.schem'))))
}
assert.equal(geometry.schematic,readback.atlas3.digest)
const proof=rows('paired1')
for(const [id,resident] of [['lens1',false],['lens2',true]]){
  const pair=audit(id)
  assert.equal(!!pair.resident,resident)
  assert.equal(pair.exe,binaries.combined)
  assert.equal(pair.pixels,audit('lens1').pixels)
}
const pairs={
  gate:audit('paired1').log.map(v=>{
    assert.equal(v.calls,v.end-v.start)
    assert.equal(v.argT,sum(proof.slice(v.start,v.end),'argT'))
    return select(v,'kind','us','serverUs','calls','argT','bodyT','inB','outB')
  }),
  camera:audit('lens1').log,primed:audit('lens2').log
}
const experiments={}
for(const [k,samples] of Object.entries(pairs)){
  const split=Object.groupBy(samples,r=>r.kind)
  const result=experiments[k]={}
  for(const [kind,runs] of Object.entries(split)){
    assert.equal(runs.length,20)
    const v=result[kind]={n:runs.length}
    const complete=runs.map(r=>({...r,totalT:r.argT+r.bodyT}))
    for(const field of Object.keys(complete[0]).filter(v=>v!=='kind'))
      v[field]=[.5,.95].map(p=>quant(complete.map(r=>r[field]),p))
  }
}
const orbit=json('atlas2','orbit')
const joinProof=audit('fusion3')
const scene={orbit:{...select(orbit,'count','search','coarse','final'),...select(orbit.evaluation,'studio','frame4','shot0')},
  start:audit('walk3').views[0],limited:audit('walk2').longSection,
  join:{...select(joinProof,'eye','fov','pixels','tiles','baseline','centre','retained','added','different','empty','identicalControl'),
    contributing:joinProof.contributions.length},
  before:select(audit('panel2'),'executable','matching','differences','edges','probe'),
  after:select(audit('panel4'),'executable','matching','differences','edges','probe','alias','pixels')}
scene.sight=audit('sight2')
scene.sight.frames=scene.sight.frames.map(({key,...rest})=>({view:key,...rest}))
scene.pendant=audit('jewel1')
scene.pendantFine=audit('jewel2')
scene.fineTables=json('','fine1')
scene.rgb=audit('lens2').pixels
const stairs={}
for(const [key,caseId,climbId] of [['baseline','cases1','climb0'],['candidate','cases2','climb1'],['fine',null,'climb2']]){
  const d=audit(climbId)
  stairs[key]={variant:variant(climbId),reducer:caseId?audit(caseId).routes.map(v=>select(v,'kind','route','expanded','result')):undefined,
    ...select(d,'passed','corrections','done'),
    legs:d.legs.filter(v=>v.which!=='walk').map(v=>select(v,'which','at','route','expanded','effect','ok'))}
}
const failures={
  boot:select(rows('duel1').find(v=>v.error),'tool','error','us'),
  emptyInventory:[audit('aux1'),audit('aux2')],
  launch:{first:json('duel4','post-errors').events.filter(e=>e.kind==='inventoryUnknown').length,
    forge:json('duel4','inventory').metrics.inventoryErrors},
  menu:audit('duel5').steps.find(v=>!v.success),
  disconnect:[json('duel6','bridge18'),json('duel7','bridge18')],
  causes:json('duel7','status-bridge18').players.map(p=>p.lastError),
  scoreKeys:json('duel11','spawn').hud.scores.map(s=>s[1]),
  menuFields:Object.keys(json('duel11','market').menu.items[0])
}
const play={}
for(const id of ['crew2','crew3','siege2','siege3']){
  const d=audit(id),all=rows(id),bridge=all.filter(t=>t.phase.startsWith('bridges-')&&t.tool==='scenario')
  const effects=bridge.flatMap(t=>json(id,t.phase).steps.map(s=>typeof s==='string'?s:s.effect.status))
  assert.equal(effects.length,300)
  assert(effects.every(e=>e==='serverObserved'))
  assert(d.ok)
  const ev=[d.ports,d.semi,d.final].filter(Boolean).flat()
  play[id]={variant:variant(id),...select(d,'n','compact','placed','vault','diamonds','guarded','breaches','out','result','restored','ok'),
    requested:sum(d.steps,'steps'),bridge:{...totals(bridge),confirmed:effects.length},
    protected:d.armour.filter(x=>x.components.enchantments?.some(e=>e[1]===1)).length,
    strikes:ev.length,lethal:ev.filter(t=>t.eliminated).length,all:totals(all)}
}
play.surfaces={
  lostQuantity:select(json('sightline1','gather'),'step','error','observed','source'),
  lostScope:select(json('sightline2','buy-wool'),'step','error')
}
for(const [kind,id]of Object.entries({baseline:'sightline4',aim:'sightline6'})){
  const a=audit(id)
  assert(a.ok&&a.bought)
  play.surfaces[kind]={variant:variant(id),...select(a,'opened','same','matching','iron','threshold','bought','stops','ok')}
}
const duel=audit('duel11')
const pushes=json('duel11','milestones').lines.map(r=>r.text.match(/AF_KNOCK cause=ENTITY_ATTACK horizontal1000=(\d+) vertical1000=(\d+)/)).filter(Boolean)
play.contact={...select(duel,'bedRemoved','victory','reset'),variant:variant('duel11'),
  attacks:[...duel.kill,...duel.final].map(t=>select(t,'n','range','hp0','hp1','mode','pose','effect')),
  events:['kill','final'].map(k=>json('duel11',k+'-events').events.filter(e=>e.kind==='damage').length),
  impulses:pushes.map(v=>[+v[1]/1000,+v[2]/1000])}
const d=audit('long2')
play.charge={variant:variant('charge1'),...select(audit('charge1'),'original','built','consumed','seen','targets','during','cleared','blast','remaining','reset','restored','ok')}
play.clock={variant:variant('long2'),...select(d,'rejoined','bonus','autoBed','result','grace'),moments:d.moments.map(t=>select(t,'relative','mode','emerald','errors'))}
play.boot=audit('standalone3')
play.install=audit('solo4')
play.support={}
for(const [kind,scan,test]of [['review','support3','updates3'],['play','support4','updates4']]){
  assert.equal(variant(scan),'stock')
  assert.equal(variant(test),'stock')
  const v=audit(scan),d=audit(test)
  assert(v.ok&&d.ok&&v.blueprint===d.blueprint)
  const steps=d.steps.filter(s=>s.id.endsWith('-build')||s.id.endsWith('-break'))
  assert.equal(steps.length,4)
  const effects=steps.map(s=>json(test,s.id).steps[0].effect.status)
  play.support[kind]={...select(v,'blueprint','checked','different','unsupported','points','groups'),
    ...select(d,'samples','final','changes'),effects,classifier:json('','stencil')[kind]}
}
play.axe=select(audit('care3'),'before','after','reset','geometry','axe')
play.drift=['drift1','drift2'].map(k=>json('',k).map(e=>({jar:e.jar,ok:e.exact,readings:e.readings.map(line=>+line.match(/mismatch=(\d+)/)[1]),fades:e.fade.length})))
write('pairs',pairs)
write('study',{environment,arena,design,builds,divergence,readback,experiments,scene,stairs,failures,play})
