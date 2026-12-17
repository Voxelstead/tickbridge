
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { plan,affected } from '../src/verification.mjs'
import { paperEvents } from '../src/observer.mjs'

test('changed artifacts cover both managed profiles and route changes stay isolated',()=>{
  const keys=paths=>plan(paths).flat().map(x=>x.id)
  const studio=keys(['plugins/Studio/Studio.java'])
  for(const id of ['261','263']){
    for(const kind of ['build','studio','palette'])assert(studio.includes(kind+'-'+id))
    for(const kind of ['cli','mcp'])assert(keys(['plugins/LabShop/plugin.yml']).includes('shop-'+kind+'-'+id))
  }
  assert.deepEqual(affected(['src/routing.mjs']),['unit','routing','via'])
  assert.deepEqual(keys(['docs/testing.md']),['unit'])
  assert.deepEqual(keys(['test/live.mjs']),['unit','build-261','build-263','live-261','live-263'])
  assert.deepEqual(keys(['tools/context-proof.mjs']),['unit','context'])
  for(const path of ['server.mjs','fixtures.json','new-file.mjs','src/config.mjs','package-lock.json'])
    assert.deepEqual(keys([path]),keys())
  assert(keys().includes('packs')&&keys().includes('load')&&keys().includes('both'))
})

test('Paper ring overflow yields a current snapshot without validating a lost event',()=>{
  const mark={session:'a',generation:'b',after:1}
  const snap={paperMarker:{...mark,after:5},droppedThrough:2,inventory:{stone:3},events:[{seq:4}]}
  assert.throws(()=>paperEvents(snap,mark),error=>{
    assert.equal(error.code,'TRACE_GAP')
    assert.equal(error.detail.historyComplete,false)
    const fresh=error.detail.resynchronized
    assert.deepEqual(fresh.events,[])
    assert.equal(fresh.inventory.stone,3)
    assert.deepEqual(paperEvents(snap,fresh.paperMarker),[])
    return true
  })
})

test('preloaded renderer workers cannot compete for the MCP measurement file',()=>{
  const prefix=join(mkdtempSync(join(tmpdir(),'tickbridge-meter-')),'trial')
  const setup=`
    const {Worker}=require('node:worker_threads')
    const {writeFileSync,unlinkSync,existsSync}=require('node:fs')
    const worker=new Worker('setInterval(()=>{},400)',{eval:true})
    const prefix=process.env.TICKBRIDGE_MONITOR
    worker.once('online',()=>{
      writeFileSync(prefix+'.run','1')
      const timer=setInterval(()=>{
        if(!existsSync(prefix+'.ready'))return
        clearInterval(timer)
        setTimeout(()=>unlinkSync(prefix+'.run'),350)
      },25)
    })
    const check=setInterval(()=>{
      if(!existsSync(prefix+'.json'))return
      JSON.parse(require('node:fs').readFileSync(prefix+'.json'))
      clearInterval(check)
      setTimeout(()=>worker.terminate(),100)
    },10)
  `
  execFileSync(process.execPath,['--import',new URL('../fixtures/load-monitor.mjs',import.meta.url).href,'-e',setup],
    {windowsHide:true,timeout:10000,env:{...process.env,TICKBRIDGE_MONITOR:prefix}})
  const report=JSON.parse(readFileSync(prefix+'.json'))
  assert.equal(report.threadId,0)
  assert(report.dispatch.n>5)
})
