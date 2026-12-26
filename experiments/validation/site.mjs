// Exercise a large lab build with one author. The probe supplies fixed
// starting positions and independent server reads, never construction.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {player,totals,write} from '../asterfall/mcp.mjs'
import {post,verify,command,joinPlayers} from '../asterfall/lab.mjs'
import {validate} from '../asterfall/build.mjs'
import {rotate,Y,xyz} from '../asterfall/canvas.mjs'
import {go,wait,ticks} from '../asterfall/match.mjs'
import {digest} from '../asterfall/prototypes/delta.mjs'
import {origin,checkExport} from './input.mjs'
import {planWhole,repeated} from './parts.mjs'
import {wayfinding} from './wayfinding.mjs'
import {fresh,fullScan,pads} from './fixture.mjs'

const options=process.argv.slice(2)
const sight=options.includes('--wayfinding')
const direct=options.includes('--direct')
const flags=options.filter(v=>!['--wayfinding','--separate','--direct'].includes(v))
assert(flags.length<=1&&flags.every(s=>['--layers','--templates','--whole'].includes(s)))
const mode=flags[0]?.slice(2)??'revisions'
const revise=mode==='revisions'
const inline=!options.includes('--separate')
assert((!sight&&!direct)||mode==='whole')
const m=await fresh(mode,sight)
const {call,phase,out,crew,tiles}=m
const team=crew.slice(0,2),reader=team[1]
const report={mode,inline,direct,stages:[],total:0,station:0,cycles:[]}
const compare=async ref=>{
  const diff=await call('compare',{player,ref,reader,waitMs:8300,limit:2})
  assert(diff.equal&&diff.independentReader)
  assert.equal(diff.unknown,0)
}
const commit=async(plan,op,deltaSha256,strict=false,batch=false)=>{
  const args={player,ref:plan.ref,op,deltaSha256}
  // mc_model returns patch statistics. Only the direct workflow
  // passes an actual source/destination pair to mc_construct.
  if(direct)Object.assign(args,{patch:plan.patch,waitMs:9500})
  if(batch)args.batch=true
  if(strict&&!direct)args.strict=true
  if(inline)Object.assign(args,{reader,waitMs:8300})
  const result=await call('construct',args)
  assert.equal(result.effect.status,'serverObserved')
  assert(result.synced)
  if(inline){
    const v=result.verification
    assert(v.independentReader&&v.equal)
    assert.equal(v.reader,reader)
    assert.equal(v.scope,'model')
    assert.equal(v.unknown,0)
    assert.equal(v.compared,plan.size.reduce((a,b)=>a*b))
  }else await compare(result.ref)
  return result
}
const oracle=async first=>{
  phase('oracle')
  if(first){
    const status=await call('act',{...command('/tbaf verify','AF_CHECK cells=82088 mismatch=3051'),timeoutMs:10000})
    assert.equal(status.effect.status,'observed')
  }else await verify(m,82088)
}
const distance=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]))
const send=steps=>call('scenario',{steps,summary:true})
const arrive=(site,names=team)=>names.map(w=>({...post(site,w),together:'arrive'}))

async function build(){
  phase('plan')
  let jobs=tiles,here,cursor
  if(mode==='whole')jobs=await planWhole(call,report)
  else if(!revise){
    const plan=await call('survey',{player,scene:tiles.map(({name})=>({name})),assumeAir:true,format:'support'})
    assert.equal(plan.support.unstable,0)
    if(mode==='layers')assert.equal(plan.layers.dependencies,270)
    assert.equal(new Set(plan.layers.order).size,tiles.length)
    report.layers=plan.layers
    jobs=plan.layers.order.map(i=>tiles[i])
    if(mode==='templates')jobs=repeated(call,report,jobs,m.cells.play)
  }
  if(!revise)cursor=(await call('logs',{limit:1})).cursor
  for(const t of jobs){
    if(here!==t.group){
      phase('station')
      await send(arrive(t.group))
      here=t.group
      report.station++
    }
    phase('build')
    const v=direct?t.reviewed:t.prepare?await t.prepare():await call('schematic',{op:'load',name:t.name,player,
      live:true,origin:t.origin.map((x,k)=>k===1?x+Y:x),waitMs:9500,summary:true})
    if(!direct){
      validate(v,t.count)
      if(t.deltaSha256)assert.equal(v.plan.deltaSha256,t.deltaSha256)
    }
    const result=await commit(v,'apply',t.deltaSha256??v.plan.deltaSha256,!revise,t.packets>1)
    if(t.packets)assert.equal(result.parts??1,t.packets)
    if(direct)assert.equal(result.unsupported+result.unknown+result.newlyUnsupported,0)
    assert.equal(result.verified,t.count)
    assert.equal(result.changed,t.count)
    report.total+=t.count
    if(!revise){
      phase('audit')
      const prefix='AF_STAGE placed='+report.total+' unsupported='
      const action=await call('act',{...command('/tbaf stage',prefix+'0 done'),timeoutMs:10000})
      assert.equal(action.effect.status,'observed')
      const log=await call('logs',{after:cursor,waitMs:3500,contains:prefix})
      assert(log.lines.some(line=>line.text.includes(prefix+'0 done')))
      cursor=log.cursor
    }
    report.stages.push({name:t.name,blocks:t.count,packets:result.parts??1,elapsed:result.serverMicros})
  }
  assert.equal(report.total,revise?81948:82088)
  if(mode==='templates')assert.equal(report.assets,5)
  console.log('built',report.total,'in',jobs.length,'verified groups')
  await oracle(revise)
}

