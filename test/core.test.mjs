import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFileSync,writeFileSync } from 'node:fs'
import { scratch } from '../src/fixtures.mjs'
import { action, authorize, scenarioStep } from '../src/contracts.mjs'
import { Requests, Journal, bounded, safeText } from '../src/core.mjs'
import { connection, driver, loadConfig, parseArgs, root } from '../src/config.mjs'
import { Paper, offlinePlayer, settings } from '../src/paper.mjs'
import { scenario } from '../src/scenario.mjs'
import { connect } from './client.mjs'

const read=path=>JSON.parse(readFileSync(resolve(root,path),'utf8'))
const local=loadConfig()
const external=read('examples/target.json')

test('managed rosters are bounded and match the shop and whitelist',()=>{
  const path=resolve(scratch('roster'),'project.json')
  const project=input=>{
    writeFileSync(path,JSON.stringify(input))
    return parseArgs(['--profile','263','--project',path])
  }
  assert.deepEqual(project({}).players,['LabAlice','LabBob'])
  const players=Array.from({length:8},(_,i)=>'LabAgent'+i)
  const cfg=project({players})
  assert.deepEqual(cfg.players,players)
  assert.match(settings(cfg),/max-players=8/)
  for(const list of [[],['LabBot','labbot'],[...players,'LabExtra'],['not allowed']]){
    assert.throws(()=>project({players:list,shop:false}),/Invalid settings/)
  }
  assert.throws(()=>project({players:['Alpha']}),{code:'SHOP_PLAYER_NAME'})
  assert.deepEqual(project({players:['Alpha'],shop:false}).players,['Alpha'])
})

test('each driver loads its own protocol and registry',()=>{
  for(const id of ['261','263']){
    const cfg=loadConfig(id)
    const {data}=driver(cfg)
    assert.equal(data.version.version,cfg.protocol)
    assert.equal(data.itemsByName[cfg.item].name,cfg.item)
    assert.equal(data.blocksByName[cfg.item].name,cfg.item)
    assert.equal(data.blocksByName.poplar_planks!==undefined,id==='263')
  }
})

