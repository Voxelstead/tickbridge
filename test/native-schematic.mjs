// Independent codecs. Legacy JS writes a real design, Rust reads and
// re-exports, JS verifies every state. No Paper or world files required.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { driver,loadConfig,root } from '../src/config.mjs'
import { scratch } from '../src/fixtures.mjs'
import { readDesign,readSchematic,schematic } from '../src/schematic.mjs'
import { connectNative } from './client.mjs'

const player='LabAlice'
for(const profile of ['261','263']){
  const cfg=loadConfig(profile),{data}=driver(cfg)
  const dir=scratch('schematic-'+profile)
  const input=join(dir,'lodge.schem'),output=join(dir,'native.schem'),settings=join(dir,'files.local.json')
  const original=readDesign(data,join(root,'examples/lodge.json'))
  const written=schematic(data,original,[0,0,0])
  const base=readSchematic(data,written)
  writeFileSync(input,written)
  writeFileSync(settings,JSON.stringify({host:'127.0.0.1',players:[player],version:cfg.server,auth:'offline',
    schematics:{read:{lodge:input},write:{copy:output}}}))
  const {client,call}=await connectNative('--attach',settings)
  try {
    const loaded=await call('schematic',{op:'load',name:'lodge',player,requestId:'import'})
    assert.deepEqual(loaded.size,base.size)
    assert.deepEqual(loaded.offset,base.origin)
    assert.equal(loaded.source,'simulation')
    const exported=await call('schematic',{op:'save',name:'copy',player,ref:loaded.ref,offset:loaded.offset,requestId:'export'})
    assert.equal(exported.dataVersion,data.version.dataVersion)
    assert.deepEqual(readSchematic(data,readFileSync(output)),base)
    console.log('PASS',profile,base.ids.length,'cells,',new Set(base.ids).size,'states, JS -> Rust -> JS')
  }finally{await client.close()}
}
