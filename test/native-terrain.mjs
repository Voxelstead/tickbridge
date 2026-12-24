// Compare four complete Overworld columns with the server's own Anvil save.
// Only this fixture can run commands and read its fresh world after shutdown.
import assert from 'node:assert/strict'
import { existsSync,readFileSync,writeFileSync } from 'node:fs'
import { join,relative } from 'node:path'
import { inflateSync } from 'node:zlib'
import { setTimeout as sleep } from 'node:timers/promises'
import nbt from 'prismarine-nbt'
import { Fixture,digest } from '../src/fixtures.mjs'
import { driver,driverVersion,modern,root } from '../src/config.mjs'
import { parseState,stateOf } from '../src/materials.mjs'
import { readSchematic } from '../src/schematic.mjs'
import { connectNative,executable } from './client.mjs'

const version=process.argv[2]??'26.4.1'
const protocol=modern[version]
assert(protocol)
const player='LabAlice',fixture=new Fixture('vanilla',version)
const write=Object.fromEntries(Array.from({length:6},(_,i)=>['layer'+i,join(fixture.dir,'layer'+i+'.schem')]))
const size=[32,64,32]
const report=join(fixture.dir,'terrain.json')
console.log(relative(root,report))
let api,metrics
try{
  await fixture.prepare()
  const file=join(fixture.dir,'server.properties')
  writeFileSync(file,readFileSync(file,'utf8').replace('minecraft:flat','minecraft:normal')
    .replace(/^generator-settings=.*$/m,'generator-settings={}'))
  await fixture.start()
  fixture.send('forceload add -16 -16 15 15')
  // A fresh server can report "Done" before the origin is usable. Wait for
  // all four chunk columns on the server before timing out an actual login.
  const region='execute if loaded -16 64 -16 if loaded -16 64 0 if loaded 0 64 -16 if loaded 0 64 0'
  const ready=()=>fixture.lines.some(l=>/The (?:game )?time is \d+/.test(l))
  for(let i=0;i<120&&!ready();i++){
    fixture.send(region+' run time query gametime')
    await sleep(500)
  }
  assert(ready(),'server did not finish loading the four target chunks within 60s')
  const config=join(fixture.dir,'native.json')
  writeFileSync(config,JSON.stringify({version,host:'127.0.0.1',port:fixture.port,auth:'offline',
    marker:fixture.marker,players:[player],schematics:{write}}))
  api=await connectNative('--attach',config)
  const get=(k,args)=>api.call(k,{player,...args})
  await get('session',{op:'join'})
  fixture.send('gamemode spectator LabAlice')
  fixture.send('tp LabAlice 0.5 144 0.5')
  await get('wait',{expect:{op:'position',at:[0,144,0],radius:0.1},timeoutMs:10000})
  // A new region can take several seconds after the teleport. Bound the total wait.
  for(let i=0;i<6;i++){
    const test=await get('survey',{origin:[-16,48,-16],size,waitMs:10000})
    if(!test.unknown)break
    assert(test.timedOut&&i<5,'missing terrain after 60s')
  }
  fixture.send('tick freeze')
  for(let i=0;i<100&&!fixture.lines.some(l=>/frozen/i.test(l));i++)await sleep(50)
  assert.ok(fixture.lines.some(l=>/frozen/i.test(l)),'expected a frozen game')
  for(const [i,name] of Object.keys(write).entries()){
    const origin=[-16,i*64-64,-16]
    const {ref,known,unknown}=await get('survey',{origin,size})
    assert.equal(unknown,0)
    assert.equal(known,65536)
    await get('schematic',{op:'save',name,ref,offset:origin})
  }
  metrics=(await get('observe',{fields:['metrics']})).metrics
  await get('session',{op:'leave'})
}catch(e){
  console.error(fixture.lines.slice(-8))
  if(api)console.error(await api.call('status'))
  throw e
}finally{
  try{await api?.client.close()}finally{await fixture.stop()}
}

const {data}=driver({server:version,client:driverVersion(version),protocol,
  id:protocol>=778?'264':protocol>775?'263':'261'})
const layers=Object.values(write).map((path,i)=>{
  const box=readSchematic(data,readFileSync(path))
  assert.deepEqual(box.origin,[-16,i*64-64,-16])
  assert.deepEqual(box.size,size)
  return box.ids
})

function diskColumn(cx,cz){
  let base=join(fixture.dir,'world','region')
  if(!existsSync(base))base=join(fixture.dir,'world','dimensions','minecraft','overworld','region')
  const file=readFileSync(join(base,'r.'+(cx>>5)+'.'+(cz>>5)+'.mca'))
  const start=file.readUIntBE(4*((cx&31)+(cz&31)*32),3)*4096
  assert(start>=8192)
  const end=start+4+file.readUInt32BE(start)
  assert(end<=file.length)
  assert.equal(file[start+4],2)
  const raw=inflateSync(file.subarray(start+5,end),{maxOutputLength:8<<20})
  const chunk=nbt.simplify(nbt.parseUncompressed(raw))
  assert.equal(chunk.xPos,cx)
  assert.equal(chunk.zPos,cz)
  assert.equal(chunk.DataVersion,data.version.dataVersion)
  return chunk.sections
}

function state(entry){
  // Later saves can abbreviate default properties or use just the block name.
  if(typeof entry==='string')return parseState(data,entry).id
  const pairs=Object.entries(entry.Properties??entry.properties??{}).map(([k,v])=>k+'='+v)
  return parseState(data,(entry.Name??entry.id??entry[''])+(pairs.length?'['+pairs.join(',')+']':'')).id
}

const used=new Set(),biomes=new Set()
let cells=0,packed=0
for(const cx of [-1,0])for(const cz of [-1,0]){
  const sections=diskColumn(cx,cz)
  for(let sy=-4;sy<20;sy++){
    const section=sections.find(s=>s.Y===sy)
    assert(section)
    for(const name of section.biomes?.palette??[])biomes.add(name)
    const {palette,data:words}=section.block_states
    const ids=palette.map(state)
    const bits=Math.max(4,Math.ceil(Math.log2(ids.length)))
    const per=Math.floor(64/bits)
    if(ids.length>1){
      assert.equal(words.length,Math.ceil(4096/per))
      packed++
    }
    for(let i=0;i<4096;i++){
      const index=ids.length===1?0:Number((words[Math.floor(i/per)]>>BigInt((i%per)*bits))&BigInt((1<<bits)-1))
      const disk=ids[index]
      const x=cx*16+(i&15),y=sy*16+(i>>8),z=cz*16+((i>>4)&15)
      const wire=layers[(y+64)>>6][(y&63)*1024+(z+16)*32+(x+16)]
      if(wire!==disk)assert.fail(JSON.stringify({x,y,z,wire:stateOf(data,wire)?.key,disk:stateOf(data,disk)?.key}))
      used.add(disk)
      cells++
    }
  }
}
assert.equal(cells,393216)
assert(used.size>8&&packed>8)
const result={version,binary:digest(executable),jar:fixture.pin.sha256,cells,states:used.size,biomes:biomes.size,packed,received:metrics.chunks.received,finished:new Date().toISOString()}
writeFileSync(report,JSON.stringify(result,null,2)+'\n')
console.log('PASS',result)
