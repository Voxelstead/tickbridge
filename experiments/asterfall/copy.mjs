// Bridge the *unmodified* JavaScript model API to the native Studio API.
// Fixed operator aliases only. No plugin builds a block in this test.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {connect as openJs} from '../../test/client.mjs'
import {readSchematic} from '../../src/schematic.mjs'
import {voxels} from '../../src/terrain.mjs'
import {arch} from './arch.mjs'
import {add,rotate,nativeArch,data,volume} from './canvas.mjs'
import {begin,post,prepare,joinPlayers} from './lab.mjs'
import {player,users,work,read,write,tokens,totals,compact,sha} from './mcp.mjs'
import {place,compare,validate} from './build.mjs'

const [label='reuse',kind='mixed']=process.argv.slice(2)
assert(['full','mixed','template'].includes(kind))
assert(/^[a-z0-9_-]+$/i.test(label))
const out=join(work,label)
mkdirSync(out,{recursive:true})
const folder=mkdtempSync(join(out,'draft-'))
const turns=[0,1,2,3],plaza=[0,96,39]
const files=Object.fromEntries(turns.map(r=>['turn'+r,join(folder,'turn'+r+'.schem')]))
const rebuilt=join(folder,'rebuilt.schem')
const flips=Object.fromEntries(turns.map(r=>['flip'+r,join(folder,'flip'+r+'.schem')]))
const aliases=kind==='mixed'?files:kind==='template'?{arch:join(work,'arch.schem')}:{}
const manifest=prepare({players:users.slice(0,3),schematics:{read:aliases,write:{rebuilt,...(kind==='template'?flips:{})}}})
write(join(out,'run.local.json'),{manifest,folder})
const input=nativeArch(),raw=[...voxels(data,input)]
const report={kind,source:sha(readFileSync(join(work,'arch.schem'))),blocks:raw.length,states:new Set(raw.map(c=>c.state.id)).size,variants:[],models:{},placed:[]}
const sub=(a,b)=>a.map((v,i)=>v-b[i])
const equivalent=(a,b)=>a.join()===b.join()
const world=(g,anchor)=>new Map([...voxels(data,g)].map(c=>[add(anchor,c.at).join(),c.state.key]))
const difference=(a,b)=>[...new Set([...a.keys(),...b.keys()])].filter(k=>a.get(k)!==b.get(k)).length
const badge=[-1,9,1],lamp=[0,9,2]
const transform=([x,y,z],r,mirror)=>rotate([mirror?-x:x,y,z],r)
function expected(anchor,r=0,mirror=false,edit=true){
  // Independent of the JS orient() implementation. The gate only contains
  // straight stairs, disconnected fences and logs with horizontal axes.
  const sides=['north','east','south','west']
  return new Map(raw.map(({at,state})=>{
    let s=state.key
    if(edit&&equivalent(at,lamp)){assert.equal(s,'sea_lantern');s='ochre_froglight[axis=y]'}
    if(mirror&&equivalent(at,badge)){assert.equal(s,'blue_wool');s='gold_block'}
    if(r%2)s=s.replace(/axis=([xz])/,(_,d)=>'axis='+(d==='x'?'z':'x'))
    s=s.replace(/facing=(north|east|south|west)/,(_,d)=>{
      const side=mirror?({east:'west',west:'east'}[d]??d):d
      return 'facing='+sides[(sides.indexOf(side)+r)%4]
    })
    return [add(anchor,transform(at,r,mirror)).join(),s]
  }))
}
const shifts=[]
async function draft(){
  const cfg=join(out,'js.local.json'),player=users[1]
  const {host,auth,version,port,marker}=read(manifest)
  assert.equal(host,'127.0.0.1')
  write(cfg,{host,auth,version,port,marker,players:[player],allow:[],commands:[]})
  const js=await openJs('--attach',cfg,'--compact','--design',join(work,'arch.schem'))
  let joined=false
  const cost=(a,b)=>({inB:compact(a),bodyB:compact(b),argT:tokens(JSON.stringify(a)),bodyT:tokens(JSON.stringify(b))})
  const plan=async(id,a)=>{
    const args={player,...a}
    const res=await js.call('model',args)
    assert.equal(res.diff.totals.unknown,0)
    report.models[id]=cost(args,res)
    return res
  }
  async function exportGrid(model){
    const args={player,ref:model.ref}
    const msg=await js.client.callTool({name:'mc_schematic',arguments:args})
    const meta=msg.structuredContent
    assert(!msg.isError&&meta?.ok)
    const bytes=Buffer.from(msg.content.find(c=>c.type==='resource').resource.blob,'base64')
    assert.equal(bytes.length,meta.bytes)
    const g=readSchematic(data,bytes)
    assert.deepEqual(g.size,model.size)
    assert.deepEqual(add(model.anchor,g.origin),model.origin)
    return {g,bytes,exportCost:{...cost(args,meta),mediaB:bytes.length,outB:compact(msg)},cells:world(g,model.anchor)}
  }
  try{
    const tools=await js.client.listTools()
    const status=await js.call('status')
    assert.equal(status.mode,'attach')
    assert.equal(status.protocol,777)
    assert(status.compact&&status.models.includes('loaded')&&!status.capabilities.studio)
    assert.deepEqual(status.grants,{allow:[],commands:[]})
    for(const name of ['model','schematic','describe'])assert(tools.tools.some(t=>t.name==='mc_'+name))
    const describeArgs={kind:'model',op:'point'}
    const info=await js.call('describe',describeArgs)
    report.catalog={tools:tools.tools.length,tokens:tokens(JSON.stringify(tools)),point:cost(describeArgs,info)}
    await js.call('session',{op:'join',player})
    joined=true
    const ready=await js.call('status')
    assert.deepEqual(ready.readiness.connected,[player])
    // Even a template must be planned near the JS player. No teleport grant.
    const rejected=await js.call('model',{player,at:plaza,example:'loaded'},'OUT_OF_RANGE')
    report.remote=rejected.error
    const at=[0,-52,0]
    const survey={player,origin:[-16,-55,-16],size:[32,21,32],waitMs:6000}
    const box=await js.call('survey',survey)
    report.station=cost(survey,box)
    const base=await plan('import',{at,example:'loaded'})
    const ref=base.ref
    const original=await exportGrid(base)
    assert.deepEqual(original.cells,expected(at,0,false,false))
    const min=sub(base.origin,at)
    report.original={size:input.size,offset:input.origin,bounds:base.size,min}
    const plain=await plan('unchanged',{at,source:ref})
    const moved=await exportGrid(plain)
    const drift=sub(plain.origin,base.origin)
    report.copy={drift,changed:difference(moved.cells,original.cells)}
    assert.deepEqual(moved.cells,expected(add(at,drift),0,false,false))
    const point=(at,paint='ochre_froglight')=>({op:'point',at,paint})
    const naive=await plan('naive',{at,source:ref,spec:{steps:[point(lamp)]}})
    const wrong=await exportGrid(naive)
    report.copy.naiveBlocks=naive.blocks
    report.copy.naiveDiff=difference(wrong.cells,expected(at))
    const steps=arch().pieces.map(({block:paint,from,to})=>to?
      {op:'box',paint,from:add(input.origin,from),to:add(input.origin,to)}:point(add(input.origin,from),paint))
    const implicit=await plan('implicit',{at,spec:{steps:[...steps,point(lamp)]}})
    const sample=await exportGrid(implicit)
    const exact=expected(at)
    report.copy.autoLinks=[...sample.cells].filter(([k,s])=>exact.get(k)!==s).map(([k,s])=>({at:sub(k.split(',').map(Number),at),from:exact.get(k),to:s}))
    assert.equal(report.copy.autoLinks.length,4)
    for(const step of steps)if(step.paint==='dark_oak_fence')step.paint+='[north=false]'
    const full=await plan('full',{at,spec:{steps:[...steps,point(lamp)]}})
    const explicit=await exportGrid(full)
    report.copy.fullDiff=difference(explicit.cells,expected(at))
    assert.equal(report.copy.fullDiff,0)
    for(const mirror of [false,true])for(const r of turns){
      const offset=transform(min,r,mirror)
      const steps=[point(sub(lamp,min))]
      if(mirror)steps.push(point(sub(badge,min),'gold_block'))
      const id=(mirror?'flip':'turn')+r
      const model=await plan(id,{at:add(at,offset),source:ref,rotate:90*r,mirror,spec:{steps}})
      const {g,cells,bytes,exportCost}=await exportGrid(model)
      const diff=difference(cells,expected(at,r,mirror))
      report.variants.push({id,diff,blocks:model.blocks,offset:g.origin,exportCost})
      assert.equal(diff,0,id)
      if(!mirror){
        writeFileSync(files[id],bytes,{flag:'wx'})
        shifts[r]={size:g.size,offset:g.origin,origin:add(add(plaza,rotate([0,0,-15],r)),add(offset,g.origin))}
      }
    }
    // A dependent copy must not mutate the source.
    assert.deepEqual((await exportGrid(base)).cells,original.cells)
  }finally{
    try{if(joined)await js.call('session',{op:'leave',player})}finally{await js.client.close()}
  }
}

