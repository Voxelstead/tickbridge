// Load the bundled example like a third-party plugin. The driver has no
// shortcuts or receipt parser in this test, only generic Mineflayer tools.
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync,mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig,root } from '../src/config.mjs'
import { sha } from '../src/core.mjs'
import { connect } from './client.mjs'

const id=process.argv[2]||'263'
const cfg=loadConfig(id)
const dir=mkdtempSync(join(root,'runtime','project-test-'))
const plugin=join(cfg.home,'bin','LabShop.jar')
const project=join(dir,'project.json'),target=join(dir,'target.json')
const A='LabAlice',B='LabBob'
const digest=sha(readFileSync(plugin))
writeFileSync(project,JSON.stringify({shop:false,plugins:[{name:'LabShop',file:plugin,sha256:digest}],
  commands:['/labshop','/labbalance']}))
writeFileSync(target,JSON.stringify({host:cfg.host,port:cfg.port,auth:'offline',players:[B]}))
const {client,call}=await connect('--profile',id,'--project',project)
const checks=[]
function pass(s){checks.push(s);console.log('PASS',s)}
try{
  const lab=await call('lab',{op:'start'})
  assert.equal(lab.artifacts['project-0'],digest)
  await call('session',{player:A,op:'join'})
  const state=await call('inspect',{player:A})
  assert.equal(state.plugins.LabShop.enabled,true)
  pass('owner-pinned plugin loaded and enabled')
  await call('act',{player:A,action:{op:'shop'}},'NOT_ALLOWED')
  const result=await call('scenario',{steps:[
    {player:A,action:{op:'command',text:'/labshop'}},
    {player:A,expect:{op:'menu',slot:4,item:cfg.item}},
    {player:A,action:{op:'click',slot:4,ref:'$menu',expected:cfg.item}},
    {player:A,expect:{op:'closed'}},
    {player:A,expect:{op:'inventory',item:cfg.item,count:4}},
    {player:A,expect:{op:'paper_inventory',item:cfg.item,count:4}}
  ]})
  assert.equal(result.passed,true)
  const sent=await call('act',{player:A,action:{op:'command',text:'/labbalance'}})
  await call('wait',{player:A,expect:{op:'message',contains:'LAB STATE balance=80 count=4',...sent.before}})
  pass('generic command, menu, click, message and server inventory')
  const other=await connect('--profile',id,'--target',target)
  try {
    assert.equal((await other.call('status')).mode,'target')
    await other.call('session',{op:'join',player:B})
    assert.equal((await other.call('observe',{player:B})).username,B)
    await other.call('act',{player:B,action:{op:'jump'}},'NOT_ALLOWED')
    await other.call('act',{player:B,action:{op:'command',text:'/labshop'}},'NOT_ALLOWED')
    assert.equal((await call('inspect',{player:A})).online,2)
    await other.call('session',{op:'leave',player:B})
    pass('independent read-only client joins an existing server')
  }finally{await other.client.close()}
  const fresh=await call('lab',{op:'fresh'})
  assert.notEqual(fresh.runId,lab.runId)
  await call('session',{player:A,op:'join'})
  assert.equal((await call('inspect',{player:A})).inventory['minecraft:'+cfg.item]??0,0)
  pass('fresh run creates a clean world')
} catch(error){
  console.error((await call('logs',{limit:12})).lines.map(l=>l.text).join('\n'))
  throw error
} finally{
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
writeFileSync(join(root,'runtime','project-'+id+'.json'),
  JSON.stringify({profile:id,sha256:digest,checks,finished:new Date().toISOString()},null,2)+'\n')