async function stairs(){
  phase('ascent')
  const metrics=async()=>(await call('observe',{player,fields:['metrics','inventory']})).metrics
  await call('act',post('aux'))
  await send([post('stair'),wait(player,{op:'paper_position',at:[4.5,96,16.5],radius:.05})])
  const s=await call('survey',{player,origin:[-20,93,-19],size:[40,12,42],waitMs:7000,format:'brief'})
  assert.equal(s.unknown,0)
  const before=await metrics()
  const legs=report.stairs=[]
  const leg=async (purpose,at)=>{
    const [x,y,z]=at
    const path=await call('path',{player,at,radius:0})
    const action=await call('act',go(player,x,z,y))
    assert.equal(action.effect.status,'serverObserved')
    await call('wait',wait(player,ticks(6)))
    const {pose}=await call('snapshot',{player,include:['pose']})
    assert(distance(pose.server,[x+.5,y,z+.5])<.04)
    legs.push({purpose,at,ticks:path.ticks})
  }
  for(let i=0;i<4;i++){
    const lo=rotate([4,96,16],i)
    if(i>0)await leg('walk',lo)
    await leg('up',rotate([4,102,8],i))
    await leg('down',lo)
  }
  const after=await metrics()
  assert.equal(after.corrections-before.corrections,0)
  assert.equal(after.inventoryErrors,0)
  assert.equal(legs.length,11)
  console.log('PASS 8 stair legs and 3 walks, no corrections')
}

