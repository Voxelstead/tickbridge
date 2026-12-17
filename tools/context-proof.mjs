
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join,relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Fixture } from '../src/fixtures.mjs'
import { root } from '../src/config.mjs'
import { connect } from '../test/client.mjs'

// A disposable, plugin-free server. All commands are private to the fixture.
// Do not accept an address, existing world, user credentials or console input.
const host=new Fixture('vanilla','1.21.11')
const player='LabAlice'
const file=join(host.dir,'attach.local.json')
const report=join(host.dir,'context-proof.json')
const result={source:'bot',checks:[],status:'untested',replay:'node tools/context-proof.mjs'}
console.log(relative(root,report))
let client
try{
  await host.prepare()
  host.configure('view-distance=2\n')
  await host.start()
  writeFileSync(file,JSON.stringify({host:'127.0.0.1',port:host.port,marker:host.marker,version:host.version,
    auth:'offline',players:[player]}))
  const connection=await connect('--attach',file)
  client=connection.client
  const {call}=connection
  const observe=()=>call('observe',{player})
  const joinBot=(requestId,error)=>call('session',{op:'join',player,requestId},error)
  const first=await joinBot('initial')
  const edge=x=>Math.floor(x)+((Math.floor(x)&15)>7?63:-63)
  const origin=[edge(first.position[0]),-61,edge(first.position[2])]
  const unknown=await call('survey',{player,origin,size:[2,2,2],waitMs:0})
  assert.equal(unknown.unknown,8)
  await call('model',{player,at:[0,-60,0],source:unknown.ref},'INCOMPLETE_SOURCE')
  result.checks.push('eight unloaded cells stay unknown and cannot be copied')
  const since=(await observe()).marker
  for(let i=0;i<264;i++){
    host.send('tellraw LabAlice "local-epoch-'+i+'"')
    if(i%24===23)await sleep(75)
  }
  for(let attempt=0;attempt<50&&(await observe()).marker.after-since.after<=256;attempt++)await sleep(100)
  const gap=await call('events',{player,...since})
  assert(gap.gap&&!gap.historyComplete&&gap.resynchronized.connected)
  assert.equal(gap.resynchronized.marker.session,first.marker.session)
  const current=(await observe()).marker
  host.send('tellraw LabAlice "after-gap"')
  await call('wait',{player,expect:{op:'message',contains:'after-gap',...current}})
  result.checks.push('resynchronized after a live journal overflow')
  async function change(name,command,oldRequest){
    const before=await observe()
    const survey=await call('survey',{player,size:[3,3,3]})
    const pending=client.callTool({name:'mc_events',arguments:{player,...before.marker,kinds:['receipt'],waitMs:10000}})
    await sleep(100)
    host.send(command)
    const page=await pending
    assert(page.isError&&['STALE_CURSOR','STALE_OBSERVATION'].includes(page.structuredContent.error),
      name+' did not fence the old read')
    await sleep(950)
    const after=await observe()
    assert.notEqual(after.marker.session,before.marker.session)
    assert(after.evidence.epoch>before.evidence.epoch)
    await call('compare',{player,ref:survey.ref},'STALE_REGION')
    await joinBot(oldRequest,'STALE_RESULT')
    result.checks.push(name+' invalidated a pending read, cached response and region')
    return after
  }
  const respawn=await change('respawn','kill LabAlice','initial')
  assert.equal(respawn.dimension,first.dimension)
  host.send('gamemode spectator LabAlice')
  await sleep(450)
  await joinBot('overworld')
  const nether=await change('dimension','execute in minecraft:the_nether run tp LabAlice 0 90 0','overworld')
  assert.notEqual(nether.dimension,respawn.dimension)
  await joinBot('nether')
  await call('session',{op:'leave',player})
  const again=await joinBot('reconnected')
  assert.notEqual(again.marker.session,nether.marker.session)
  await joinBot('nether','STALE_RESULT')
  result.checks.push('reconnect rejected a cached response')
  await call('session',{op:'leave',player})
  result.status='pass'
  console.log('PASS',result.checks.join(', '))
}catch(error){
  result.status='fail'
  throw error
}finally{
  try{await client?.close()}finally{
    await host.stop()
    writeFileSync(report,JSON.stringify({...host.provenance(),...result},null,2))
  }
}
