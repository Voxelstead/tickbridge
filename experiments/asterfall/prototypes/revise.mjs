// An opt-in pair of experiment builds only. Take the normal A plan as-is,
// learn the B delta *after* A exists and change it through signed Studio.
// An independently configured second user appears only in the refusal test.
import assert from 'node:assert/strict'
import {join,dirname,relative} from 'node:path'
import {readFileSync,appendFileSync,mkdirSync,mkdtempSync,realpathSync} from 'node:fs'
import {executable} from '../../../test/client.mjs'
import {write,read,sha,users,player,work,totals,sum} from '../mcp.mjs'
import {compose,metrics} from '../map.mjs'
import {key,Y,mat,volume,xyz} from '../canvas.mjs'
import {generate,recipe,slices} from '../tiles.mjs'
import {place,compare,validate} from '../build.mjs'
import {prepare,begin,joinPlayers,post,command,verify,compileJar} from '../lab.mjs'
import {footprint,digest,drafts} from './delta.mjs'
const resume=process.argv.includes('--resume')
const draft=process.argv.includes('--draft')||resume
const fast=process.argv.includes('--compact')||draft
const checkHash=process.argv.includes('--check')||fast
const [name='revision-live']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(name))
const root=join(work,name),other=users[1]
mkdirSync(root,{recursive:true})
const folder=mkdtempSync(join(root,'stage-'))
const A=compose(true)
const parts=generate(folder,A.parts)
if(draft)parts.read.draft=join(folder,'review.schem')
// Compile into this newly staged run only. The checkout and the lab cache
// never receive the experimental plugin. Pin all modified inputs before MCP.
function stage(){
  const local=relative(work,realpathSync(executable)).replaceAll('\\','/')
  const trial=local.match(/^((?:trial|revise|digest)-[a-zA-Z0-9]+)\/(?:target\/release\/)?tickbridge(?:\.exe)?$/)
  assert(trial,'use candidate.mjs revise first')
  const src=join(work,trial[1],'plugins','Studio')
  const file=prepare({schematics:{read:parts.read},players:resume?users.slice(0,4):[player,other]})
  const settings=read(file),base=join(dirname(file),'plugins')
  const jar=join(base,'Studio.jar'),config=join(base,'TickbridgeStudio','config.yml')
  assert.equal(sha(readFileSync(jar)),settings.lab.plugins.Studio)
  assert.equal(sha(readFileSync(config)),settings.lab.studio)
  compileJar(src,[join(src,'Studio.java')],jar)
  appendFileSync(config,'owned-revisions: true\n')
  settings.lab.plugins.Studio=sha(readFileSync(jar))
  settings.lab.studio=sha(readFileSync(config))
  settings.lab.revise=true
  write(file,settings)
  write(join(root,'run.local.json'),{manifest:file,folder})
  return file
}
const manifest=stage()
const m=await begin(name,manifest)
const {out,phase,call}=m
const report={executable:m.meta.executable,studio:read(manifest).lab.plugins.Studio,builders:1,aliases:Object.keys(parts.read).length,checkHash,fast,draft,first:0,guards:{},cycles:[],ok:false}
const save=()=>write(join(out,'audit.json'),report)
const opts={waitMs:9500,limit:1}
const observe=async mismatches=>{
  const proof=await call('act',{...command('/tbaf verify','AF_CHECK cells=82088 mismatch='+mismatches),timeoutMs:10000})
  assert.equal(proof.effect.status,'observed')
  return mismatches
}
const edit=(plan,op,who=player,extra={},options={})=>call('construct',{player:who,ref:plan.ref,op,...extra},options)
const reject=async(plan,op,expected)=>{
  const v=await edit(plan,op,player,{}, {expect:expected})
  if(expected==='NOT_OWNED')assert.equal(v.source,'studio')
  return v.error
}
async function guards(){
  phase('refusals')
  await joinPlayers(m,[other])
  for(const who of [player,other])await call('act',post('plot',who))
  const bounds={origin:[0,100,38],size:[2,1,1]}
  const raw=(who,x,block)=>call('model',{player:who,...bounds,live:true,waitMs:9000,pieces:[{from:[x,0,0],block}]})
  const two=()=>call('model',{player,...bounds,live:true,waitMs:9000,pieces:[{from:[0,0,0],to:[1,0,0],block:'copper_block'}]})
  const p1=await raw(player,0,'stone')
  await place(m,p1)
  const stale=await two()
  const p2=await raw(other,1,'gold_block')
  assert.equal((await edit(p2,'apply',other)).effect.status,'serverObserved')
  for(let i=0;i<6;i++){
    const seen=await call('survey',{player,points:[[0,100,38],[1,100,38]]})
    if(seen.states[1]==='gold_block')break
    await call('wait',{player,expect:{op:'ticks',count:1}})
  }
  const both=await call('survey',{player,...bounds,...opts})
  assert.equal(both.unknown,0)
  assert.equal(both.total,2)
  report.guards.stale=await reject(stale,'revise','STALE_EDIT')
  const mixed=await two()
  assert.equal(mixed.plan.diff.conflicts,2)
  if(checkHash){
    // Wrong preimage, same dimensions, cells and target blocks.
    const box=bounds,cells=[key(0,100-Y,38),key(1,100-Y,38)]
    const expected=new Map([[cells[0],mat('stone')],[cells[1],mat('gold_block')]])
    const target=new Map(cells.map(k=>[k,mat('copper_block')]))
    assert.equal(digest(box,cells,expected,target),mixed.plan.deltaSha256)
    expected.set(cells[1],mat('iron_block'))
    report.guards.wrongBefore=digest(box,cells,expected,target)!==mixed.plan.deltaSha256
    assert(report.guards.wrongBefore)
  }
  report.guards.mixed=await reject(mixed,'revise','NOT_OWNED')
  await compare(m,both.ref,0)
  const proof=await call('snapshot',{player,include:['blocks'],blocks:[[0,100,38],[1,100,38]]})
  assert(proof.blocks.every(t=>t.matches))
  assert.deepEqual(proof.blocks.map(t=>t.server),['minecraft:stone','minecraft:gold_block'])
  report.guards.unchanged=(await call('survey',{player:other,points:[[0,100,38],[1,100,38]]})).states
  assert.deepEqual(report.guards.unchanged,['stone','gold_block'])
  for(const [plan,who]of [[p2,other],[p1,player]])assert.equal((await edit(plan,'undo',who)).effect.status,'serverObserved')
  await call('session',{player:other,op:'leave'})
}
async function initial(){
  phase('original')
  for(const t of parts.tiles){
    if(t===parts.tiles.find(v=>v.group===t.group))await call('act',post(t.group))
    const site=await call('survey',{player,origin:t.absolute,size:t.size,...opts})
    assert.equal(site.unknown,0)
    assert.deepEqual(site.palette,[['air',volume(t.size)]])
    const plan=await call('schematic',{op:'load',player,ref:site.ref,name:t.name})
    validate(plan,t.count)
    const result=await place(m,plan)
    await compare(m,plan.ref,0)
    report.first+=result.verified
  }
  assert.equal(report.first,81948)
  await observe(3051)
  save()
}
// Compare every *proposed change* against the intended before and after
// states. This ranges over the frozen input even if a newer edit races it.
// Studio independently checks the current block, previous state and receipt.
async function review(site,plan,remaining,old){
  let offset=0
  do{
    const page=await call('compare',{player,ref:site.ref,against:plan.ref,offset,limit:128})
    assert.equal(page.unknown,0)
    assert.equal(page.changed,plan.plan.targeted)
    for(const [[x,y,z],a,b] of page.changes){
      const k=key(x,y-Y,z)
      assert.equal(mat(a),old.get(k)??0)
      assert.equal(mat(b),remaining.get(k))
      assert(remaining.delete(k))
    }
    offset=page.next
  }while(offset!=null)
}
function delta(piece,from,to){
  const before=from.parts.find(p=>p.name===piece)
  const after=to.parts.find(p=>p.name===piece)
  const all=new Set([...before.cells.keys(),...after.cells.keys()])
  const cells=new Map()
  for(const k of all)if(before.cells.get(k)!==after.cells.get(k))cells.set(k,after.cells.get(k)??0)
  if(!cells.size)return
  const {origin,size}=metrics(cells)
  const pieces=recipe({origin,size,cells},'ribbons')
  return {cells,box:{origin:[origin[0],origin[1]+Y,origin[2]],size},batches:slices(pieces)}
}
const planFor=async(box,pieces,single=false)=>{
  const direct=single&&!!pieces
  const site=direct?null:await call('survey',{player,...box,...opts})
  if(site)assert.equal(site.unknown,0)
  const plan=direct?await call('model',{player,live:true,...box,waitMs:9500,pieces}):
    pieces?await call('model',{player,ref:site.ref,pieces}):
    await call('schematic',{op:'load',name:'draft',player,ref:site.ref})
  assert.equal(plan.unknown,0)
  assert.equal(plan.plan.diff.unknown,0)
  assert.equal(plan.plan.diff.matching,0)
  assert.equal(plan.plan.targeted,plan.plan.diff.conflicts+plan.plan.diff.missing)
  return {site,plan}
}
async function run(B,tag){
  const [from,to]=tag==='revert'?[B,A]:[A,B]
  const cycle={tag,targets:0,restoreAir:0,add:0,edits:0,pieces:0,posts:0,serverUs:0,preparedBytes:0,hashes:0}
  report.cycles.push(cycle)
  let last
  for(const {name}of to.parts){
    const patch=delta(name,from,to)
    if(!patch)continue
    phase(tag)
    cycle.posts++
    await call('act',post(name))
    const batches=draft?drafts(parts.read.draft,patch):patch.batches.map(pieces=>({pieces,keys:footprint(patch.box,pieces)}))
    for(const {pieces,keys,bytes} of batches){
      const {site,plan}=await planFor(patch.box,pieces,fast)
      phase(tag+'-review')
      if(checkHash){
        assert.equal(plan.plan.targeted,keys.length)
        assert.equal(digest(patch.box,keys,from.cells,to.cells),plan.plan.deltaSha256)
        cycle.hashes++
      }
      if(!fast)await review(site,plan,patch.cells,from.cells)
      else for(const k of keys)assert(patch.cells.delete(k))
      cycle.preparedBytes+=bytes??0
      if(!cycle.edits&&tag==='revise'){
        phase('refusals')
        report.guards.apply=await reject(plan,'apply','STALE_EDIT')
      }
      phase(tag)
      const requestId='signed-'+tag+'-'+cycle.edits
      const result=await edit(plan,'revise',player,{requestId})
      assert.equal(result.effect.status,'serverObserved')
      assert.equal(result.changed,plan.plan.targeted)
      assert.equal(result.verified,result.changed)
      assert.equal(result.synced,true)
      assert.equal(result.undoable,false)
      await compare(m,plan.ref,0)
      if(!cycle.edits&&tag==='revise'){
        phase('refusals')
        const retry=await edit(plan,'revise',player,{requestId})
        assert.equal(retry.replayed,true)
        assert.equal(retry.tick,result.tick)
        report.guards.replayed=true
        report.guards.repeat=await reject(plan,'revise','STALE_EDIT')
        phase(tag)
      }
      cycle.targets+=result.changed
      cycle.restoreAir+=plan.plan.outsideStudioPalette
      cycle.add+=plan.plan.diff.missing
      cycle.edits++
      cycle.pieces+=pieces?.length??0
      cycle.serverUs+=result.serverMicros
      last=plan
    }
    assert.equal(patch.cells.size,0)
  }
  assert.equal(cycle.targets,3051)
  assert.equal(cycle.restoreAir,to===A?140:0)
  assert.equal(cycle.add,to===A?0:140)
  phase('oracle-'+tag)
  cycle.againstFinal=await observe(to===A?3051:0)
  console.log(cycle)
  save()
  return last
}
async function refresh(last) {
  phase('refresh')
  for(let n=0;n<8;n++){
    const r=await call('survey',{player,origin:[-36+n,104,-42],size:[3,2,2],...opts})
    assert.equal(r.unknown,0)
  }
  report.guards.pressure=await reject(last,'revise','STALE_REGION')
  const before=await call('snapshot',{player,include:['pose']})
  await call('session',{op:'leave',player})
  await joinPlayers(m,[player])
  const after=await call('snapshot',{player,include:['pose']})
  assert.notDeepEqual(before.marker,after.marker)
  report.newMarker=true
}
// Lose the builder session after five regional edits. No mutable progress
// table authorizes writes on resume. Recreate each mask and compare it to
// the approved A or B states. Stop on any third state before issuing a write.
async function interrupt(B){
  const reportSteps=report.interruption=[]
  const pass=async tag=>{
    phase(tag)
    const result={tag,done:0,skipped:0,writes:0,verified:0,batches:0,conflict:false}
    reportSteps.push(result)
    for(const {name}of B.parts){
      const patch=delta(name,A,B)
      if(!patch)continue
      await call('act',post(name))
      const [input]=drafts(parts.read.draft,patch)
      const keys=input.keys
      assert.equal(keys.length,patch.cells.size)
      const site=await call('survey',{player,...patch.box,...opts})
      assert.equal(site.unknown,0)
      const p=await call('schematic',{op:'load',name:'draft',player,ref:site.ref})
      assert.equal(p.plan.targeted,keys.length)
      assert.equal(p.plan.diff.unknown,0)
      result.batches++
      if(p.plan.deltaSha256===digest(patch.box,keys,B.cells,B.cells)){
        assert.equal(p.plan.diff.matching,keys.length)
        result.skipped+=keys.length
        continue
      }
      if(p.plan.deltaSha256!==digest(patch.box,keys,A.cells,B.cells)){
        assert.equal(tag,'foreign')
        assert.equal(name,'lime')
        await compare(m,site.ref,0)
        result.conflict=true
        result.stoppedAt=name
        break
      }
      assert.equal(p.plan.diff.matching,0)
      const effect=await edit(p,'revise')
      assert.equal(effect.effect.status,'serverObserved')
      assert(effect.synced&&effect.changed===keys.length&&effect.verified===keys.length)
      await compare(m,p.ref,0)
      result.done+=effect.changed
      result.verified+=effect.verified
      result.writes++
      if(tag==='partial'&&result.writes===5)break
    }
    console.log(result)
    save()
    return result
  }
  const a=await pass('partial')
  assert.equal(a.writes,5)
  await observe(3051-a.done)
  phase('session-loss')
  const old=await call('snapshot',{player,include:['pose']})
  await call('session',{player,op:'leave'})
  await joinPlayers(m,[other])
  await call('act',post('lime',other))
  const marker=[...delta('lime',A,B).cells].find(([k,id])=>!A.cells.has(k)&&id!==mat('gold_block'))
  assert(marker)
  const origin=xyz(marker[0])
  origin[1]+=Y
  const spec={player:other,live:true,origin,size:[1,1,1],waitMs:9500,pieces:[{from:[0,0,0],block:'gold_block'}]}
  const foreign=await call('model',spec)
  validate(foreign,1)
  const placed=await edit(foreign,'apply',other)
  assert(placed.undoable&&placed.synced&&placed.effect.status==='serverObserved')
  await joinPlayers(m,[player])
  const returned=await call('snapshot',{player,include:['pose']})
  assert.notDeepEqual(old.marker,returned.marker)
  report.newMarker=true
  const b=await pass('foreign')
  assert(b.conflict&&b.skipped===a.done&&b.writes===0)
  for(const who of [player,other]){
    const cell=await call('survey',{player:who,points:[origin]})
    assert.deepEqual(cell.states,['gold_block'])
  }
  phase('resolve')
  const cleared=await edit(foreign,'undo',other)
  assert(cleared.changed===1&&cleared.effect.status==='serverObserved')
  await call('session',{op:'leave',player:other})
  const c=await pass('continue')
  assert.equal(c.skipped,a.done)
  assert.equal(a.done+c.done,3051)
  assert.equal(a.writes+c.writes,7)
  const end=await pass('settled')
  assert.equal(end.skipped,3051)
  assert.equal(end.writes,0)
  phase('oracle-final')
  await verify(m,82088)
}
try{
  assert(m.status.capabilities.revise)
  assert(m.status.grants.allow.includes('build'))
  const list=await m.client.listTools()
  assert(list.tools.find(t=>t.name==='mc_construct').inputSchema.properties.op.enum.includes('revise'))
  await guards()
  await initial()
  // The operator supplied only the first version's aliases. The second
  // version uses ordinary mc_model pieces computed after initial placement.
  const B=compose(false)
  if(resume)await interrupt(B)
  else{
    const last=await run(B,'revise')
    await refresh(last)
    await run(B,'revert')
    await run(B,'repeat')
  }
  phase('restart')
  await call('lab',{op:'restart'})
  await joinPlayers(m,[player])
  await call('act',post('red'))
  const patch=delta('red',B,A)
  const {site,plan}=await planFor(patch.box,patch.batches[0])
  report.guards.lostOwner=await reject(plan,'revise','NOT_OWNED')
  await compare(m,site.ref,0)
  await verify(m,82088)
  report.ok=true
  console.log('PASS single builder, checked delta, reconnect, refusal, restart')
}catch(e){
  report.failed={tool:e.row?.tool,id:e.row?.id,error:e.row?.error??e.code}
  throw e
}finally{
  await m.close()
  for(const s of report.interruption??[])s.measured=totals(m.rows.filter(r=>r.phase===s.tag))
  for(const c of report.cycles) {
    const rows=m.rows.filter(r=>r.phase===c.tag)
    c.measured=totals(rows)
    c.review=totals(m.rows.filter(r=>r.phase===c.tag+'-review'))
    assert.equal(sum(rows,'verified'),c.targets)
  }
  save()
}