async function revisions(){
  const {first:A,review:B}=m.cells
  const known=[...new Set([...A.keys(),...B.keys()])].filter(k=>A.get(k)!==B.get(k))
  assert.equal(known.length,3051)
  const point=k=>xyz(k).map((v,i)=>i===1?v+Y:v)
  const loc=at=>[at[0]+.5,at[1],at[2]+.5]
  const move=(spot)=>{
    const d=id=>distance(pads[id],spot)
    const station=Object.keys(pads).sort((a,b)=>d(a)-d(b))[0]
    return send([...arrive(station),...team.map(w=>({
      player:w,together:'foot',timeoutMs:9500,action:{op:'goto',at:spot,radius:0},
      expect:{op:'paper_position',at:loc(spot),radius:.09}
    }))])
  }
  async function conflict(where,preview,refs){
    phase('guards')
    const foreign=await call('model',{player:reader,live:true,origin:where,size:[1,1,1],
      pieces:[{from:[0,0,0],block:'gold_block'}],waitMs:5000,summary:true})
    const write=op=>call('construct',{player:reader,op,ref:foreign.ref})
    const seen=ref=>call('compare',{player:reader,ref,reader:player,waitMs:5000})
    assert.equal((await write('apply')).changed,1)
    assert((await seen(foreign.ref)).equal)
    const {progress}=await call('compare',{player,...refs,progress:team})
    assert.equal(progress.conflict,1)
    assert.deepEqual(progress.samples[0][0],where)
    const guard=await preview({expect:'PATCH_CONFLICT'})
    assert.equal(guard.count,1)
    assert.deepEqual(guard.samples[0][0],where)
    assert((await seen(foreign.ref)).equal)
    report.guarded=true
    assert.equal((await write('undo')).changed,1)
    const empty=await call('model',{player:reader,origin:where,size:[1,1,1],pieces:[{from:[0,0,0],block:'air'}],summary:true})
    assert((await seen(empty.ref)).equal)
  }
  async function checkTogether(refs){
    phase('scouts')
    await joinPlayers(m,crew.slice(2))
    await send([...Object.keys(pads).map((site,j)=>arrive(site,[crew[j]])[0]),
      ...crew.map((player,j)=>({player,together:'loaded',expect:{op:'loaded',at:Object.values(pads)[j]},timeoutMs:8000})),
      wait(player,ticks(10))])
    phase('complete')
    for(let i=0;i<6;i++){
      const {progress}=await call('compare',{player,...refs,progress:crew})
      assert.equal(progress.disputed+progress.conflict,0)
      if(progress.already===3051){
        assert.equal(progress.unknown,0)
        assert.equal(progress.seenBy.reduce((s,n)=>s+n),3051)
        if(progress.partial>0)assert.equal(progress.allAtGoal,null)
        report.progress=progress
        return
      }
      await call('wait',wait(player,ticks(16)))
    }
    assert.fail('Incomplete progress from the gate stations')
  }
  async function cycle(label,reverse=false){
    phase(label)
    const read=async scene=>(await call('survey',{player,scene,origin,format:'brief'})).ref
    const refs={ref:await read(reverse?'whole':'initial'),against:await read(reverse?'initial':'whole')}
    const plan=await call('compare',{player,...refs,visits:true,limit:1})
    assert.equal(plan.changed,3051)
    assert.equal(plan.visits.route.length,4)
    assert(plan.visits.minimum)
    const sequence={label,segments:[],changed:0,already:0,visits:plan.visits}
    report.cycles.push(sequence)
    for(const {at,regions} of plan.visits.route){
      await move(at)
      for(const index of regions){
        const part=plan.regions[index]
        const {origin:from,size,deltaSha256}=part
        const ids=known.filter(k=>point(k).every((x,j)=>from[j]<=x&&x<from[j]+size[j]))
        assert.equal(deltaSha256,digest(part,ids,reverse?B:A,reverse?A:B))
        const preview=(opts={},remove=reverse)=>call('model',{player,live:true,origin:from,size,
          patch:{from:refs.ref,to:refs.against,remove},waitMs:8500,summary:true},opts)
        if(label==='ab'&&!sequence.segments.length){
          await conflict(point(ids.find(k=>!A.has(k))),preview,refs)
          phase(label)
        }
        if(reverse&&!sequence.segments.length){
          phase('guards')
          await preview({expect:'EXPLICIT_REMOVAL_REQUIRED'},false)
          phase(label)
        }
        const w=await preview()
        const row={...part,...w.patch}
        sequence.segments.push(row)
        sequence.already+=w.patch.already
        if(w.patch.pending){
          assert.equal(w.plan.deltaSha256,deltaSha256)
          const edit=await commit(w,'revise',deltaSha256)
          assert.equal(edit.verified,ids.length)
          assert.equal(edit.changed,ids.length)
          sequence.changed+=edit.changed
          row.elapsed=edit.serverMicros
        }else await compare(w.ref)
        if(label==='ab'&&sequence.segments.length===5){
          phase('interrupt')
          for(let i=0;i<12;i++)await call('survey',{player,size:[1,1,1],format:'brief'})
          await call('session',{player,op:'leave'})
          const warm=await call('lab',{op:'restart',keepEdits:true})
          assert(warm.editsTransferred)
          await joinPlayers(m,team)
          await call('survey',{player,ref:refs.ref,format:'brief'},{expect:'STALE_REGION'})
          await cycle('continued')
          const resumed=report.cycles.at(-1)
          assert.equal(resumed.already,sequence.changed)
          assert.equal(sequence.changed+resumed.changed,3051)
          return
        }
      }
    }
    assert.equal(sequence.changed+sequence.already,3051)
    if(label==='forward')await checkTogether(refs)
    await oracle(reverse)
  }
  await cycle('ab')
  await cycle('ba',true)
  await cycle('forward')
}

try{
  assert(m.status.capabilities.revisions)
  await build()
  if(revise)await revisions()
  else {
    await stairs()
    if(sight)report.wayfinding=await wayfinding(m,commit)
  }
  phase('restart')
  await call('lab',{op:'restart'})
  await joinPlayers(m,team)
  await oracle(false)
  await joinPlayers(m,[crew[2]])
  report.verified=await fullScan(m,crew[2],sight?async ref=>{
    phase('export')
    const offset=origin.map((v,k)=>k===1?v-Y:v)
    const v=await call('schematic',{player:crew[2],op:'save',name:'capture',offset,ref})
    assert(v.geometryOnly&&v.source==='client')
    report.export=checkExport(join(out,'capture.schem'),m.cells.play)
    assert.equal(report.export.bytes,v.bytes)
    assert.equal(report.export.cells,v.cells)
    console.log('PASS independent map export',JSON.stringify(report.export))
  }:null)
  report.ok=true
  console.log('PASS',report.verified,'cells after cold restart')
}finally{
  await m.close()
  const cost=phases=>totals(m.rows.filter(r=>phases.includes(r.phase)))
  for(const c of report.cycles)c.core=cost([c.label])
  report.build=cost(['build','station','plan'])
  report.read=cost(['full-scan'])
  if(sight)report.archive=cost(['export'])
  if(sight)report.refit=cost(['arrival','sightline','refit','traverse','restore'])
  write(join(out,'audit.json'),report)
  console.log(report.cycles.map(c=>[c.label,c.changed,c.already,c.core.calls,c.core.argT+c.core.bodyT]))
}