test('lockfiles are portable, hash pinned and contain no local links',()=>{
  for(const file of ['package-lock.json','drivers/261/package-lock.json']){
    for(const [path,pkg] of Object.entries(read(file).packages)){
      if(!path)continue
      assert.match(path,/^node_modules\//)
      assert.match(pkg.resolved,/^https:\/\/(registry\.npmjs\.org|codeload\.github\.com)\//)
      assert.match(pkg.integrity,/^sha(512|256|1)-/)
      if(pkg.resolved.includes('codeload'))assert.match(pkg.resolved,/\/[a-f0-9]{40}$/)
    }
  }
})

test('external offline auth is limited to loopback. Grants and commands are explicit',()=>{
  const base=connection.parse(external)
  assert.equal(connection.safeParse({...base,host:'example.net'}).success,false)
  assert.equal(connection.safeParse({...base,players:['Alice','alice']}).success,false)
  assert.equal(connection.safeParse({...base,allow:['admin']}).success,false)
  assert.equal(connection.safeParse({...base,auth:'microsoft',host:'example.net'}).success,true)
  assert.throws(()=>authorize(base,{op:'dig'}),{code:'NOT_ALLOWED'})
  assert.throws(()=>authorize(base,{op:'buy'}),{code:'NOT_ALLOWED'})
  const command={...base,commands:['/shop']}
  authorize(command,{op:'command',text:'/shop'})
  assert.throws(()=>authorize(command,{op:'command',text:'/shop all'}),{code:'NOT_ALLOWED'})
  assert.throws(()=>new Paper(base),{code:'NOT_MANAGED'})
})

test('launch mode, players and executable sources are operator controlled',()=>{
  assert.throws(()=>parseArgs(['--profile','../other']),{code:'BAD_PROFILE'})
  assert.throws(()=>parseArgs(['--project','x','--target','y']),{code:'CONFLICTING_MODES'})
  assert.throws(()=>parseArgs(['--command','abc']),{code:'BAD_ARGUMENT'})
  const c=loadConfig('263',undefined,resolve(root,'examples/project.json'))
  assert.equal(c.shop,false)
  assert.equal(c.plugins[0].file,resolve(root,'local/Example.jar'))
})

test('managed Paper is restricted to loopback and has no RCON',async()=>{
  const props=settings(local).split('\n')
  for(const expected of ['server-ip=127.0.0.1','white-list=true','enforce-whitelist=true',
    'enable-rcon=false','enable-query=false','management-server-enabled=false'])assert.ok(props.includes(expected))
  assert.equal(offlinePlayer('LabAlice').uuid,'b9a93947-5c55-39b6-b47d-9338127154a9')
  await assert.rejects(new Paper(local).prepare(false),{code:'EULA_REQUIRED'})
})

test('action schema enforces chat, slot and geometry constraints',()=>{
  for(const a of [
    {op:'chat',text:' /unknown'},{op:'chat',text:'test\n/help'},
    {op:'click',slot:1,expected:'stick'},{op:'goto',at:[1,2]},
    {op:'dig',at:[0,0,0]},{op:'walk',direction:'left',ms:50000},
    {op:'shop',player:'Alice'},{op:'eval',code:'1+1'}
  ])assert.equal(action.safeParse(a).success,false)
  assert.equal(action.parse({op:'craft',item:'stick'}).times,1)
  for(const step of read('examples/purchase.json').steps)scenarioStep.parse(step)
  assert.equal(safeText('A\r\nB',3),'A  ')
})

test('retries are coalesced even in flight and never silently evicted',async()=>{
  const req=new Requests(2)
  let calls=0
  const run=async()=>({calls:++calls})
  const [a,b]=await Promise.all([req.once('x',{x:1},run),req.once('x',{x:1},run)])
  assert.deepEqual(a,{calls:1})
  assert.deepEqual(b,{calls:1,cached:true})
  await assert.rejects(req.once('x',{x:2},run),{code:'REQUEST_CONFLICT'})
  await assert.rejects(req.once('y',{},()=>{throw Error('failed')}),/failed/)
  await assert.rejects(req.once('y',{},run),/failed/)
  await assert.rejects(req.once('z',{},run),{code:'SESSION_LIMIT'})
  assert.equal(calls,1)
})

test('cursor pagination detects old sessions and missing events',()=>{
  const log=new Journal(2), mark=log.mark()
  log.append('a')
  log.append('b')
  let page=log.page({...mark,limit:1})
  assert.equal(page.cursor,1)
  assert.equal(page.more,true)
  log.append('c')
  assert.throws(()=>log.page(mark),{code:'TRACE_GAP'})
  page=log.page({...mark,after:page.cursor})
  assert.deepEqual(page.events.map(e=>e.kind),['b','c'])
  log.reset()
  assert.throws(()=>log.page(mark),{code:'STALE_CURSOR'})
})

test('timeouts and cancellation trigger cleanup',async()=>{
  let count=0
  const hang=()=>new Promise(()=>{})
  await assert.rejects(bounded(hang,15,undefined,()=>count++),{code:'TIMEOUT_UNKNOWN_OUTCOME'})
  await assert.rejects(bounded(hang,500,AbortSignal.abort(),()=>count++),{code:'CANCELLED'})
  assert.equal(count,2)
})

test('scenario authorizes all steps before the first change',async()=>{
  let calls=0
  const dummy={connected:true,act:()=>calls++}
  await assert.rejects(scenario(local,()=>dummy,[
    {player:'LabAlice',action:{op:'home'}},
    {player:'LabAlice',action:{op:'command',text:'/unknown'}}
  ]),{code:'NOT_ALLOWED'})
  assert.equal(calls,0)
})

test('MCP stdio exposes a limited target surface and an actionable status',async()=>{
  const {client,call}=await connect('--target',resolve(root,'examples/target.json'))
  try{
    const names=(await client.listTools()).tools.map(t=>t.name)
    for(const key of ['mc_lab','mc_logs','mc_inspect'])assert.ok(!names.includes(key))
    const result=await call('status')
    assert.deepEqual(result.permissions,[])
    assert.equal(result.project,'voxelstead/tickbridge')
    await call('act',{player:'LabAlice',action:{op:'jump'}},'NOT_ALLOWED')
    await call('observe',{player:'Unknown'},'UNKNOWN_PLAYER')
    assert.equal((await call('registry',{kind:'blocks',query:'poplar_planks'})).count,1)
    const status=await client.readResource({uri:'tickbridge://status'})
    assert.equal(JSON.parse(status.contents[0].text).mode,'target')
    assert.ok((await client.listPrompts()).prompts.some(p=>p.name==='verify-plugin'))
  }finally{await client.close()}
})
