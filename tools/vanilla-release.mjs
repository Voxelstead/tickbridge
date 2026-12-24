// Compare current stable metadata with the explicit, reviewed fixture pins.
// --cache downloads verified server bytes only. No execution or config edits.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { cache,artifact } from '../src/fixtures.mjs'
import { protocols } from '../src/config.mjs'

const {values,positionals}=parseArgs({options:{cache:{type:'boolean'}},allowPositionals:true})
const manifestUrl='https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const hash=(bytes,algorithm='sha1')=>createHash(algorithm).update(bytes).digest('hex')
async function load(url,max){
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(180000)})
  assert(res.ok&&Number(res.headers.get('content-length'))<=max,'unexpected release response')
  const parts=[]
  let bytes=0
  for await(const part of res.body){
    bytes+=part.byteLength
    assert(bytes<=max,'release response too large')
    parts.push(part)
  }
  return Buffer.concat(parts)
}

const manifest=JSON.parse(await load(manifestUrl,8<<20))
for(const id of positionals.length?positionals:[manifest.latest.release]){
  assert(/^\d+(?:\.\d+){1,2}$/.test(id))
  const row=manifest.versions.find(v=>v.id===id&&v.type==='release')
  assert(row&&row.url==='https://piston-meta.mojang.com/v1/packages/'+row.sha1+'/'+id+'.json','missing release '+id)
  const metadata=await load(row.url,4<<20)
  assert.equal(hash(metadata),row.sha1)
  const info=JSON.parse(metadata)
  assert.equal(info.id,id)
  const {url,sha1,size}=info.downloads.server
  assert(/^[a-f0-9]{40}$/.test(sha1)&&url==='https://piston-data.mojang.com/v1/objects/'+sha1+'/server.jar')
  assert(Number.isSafeInteger(size)&&size>0&&size<=256<<20)
  const file=join(cache,'vanilla-'+id+'.jar')
  const existing=existsSync(file)
  const jar=existing?readFileSync(file):await load(url,size)
  assert.equal(jar.length,size)
  assert.equal(hash(jar),sha1)
  const sha256=hash(jar,'sha256')
  if(Object.hasOwn(protocols,id))assert.equal(artifact('vanilla',id).sha256,sha256)
  if(values.cache&&!existing){
    mkdirSync(cache,{recursive:true})
    writeFileSync(file,jar,{flag:'wx'})
  }
  console.log(JSON.stringify({version:id,release:row.releaseTime,latest:id===manifest.latest.release,
    supportedProtocol:protocols[id],pin:{url,sha256,java:info.javaVersion.majorVersion}}))
}
