// Can the unmodified MCP support a second design on the *same* live map?
// Know both masks before building, and leave one undoable layer per client.
// No game plugin, direct writes, operator commands or patched Studio.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {schematic} from '../../src/schematic.mjs'
import {generate,recipe,slices} from './tiles.mjs'
import {compose,metrics} from './map.mjs'
import {grid,data,Y,volume} from './canvas.mjs'
import {work,write,users,player,sum,totals} from './mcp.mjs'
import {begin,post,prepare,command,verify,joinPlayers} from './lab.mjs'
import {place,compare,validate} from './build.mjs'

const [label='layers']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(label))
const first=compose(true),second=compose(false)
const filtered=(cells,test)=>new Map([...cells].filter(([k,id])=>test(k,id)))
const same=(k,id)=>second.cells.get(k)===id
const changes=k=>first.cells.get(k)!==second.cells.get(k)
const parts=first.parts.map(({name,cells})=>({name,cells:filtered(cells,same)}))
const root=join(work,label)
mkdirSync(root,{recursive:true})
const folder=mkdtempSync(join(root,'stage-'))
const {read,tiles}=generate(folder,parts)
const layers=[]
for(const src of second.parts){
  const name=src.name
  const to=filtered(src.cells,changes)
  if(!to.size)continue
  const from=filtered(first.parts.find(t=>t.name===name).cells,changes)
  assert([...from.keys()].every(k=>to.has(k)))
  const {origin,size}=metrics(to)
  const box={origin:[origin[0],origin[1]+Y,origin[2]],size}
  function compile(cells,mode){
    const t={cells,origin,size}
    const pieces=recipe(t,'ribbons')
    if(slices(pieces).length===1)return {tool:'model',arg:{pieces},n:cells.size}
    const id=name+'_'+mode
    read[id]=join(folder,id+'.schem')
    writeFileSync(read[id],schematic(data,grid(cells,origin,size),[0,0,0]))
    return {tool:'schematic',arg:{op:'load',name:id},n:cells.size}
  }
  layers.push({name,box,A:compile(from,'a'),B:compile(to,'b'),who:users[layers.length+1]})
}
const report={base:sum(tiles,'count'),files:Object.keys(read).length,builders:layers.length+1,blocks:{},changes:[],cycles:[],ok:false}
assert(report.files<=32&&report.builders<=users.length)
for(const v of ['A','B'])report.blocks[v]=layers.reduce((a,t)=>a+t[v].n,0)
assert.equal(first.cells.size,report.base+report.blocks.A)
assert.equal(second.cells.size,report.base+report.blocks.B)
console.log(report)
if(process.argv.includes('--dry'))process.exit(0)
const manifest=prepare({schematics:{read},players:users.slice(0,report.builders)})
write(join(root,'run.local.json'),{manifest,folder})
const m=await begin(label,manifest)
const {call,phase,out}=m
async function review(who,p){
  const res=await call('compare',{player:who,ref:p.ref,limit:1})
  assert.equal(res.unknown,0)
  assert.equal(res.equal,true)
  return res
}
async function commit(who,plan,op){
  const res=await call('construct',{player:who,ref:plan.ref,op})
  assert.equal(res.effect.status,'serverObserved')
  assert.equal(res.synced,true)
  assert.equal(res.undoable,op==='apply')
  assert.equal(res.verified,plan.plan.targeted)
  assert.equal(res.changed,plan.plan.targeted)
  return res
}
const checkpoint=()=>write(join(out,'audit.json'),report)
async function whole(mode){
  phase('oracle-'+mode)
  const mismatch=mode==='B'?0:report.blocks.B
  const match='AF_CHECK cells='+second.cells.size+' mismatch='+mismatch
  const proof=await call('act',{...command('/tbaf verify',match),timeoutMs:10000})
  assert.equal(proof.effect.status,'observed')
  return mismatch
}
try{
  phase('frame')
  for(const part of parts){
    await call('act',post(part.name))
    for(const t of tiles.filter(t=>t.group===part.name)){
      const site=await call('survey',{player,origin:t.absolute,size:t.size,waitMs:9500,limit:1})
      assert.equal(site.unknown,0)
      assert.deepEqual(site.palette,[['air',volume(t.size)]])
      const p=await call('schematic',{op:'load',player,ref:site.ref,name:t.name})
      validate(p,t.count)
      await place(m,p)
      await compare(m,p.ref,0)
    }
  }
  report.frame=tiles.length
  console.log('Frame placed',report.base)
  phase('plans')
  await joinPlayers(m,layers.map(t=>t.who))
  await call('scenario',{details:true,steps:layers.map(t=>({...post(t.name,t.who),together:'arrive'}))})
  for(const t of layers){
    const {name,box,who,A,B}=t
    const site=await call('survey',{player:who,...box,waitMs:9500,limit:1})
    t.site=site
    assert.equal(site.unknown,0)
    for(const mode of [A,B]){
      const plan=await call(mode.tool,{player:who,ref:site.ref,...mode.arg})
      validate(plan,mode.n)
      mode.plan=plan
    }
    const diff=await call('compare',{player:who,ref:A.plan.ref,against:B.plan.ref,limit:1})
    assert.equal(diff.unknown,0)
    assert.equal(diff.changed,B.n)
    report.changes.push({name,A:A.n,B:B.n,mode:[A.tool,B.tool],volume:volume(box.size)})
  }
  phase('first')
  for(const {who,A}of layers){
    await commit(who,A.plan,'apply')
    await review(who,A.plan)
  }
  report.first=await whole('A')
  checkpoint()
  for(const [tag,from,to]of [['revise','A','B'],['revert','B','A'],['repeat','A','B']]){
    phase(tag)
    const cycle={tag,from,to,work:[],start:m.rows.length}
    report.cycles.push(cycle)
    for(const t of layers){
      const undone=await commit(t.who,t[from].plan,'undo')
      // Measure the hole after the first undo using the same baseline.
      if(tag==='revise')await review(t.who,t.site)
      const done=await commit(t.who,t[to].plan,'apply')
      await review(t.who,t[to].plan)
      cycle.work.push({name:t.name,erased:undone.changed,placed:done.changed,
        airTicks:done.tick-undone.tick,serverUs:done.serverMicros+undone.serverMicros})
    }
    cycle.againstFinal=await whole(to)
    console.log(tag,cycle.againstFinal,cycle.work.map(t=>t.airTicks))
    checkpoint()
  }
  // An unrelated read sequence must never turn a stale ref into a write.
  phase('pressure')
  const {who,box,B}=layers.at(-1)
  await review(who,B.plan)
  for(let n=0;n<8;n++){
    const survey=await call('survey',{player:who,origin:[box.origin[0]+n,box.origin[1],box.origin[2]],size:[4,3,4],limit:1})
    assert.equal(survey.unknown,0)
  }
  const gone=await call('construct',{player:who,ref:B.plan.ref,op:'undo'},{expect:'STALE_REGION'})
  report.eviction={reads:8,undo:gone.error}
  await verify(m,second.cells.size)
  phase('restart')
  await call('lab',{op:'restart'})
  await joinPlayers(m,[player])
  await verify(m,second.cells.size)
  report.ok=true
  console.log('Rehearsal passed on Paper')
} catch(e){
  report.failed={tool:e.row?.tool,id:e.row?.id,error:e.row?.error??e.code}
  throw e
} finally {
  await m.close()
  for(const c of report.cycles)c.measured=totals(m.rows.filter(r=>r.phase===c.tag))
  checkpoint()
}
