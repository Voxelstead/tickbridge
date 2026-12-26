// Can three logical designs, in twelve Studio-sized files, reproduce
// the complete *played* map on a new server, including per-team variants?
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdtempSync,mkdirSync,readFileSync} from 'node:fs'
import {work,write,sha,users,player,totals,sum} from '../mcp.mjs'
import {prepare,begin,post,verify,joinPlayers,command} from '../lab.mjs'
import {compose,encodeMap} from '../map.mjs'
import {generate,recipe} from '../tiles.mjs'
import {add,bounds,key,mat,rotate,state,teams,volume,xyz} from '../canvas.mjs'
import {compare,place,validate,stageLog} from '../build.mjs'
import {sequence} from './sequence.mjs'
import {schedule} from './schedule.mjs'
const [name='instances',style='grouped']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(name)&&['grouped','islands','planned'].includes(style))
const root=join(work,name),observer=users[1]
mkdirSync(root,{recursive:true})
const folder=mkdtempSync(join(root,'parts-'))
const scene=compose(false,true),map=sha(encodeMap(scene.cells))
assert.equal(map,sha(readFileSync(join(work,'arena.af'))),'use the play edition')
const {tiles,read,meta}=generate(folder,scene.parts.filter(p=>p.turn===0))
const {sorted,stages}=sequence(tiles,'supports')
assert(stages.every(s=>s.missing===0))
const port=t=>t.group==='red'
const colors=[0,1,2,3]
const all=[...sorted.filter(port),...sorted.filter(t=>t.group==='koi0')]
const unique=sorted.filter(t=>t.group==='sol')
const start=performance.now()
const plan=style==='planned'?schedule():undefined
const plannerUs=plan?Math.round((performance.now()-start)*1000):undefined
if(plan){
  const layers=all.filter(port)
  assert.equal(layers.length,4)
  assert.deepEqual(stages.slice(0,4).map(s=>s.requires.map(([name])=>name)),[[],[layers[0].name],[layers[1].name],[]])
}
const core=plan?[...plan.path.map(i=>({t:all[i&3],turn:i>>2})),...colors.map(turn=>({t:all[4],turn}))]:
  style==='grouped'?
  all.flatMap((t,i)=>(i%2===0?colors:colors.toReversed()).map(turn=>({t,turn}))):
  [true,false].flatMap(harbour=>colors.flatMap(turn=>all.filter(t=>port(t)===harbour).map(t=>({t,turn}))))
