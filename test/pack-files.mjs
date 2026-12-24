// Verify the actual Blockbench MCP result and the contents of each ZIP.
// This test makes no statement about a Minecraft client's framebuffer.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { copyFileSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync,writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { buildPack,formats,inspectModel,pngCodec } from '../src/blockbench.mjs'
import { root } from '../src/config.mjs'
import { sha } from '../src/core.mjs'
import { connect } from './client.mjs'

const {unzipSync}=createRequire(join(root,'drivers/blockbench/package.json'))('fflate')
const path=join(root,'examples/lantern.bbmodel')
const source=await inspectModel(path)
assert.equal(source.sourceHash,sha(readFileSync(path)))
const colors=source.model.textures.map(t=>Buffer.from(t.source.split(',')[1],'base64'))
assert.notEqual(sha(colors[0]),sha(colors[1]))
function check(pack,swapped){
  const archive=readFileSync(join(root,pack.path))
  assert.equal(sha(archive),pack.sha256)
  const files=unzipSync(archive)
  assert.equal(Object.keys(files).length,7)
  const read=key=>JSON.parse(Buffer.from(files[key]))
  const meta=read('pack.mcmeta').pack
  assert.deepEqual(meta.min_format,formats[pack.version])
  assert.deepEqual(meta.max_format,meta.min_format)
  for(const [which,id] of ['stick','feather'].entries()){
    const n=swapped?1-which:which
    const model=read('assets/minecraft/items/'+id+'.json').model
    assert.equal(model.type,'minecraft:model')
    assert.equal(model.model,'tickbridge:item/signal_'+n,'ITEM_VARIANT_MISMATCH')
    const geometry=read('assets/tickbridge/models/item/signal_'+n+'.json')
    assert.equal(geometry.textures.lamp,model.model)
    assert.equal(geometry.elements.length,source.model.elements.length)
    for(const [index,cube] of geometry.elements.entries()){
      const raw=source.model.elements[index]
      assert.deepEqual(cube.from,raw.from)
      assert.deepEqual(cube.to,raw.to)
      for(const side of ['east','west','up','down','north','south']){
        assert.deepEqual(cube.faces[side],{texture:'#lamp',uv:raw.faces[side].uv})
      }
    }
    const png=Buffer.from(files['assets/tickbridge/textures/item/signal_'+n+'.png'])
    assert.deepEqual(png,colors[n])
    const bitmap=pngCodec().sync.read(png)
    assert.equal(bitmap.width*bitmap.height,256)
  }
}
const dir=mkdtempSync(join(root,'runtime','pack-test-')),copy=join(dir,'fixture.bbmodel')
copyFileSync(path,copy)
const {client,call}=await connect('--profile','263','--blockbench',copy)
const evidence={kind:'files',clientPixels:false,source:source.sourceHash,server:source.server,gates:source.validation.summary,versions:[]}
try {
  for(const version of Object.keys(formats)){
    const pack=await call('pack',{version,requestId:'fixture-'+version.replaceAll('.','-')})
    assert.equal(pack.sha256,buildPack(source,version).sha256)
    const control=buildPack(source,version,true)
    check(pack,false)
    check(control,true)
    assert.throws(()=>check(control,false),/ITEM_VARIANT_MISMATCH/)
    evidence.versions.push({version,format:pack.format,sha256:pack.sha256,negativeControl:'rejected'})
    console.log('PASS',version,pack.format,'Blockbench, ZIP, geometry, textures, swapped control')
  }
  const version='26.3',modified=structuredClone(source.model)
  modified.elements[0].from[0]--
  writeFileSync(copy,JSON.stringify(modified))
  const edit=await call('pack',{version,requestId:'fixture-edited'})
  assert.equal(edit.sourceHash,sha(readFileSync(copy)))
  assert.notEqual(edit.sha256,buildPack(source,version).sha256)
  modified.elements[0].faces.north.rotation=90
  writeFileSync(copy,JSON.stringify(modified))
  await call('pack',{version,requestId:'fixture-invalid'},'UNSUPPORTED_UV')
  evidence.edits={changedHash:true,invalidEdit:'rejected'}
  console.log('PASS edited geometry and rejected unsupported UV')
}finally{
  await client.close()
  unlinkSync(copy)
  rmdirSync(dir)
}
writeFileSync(join(root,'runtime','pack-files.json'),JSON.stringify(evidence,null,2)+'\n')
