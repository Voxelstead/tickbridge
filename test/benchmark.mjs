import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { join } from 'node:path'
import { profiles,root } from '../src/config.mjs'
import { connect } from './client.mjs'

// Real requests over stdio. Run the same script and workload on both revisions.
const [profile='263',label='current']=process.argv.slice(2).filter(arg=>arg!=='--compact')
assert.ok(['261','263'].includes(profile)&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,23}$/.test(label),
  'Use node test/benchmark.mjs [263|261] [label] [--compact]. Labels may contain letters, numbers, dots, dashes and underscores.')
const cfg=profiles[profile]
const player='LabAlice'
const {client,call}=await connect('--profile',profile,...(process.argv.includes('--compact')?['--compact']:[]))
const results={}
async function sample(key,repeats,run){
  const times=[]
  let bytes=0
  for(let i=0;i<repeats;i++){
    const start=performance.now()
    const result=await run()
    times.push(+(performance.now()-start).toFixed(2))
    bytes+=Buffer.byteLength(JSON.stringify(result))
  }
  const sorted=times.toSorted((a,b)=>a-b)
  const p=q=>sorted[Math.ceil(q*repeats)-1]
  const summary={n:times.length,p50:p(.5),p95:p(.95),meanBytes:Math.round(bytes/repeats)}
  results[key]={...summary,times}
  console.log(key,JSON.stringify(summary))
}
const act=op=>call('act',{player,action:{op}})
const snapshot=()=>call('inspect',{player})
try{
  const catalog=await client.listTools()
  const names=catalog.tools.map(t=>t.name)
  await sample('start',1,()=>call('lab',{op:'start'}))
  await sample('join',1,()=>call('session',{op:'join',player}))
  await act('home')
  await call('wait',{player,expect:{op:'block',at:[0,-61,0],expected:'grass_block'}})
  await call('wait',{player,expect:{op:'block',at:[-2,-60,0],expected:'crafting_table'},timeoutMs:8000})
  const base=await snapshot()
  assert.equal(base.version,cfg.server)
  assert.equal(base.build,cfg.build)
  await sample('registry',100,()=>call('registry',{kind:'items',query:'planks'}))
  await sample('observe',60,()=>call('observe',{player}))
  await sample('inspect',18,snapshot)
  await sample('fourConcurrentInspects',5,async()=>{
    const snapshots=await Promise.all(Array.from({length:4},snapshot))
    for(const observed of snapshots)assert.equal(observed.uuid,base.uuid)
    return snapshots
  })
  await sample('shopAndClose',8,async()=>{
    const {state}=await act('shop')
    assert.ok(state.menu.slots.some(i=>i.name===cfg.item))
    return call('act',{player,action:{op:'close',ref:state.menu.ref}})
  })
  const at=[[-2,-60,0],[0,-61,0],[2,-60,0],[1,-60,0]]
  await sample('fourBlocksSerial',6,async()=>{
    const blocks=[]
    for(const pos of at) blocks.push((await call('inspect',{player,at:pos})).block)
    assert.deepEqual(blocks,['minecraft:crafting_table','minecraft:grass_block','minecraft:air','minecraft:air'])
    return blocks
  })
  if(names.includes('mc_snapshot')){
    await sample('fourBlocksBatch',6,async()=>{
      const snapshot=await call('snapshot',{player,blocks:at,include:['blocks']})
      assert.deepEqual(snapshot.blocks.map(i=>i.server),['minecraft:crafting_table','minecraft:grass_block','minecraft:air','minecraft:air'])
      return snapshot
    })
  }
  await sample('stop',1,()=>call('lab',{op:'stop'}))
  writeFileSync(join(root,'runtime','bench-'+profile+'-'+label+'.json'),
    JSON.stringify({profile,label,node:process.version,platform:process.platform,build:base.build,version:base.version,
      when:new Date().toISOString(),schemaBytes:Buffer.byteLength(JSON.stringify(catalog)),results},null,2)+'\n')
}finally{
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
