import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { protocols } from './config.mjs'
import { connect,connectNative } from '../test/client.mjs'

const player='LabAlice'
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2])
export const features=['login','spawn','position','inventory','movement','reconnect']
export const emptyChecks=()=>Object.fromEntries(features.map(name=>[name,{status:'untested'}]))

// Only the isolated fixture owns the process. The attached MCP receives no
// server controls or access to the console, even when used for restart tests.
export async function missingMod(host,row){
  await host.stop()
  await host.start(true)
  const {client}=await (row.driver==='native'?connectNative:connect)('--attach',join(host.dir,'attach.local.json'))
  try{
    const reply=await client.callTool({name:'mc_session',arguments:{player,op:'join',requestId:'missing-mod'}})
    const result=reply.structuredContent
    assert(reply.isError&&result?.error==='CLIENT_MOD_REQUIRED','Expected CLIENT_MOD_REQUIRED, got '+JSON.stringify(result).slice(0,320))
    row.checks.missingClientMod={status:'pass',source:'server',channel:'tickbridge_probe:client',error:result.error}
  }finally{await client.close()}
}
export async function conformance(host,row,restart=false){
  const file=join(host.dir,'attach.local.json')
  const target={host:'127.0.0.1',port:host.port,auth:'offline',version:row.client??row.version,
    players:[player],allow:['move'],marker:host.marker,driver:row.driver,route:row.route,backend:row.route==='via'?row.version:undefined}
  const native=row.driver==='native'
  if(native)delete target.driver
  writeFileSync(file,JSON.stringify(target))
  const {client,call}=await (native?connectNative:connect)('--attach',file)
  const session=op=>call('session',{op,player})
  const observe=()=>call('observe',{player})
  const pass=(name,evidence)=>{row.checks[name]={status:'pass',source:'bot',time:Date.now(),...evidence}}
  const stopAfter=name=>{
    if(row.only!==name)return false
    for(const result of Object.values(row.checks))if(result.status==='untested')result.status='skipped'
    return true
  }
  try{
    row.at='rights'
    const names=(await client.listTools()).tools.map(t=>t.name)
    for(const name of ['lab','logs','diagnose','construct','case','inspect'])assert(!names.includes('mc_'+name))
    const status=await call('status')
    assert.equal(status.mode,'attach')
    assert.equal(status.capabilities.lifecycle,false)
    assert.equal(status.capabilities.studio,false)
    assert.deepEqual(status.grants.allow,['move'])
    await call('act',{player,action:{op:'chat',text:'not sent'}},'NOT_ALLOWED')
    pass('rights',{source:'mcp',allowed:['move']})
    if(stopAfter('rights'))return
    row.at='login'
    const first=await session('join')
    assert.equal(first.username,player)
    assert.equal(first.protocol,protocols[target.version])
    assert.equal(first.evidence.login,true)
    pass('login',{protocol:first.protocol,advertised:first.advertised})
    if(stopAfter('login'))return
    row.at='spawn'
    assert(first.evidence.spawn&&first.connected)
    pass('spawn',{dimension:first.dimension})
    if(stopAfter('spawn'))return
    row.at='position'
    if(host.kind==='pumpkin'){
      // Pumpkin generates normal terrain. Use a short isolated, level lane
      // high above the spawn column and wait for both block and pose packets.
      // Reproduce the original failing seed. A loaded spawn block does not
      // imply that a /fill spanning four columns will be accepted.
      const [x,,z]=first.position.map(v=>Math.floor(v/16)*16+8)
      const lane=await call('survey',{player,origin:[x-6,218,z-6],size:[13,4,13],waitMs:8000})
      assert.equal(lane.unknown,0,'Pumpkin lane is not entirely loaded')
      host.send('fill '+[x-6,218,z-6,x+6,218,z+6,'minecraft:stone'].join(' '))
      await call('wait',{player,expect:{op:'block',at:[x,218,z],expected:'stone'},timeoutMs:8000})
      host.send('fill '+[x-6,219,z-6,x+6,221,z+6,'minecraft:air'].join(' '))
      await call('wait',{player,expect:{op:'block',at:[x,219,z],expected:'air'},timeoutMs:8000})
      host.send('tp '+player+' '+[x+0.5,219,z+0.5].join(' '))
      await call('wait',{player,expect:{op:'position',at:[x,219,z],radius:0.1},timeoutMs:8000})
    }
    const start=(await observe()).position
    assert(start.length===3&&start.every(Number.isFinite))
    pass('position',{at:start})
    if(stopAfter('position'))return
    row.at='inventory'
    host.send('give LabAlice minecraft:stone 3')
    await call('wait',{player,expect:{op:'inventory',item:'stone',count:3},timeoutMs:8000})
    const sync=await observe()
    assert.equal(sync.evidence.inventorySync,true,'A complete player inventory update is required')
    assert.equal(sync.inventory.filter(i=>i.name==='stone').reduce((n,i)=>n+i.count,0),3)
    pass('inventory',{item:'stone',count:3,fullWindow:sync.evidence.inventorySync})
    if(stopAfter('inventory'))return
    row.at='movement'
    await call('act',{player,action:{op:'walk',direction:'forward',ms:650}})
    await sleep(350)
    const end=(await observe()).position
    assert(distance(start,end)>0.8,'No displacement')
    await session('leave')
    if(restart){
      row.at='restart'
      await host.stop()
      await host.start()
      assert.equal(host.boots,2)
      pass('restart',{source:'server',boots:2})
      if(stopAfter('restart'))return
    }
    row.at='reconnect'
    const second=await session('join')
    assert.notEqual(first.marker.session,second.marker.session)
    assert(second.connected&&second.evidence.login&&second.evidence.spawn)
    await call('wait',{player,expect:{op:'inventory',item:'stone',count:3}})
    const saved=(await observe()).position
    pass('reconnect',{sessionChanged:true,stone:3})
    row.at='movement'
    assert(distance(start,saved)>0.8&&distance(end,saved)<0.6,'New session did not confirm the displaced position')
    pass('movement',{from:start,to:end,afterReconnect:saved})
    if(restart)pass('persistence',{stone:3,afterRestart:saved})
    await session('leave')
  }finally{await client.close()}
}