const tasks=[...core,...unique.map(t=>({t,turn:0}))]
const seen=new Set()
function variant(t,turn){
  // Choose the most frequent exact material substitution in local space.
  // Local overrides are needed for crests, tree highlights and koi markings.
  const table=new Map(),residual=new Map(),replacements=new Map(),states=new Set()
  let changed=0
  for(const [k,id]of t.cells){
    const target=key(...rotate(xyz(k),turn))
    assert(!seen.has(target))
    seen.add(target)
    const actual=scene.cells.get(target)
    assert(actual)
    states.add(actual)
    const local=mat(actual,-turn)
    assert.equal(mat(local,turn),actual)
    if(id!==local){changed++;residual.set(k,local)}
    if(!table.has(id))table.set(id,new Map())
    const dist=table.get(id)
    dist.set(local,1+(dist.get(local)??0))
  }
  assert(states.size<=96)
  for(const [id,dist]of table){
    const [winner,n]=[...dist].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0]
    if(winner!==id&&n>(dist.get(id)??0)+1)replacements.set(id,winner)
  }
  for(const [k,id]of t.cells){
    const want=residual.get(k)??id
    if(want===(replacements.get(id)??id))residual.delete(k)
    else residual.set(k,want)
  }
  const pieces=recipe({...t,cells:residual},'ribbons')
  assert(pieces.length<=128)
  const replace=[...replacements].map(([a,b])=>[state(a).key,state(b).key])
  assert(replace.length<=32)
  const at=rotate(t.absolute,turn)
  const box=bounds([at,rotate(add(t.absolute,t.size.map(n=>n-1)),turn)])
  const id=t.group==='sol'?'sol':port(t)?teams[turn]:'koi'+turn
  return {id,box,at,pieces,replace,changed,overrides:residual.size}
}
const scheduled=tasks.map(({t,turn})=>({t,turn,...variant(t,turn)}))
assert.equal(seen.size,scene.cells.size)
const manifest=prepare({schematics:{read}})
write(join(root,'run.local.json'),{manifest,folder})
const m=await begin(name,manifest,[player,observer])
const {phase,call}=m
const report={style,map,plan,plannerUs,files:meta.length,bytes:sum(meta,'bytes'),placements:[],known:0,station:0,misses:0,loads:0,ok:false}
let here
const refs=new Map()
const save=()=>write(join(root,'audit.json'),report)
async function load(t){
  const source=await call('schematic',{op:'load',name:t.name,player})
  assert.deepEqual(source.offset,t.absolute)
  assert.equal(source.plan.targeted,t.count)
  report.loads++
  refs.set(t.name,source.ref)
  return source.ref
}
async function fromTemplate(job){
  const {t,at,replace,pieces,turn}=job
  const get=ref=>({player,live:true,waitMs:9500,
    template:{ref,at,rotate:90*turn,...(replace.length?{replace}:{})},
    ...(pieces.length?{pieces}:{})})
  const ref=refs.get(t.name)??await load(t)
  const plan=await call('model',get(ref),{probe:true})
  if(plan.ok)return plan
  assert.equal(plan.error,'STALE_REGION')
  report.misses++
  return call('model',get(await load(t)))
}
try{
  assert(m.status.capabilities.studio&&m.status.grants.allow.includes('build'))
  const schema=(await m.client.listTools()).tools.find(v=>v.name==='mc_model')
  assert(schema.inputSchema.properties.template)
  for(const job of scheduled){
    const {id,t,box,turn,pieces,replace,changed,overrides}=job
    if(here!==id){
      phase('station')
      await call('scenario',{steps:[player,observer].map(w=>({...post(id,w),together:'arrive'}))})
      report.station++
      here=id
    }
    phase('witness')
    const before=await call('survey',{player:observer,...box,waitMs:9500,limit:1})
    assert.equal(before.unknown,0)
    assert.deepEqual(before.palette,[['air',volume(box.size)]])
    phase('build')
    let plan
    if(id==='sol'){
      const site=await call('survey',{player,...box,waitMs:9500,limit:1})
      assert.equal(site.unknown,0)
      assert.deepEqual(site.palette,[['air',volume(box.size)]])
      plan=await call('schematic',{op:'load',player,ref:site.ref,name:t.name})
    }else plan=await fromTemplate(job)
    validate(plan,t.count)
    assert.deepEqual(plan.size,box.size)
    assert.deepEqual(plan.origin,box.origin)
    const result=await place(m,plan)
    await compare(m,plan.ref,0)
    phase('witness')
    await compare(m,before.ref,t.count,observer)
    report.known+=result.verified
    phase('support')
    const prefix='AF_STAGE placed='+report.known+' unsupported='
    const receipt=await call('act',{...command('/tbaf stage',prefix+'0 done'),timeoutMs:10000})
    assert.equal(receipt.effect.status,'observed')
    const {observed,retry}=await stageLog(call,prefix)
    assert.equal(observed,0)
    report.placements.push({id,turn,tile:t.name,changed,overrides,pieces:pieces.length,replace:replace.length,
      verified:result.verified,confirmed:result.changed,effect:result.effect.status,unsupported:observed,retry})
    save()
    console.log(id,t.name,report.known,'verified,',report.misses,'misses')
  }
  assert.equal(report.known,scene.cells.size)
  if(report.plan){
    assert.equal(report.station,report.plan.trips+5)
    assert.equal(report.loads,report.plan.loads+1)
    assert.equal(report.misses,0)
  }
  phase('oracle')
  await verify(m,scene.cells.size)
  report.serverBeforeRestart=true
  phase('restart')
  await call('lab',{op:'restart'})
  await joinPlayers(m,[player])
  await verify(m,scene.cells.size)
  report.serverAfterRestart=true
  report.ok=true
}finally{
  await m.close()
  report.build=totals(m.rows.filter(r=>r.phase==='build'))
  report.withTravel=totals(m.rows.filter(r=>['build','station'].includes(r.phase)))
  report.all=totals(m.rows)
  save()
  console.log({ok:report.ok,loads:report.loads,misses:report.misses,station:report.station,core:report.build})
}