const observer=users[2]
const pivot=[7,0,3]
const edit={from:[7,9,5],block:'ochre_froglight'}
function explicit(r,at){
  const origin=add(at,r%2?[-3,0,-7]:[-7,0,-3])
  const local=p=>sub(add(at,rotate(sub(p,pivot),r)),origin)
  const sides=['north','east','south','west']
  const pieces=[...arch().pieces,edit].map(({from,to,block})=>{
    if(r%2)block=block.replace(/axis=([xz])/,(_,d)=>'axis='+(d==='x'?'z':'x'))
    block=block.replace(/facing=(north|east|south|west)/,(_,d)=>'facing='+sides[(sides.indexOf(d)+r)%4])
    return {from:local(from),...(to?{to:local(to)}:{}),block}
  })
  return {player,origin,size:r%2?[7,14,15]:input.size,live:true,waitMs:9500,pieces}
}
async function controls(m,ref){
  m.phase('controls')
  const template={ref,at:plaza,pivot}
  const guard=async(request,expect)=>{
    const res=await m.call('model',{player,template:{...template,...request}},{expect})
    report.guards.push(res.error)
  }
  report.guards=[]
  await guard({rotate:45},'INVALID_TRANSFORM')
  await guard({pivot:[15,0,0]},'INVALID_TRANSFORM')
  await guard({at:[29999984,99,0]},'MODEL_BOUNDS')
  await guard({replace:[['sea_lantern','cake[bites=1]']]},'UNSUPPORTED_ORIENTATION')
  await guard({replace:[['blue_wool','red_wool'],['minecraft:blue_wool','gold_block']]},'DUPLICATE_STATE')
  await guard({replace:Array(33).fill(['sea_lantern','gold_block'])},'REMAP_LIMIT')
  const sample=await m.call('survey',{player,origin:plaza,size:[1,1,1],limit:1})
  await guard({ref:sample.ref,pivot:[0,0,0]},'TEMPLATE_REQUIRED')
  const live=await m.call('model',{player,template,live:true})
  await guard({ref:live.ref},'DETACHED_TEMPLATE_REQUIRED')
  const reject=await m.call('construct',{player,op:'apply',ref},{expect:'SURVEY_REQUIRED'})
  report.guards.push(reject.error)
  for(const r of turns){
    const plan=await m.call('model',{player,template:{...template,rotate:90*r,mirror:true},pieces:[edit,{from:add(pivot,badge),block:'gold_block'}]})
    const name='flip'+r
    await m.call('schematic',{op:'save',name,ref:plan.ref,player,offset:plan.origin})
    const bytes=readFileSync(flips[name])
    const cells=world(readSchematic(data,bytes),[0,0,0])
    const diff=difference(cells,expected(plaza,r,true))
    report.variants.push({id:name,diff,blocks:cells.size})
    assert.equal(diff,0)
  }
  const check=await m.call('model',{player,template:{ref,at:[0,0,0],pivot}})
  const diff=await m.call('compare',{player,ref,against:check.ref})
  assert.equal(diff.changed,0)
}
const m=await begin(label,manifest)
try{
  assert(m.status.capabilities.studio&&m.status.grants.allow.includes('build'))
  const schema=(await m.client.listTools()).tools.find(v=>v.name==='mc_model')
  assert.equal(!!schema.inputSchema.properties.template,kind==='template')
  report.modelSchema=tokens(JSON.stringify(schema))
  m.phase('station')
  assert.equal((await m.call('act',post('plot'))).effect.status,'observed')
  let ref
  if(kind==='mixed')await draft()
  if(kind==='template'){
    m.phase('import')
    const src=await m.call('schematic',{player,op:'load',name:'arch'})
    assert.deepEqual(src.offset,input.origin)
    ref=src.ref
    await controls(m,ref)
  }
  const target=new Map()
  for(const r of turns){
    const at=add(plaza,rotate([0,0,-15],r))
    m.phase('build')
    let plan
    if(kind==='mixed'){
      const {size,origin,offset}=shifts[r]
      const site=await m.call('survey',{player,size,origin,waitMs:9500,limit:1})
      assert.equal(site.unknown,0)
      assert.deepEqual(site.palette,[['air',volume(size)]])
      plan=await m.call('schematic',{op:'load',name:'turn'+r,player,ref:site.ref})
      assert.deepEqual(plan.offset,offset)
    }else if(kind==='template'){
      plan=await m.call('model',{player,live:true,waitMs:9500,template:{ref,at,pivot,rotate:90*r},pieces:[edit]})
      assert.deepEqual(plan.origin,explicit(r,at).origin)
      assert.deepEqual(plan.size,explicit(r,at).size)
    }else plan=await m.call('model',explicit(r,at))
    validate(plan,raw.length)
    const result=await place(m,plan)
    await compare(m,plan.ref,0)
    report.placed.push({turn:90*r,origin:plan.origin,changed:result.changed,verified:result.verified,effect:result.effect.status})
    for(const [k,v]of expected(at,r))target.set(k,v)
  }
  assert.equal(target.size,4*311)
  m.flush()
  const main=m.rows.filter(r=>['build','import'].includes(r.phase))
  report.build=totals(main)
  report.nativeModels=main.filter(v=>v.tool==='model').map(({inB,bodyB,argT,bodyT})=>({inB,bodyB,argT,bodyT}))
  const mixed=kind==='mixed'?[report.models.import,...turns.flatMap(r=>[report.models['turn'+r],report.variants[r].exportCost])]:[]
  const {calls,argT,bodyT,mediaB}=totals([...main,...mixed])
  report.workflow={calls,argT,bodyT,mediaB}
  console.log(kind,report.workflow)
  m.phase('proof')
  await joinPlayers(m,[observer])
  assert.equal((await m.call('act',post('plot',observer))).effect.status,'observed')
  const box={origin:[-22,96,17],size:[45,14,45]}
  const all=await m.call('survey',{player:observer,...box,waitMs:9500,limit:1})
  assert.equal(all.unknown,0)
  assert.equal(all.known,volume(box.size))
  const frame=await m.call('view',{player:observer,ref:all.ref,mode:'iso',width:512},{image:'arches'})
  assert.equal(frame.render.clientPixels,false)
  await m.call('schematic',{op:'save',name:'rebuilt',player:observer,ref:all.ref,offset:box.origin})
  const bytes=readFileSync(rebuilt),g=readSchematic(data,bytes)
  assert.deepEqual(g.size,box.size)
  assert.deepEqual(g.origin,box.origin)
  const actual=world(g,[0,0,0])
  report.proof={known:all.known,unknown:all.unknown,blocks:actual.size,differences:difference(actual,target),schematic:sha(bytes)}
  assert.deepEqual(actual,target)
  report.ok=true
  console.log('verified',report.proof)
}finally{
  write(join(out,'audit.json'),report)
  await m.close()
}
