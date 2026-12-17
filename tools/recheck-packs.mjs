
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync,writeFileSync,copyFileSync,existsSync,unlinkSync,openSync,closeSync } from 'node:fs'
import { join,relative,resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { root } from '../src/config.mjs'
import { cache,digest,scratch } from '../src/fixtures.mjs'
import { fingerprint } from '../src/verification.mjs'

// Explicit operator replay of both graphical tests on unchanged inputs. Keep
// the failed report immutable and write a separate, hash-linked observation.
const parent=resolve(process.argv[2])
const lock=join(cache,'verification.lock')
const dir=scratch('pack-replay')
const proof=join(dir,'packs.json')
const file=join(dir,'replay.json')
const log=join(dir,'packs.log')
const source=fingerprint()
const report={source,replay:'node test/packs.mjs',started:new Date().toISOString(),status:'untested'}
const save=()=>writeFileSync(file,JSON.stringify(report,null,2))
console.log(relative(root,file))
save()
const deadline=Date.now()+1200000
let owner=false
try{
  while(!owner&&Date.now()<deadline){
    const previous=JSON.parse(readFileSync(parent,'utf8'))
    assert.equal(previous.source,source)
    assert.equal(previous.steps.find(row=>row.id==='packs').status,'fail')
    if(!previous.finished||existsSync(lock)){await sleep(300);continue}
    try{writeFileSync(lock,String(process.pid),{flag:'wx'});owner=true}
    catch(error){if(error.code!=='EEXIST')throw error}
  }
  assert(owner,'LAB_BUSY')
  report.parent=digest(parent)
  assert.equal(fingerprint(),source)
  const start=Date.now()
  const fd=openSync(log,'wx')
  const result=spawnSync(process.execPath,['test/packs.mjs'],{cwd:root,stdio:['ignore',fd,fd],windowsHide:true,timeout:720000})
  closeSync(fd)
  report.ms=Date.now()-start
  assert.equal(result.status,0,'Pack verification failed. Inspect '+relative(root,log))
  assert.equal(fingerprint(),source)
  assert.equal(digest(parent),report.parent)
  const raw=join(root,'runtime/pack-results.json')
  const rows=JSON.parse(readFileSync(raw,'utf8'))
  assert.deepEqual(rows.map(row=>row.id),['261','263'])
  for(const row of rows){
    assert.equal(row.status,'pass')
    assert(row.views.expected.at>=start&&row.views.swapped.at>=start)
    assert.equal(row.expected.sha256,row.views.expected.active)
    assert.equal(row.negativeControl,'rejected')
    assert.equal(row.boots,1)
  }
  copyFileSync(raw,proof,1)
  report.sha256=digest(proof)
  report.proof=relative(root,proof)
  report.status='pass'
  console.log('PASS both active resource packs and both reversed-item controls')
}catch(error){
  report.status='fail'
  throw error
}finally{
  report.finished=new Date().toISOString()
  save()
  if(owner)unlinkSync(lock)
}
