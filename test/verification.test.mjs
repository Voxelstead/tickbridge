
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync,readFileSync,writeFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { plan,nativePlan,affected } from '../src/verification.mjs'
import { modern,parseArgs,profiles } from '../src/config.mjs'
import { paperEvents } from '../src/observer.mjs'
import { labOptions } from '../tools/native-prepare.mjs'
import { artifact } from '../src/fixtures.mjs'

test('Pumpkin requires a pinned executable for this OS and architecture',()=>{
  const target=process.platform+'-'+process.arch
  const files={'win32-x64':'pumpkin.exe','linux-x64':'pumpkin-linux-x64','linux-arm64':'pumpkin-linux-arm64'}
  if(!Object.hasOwn(files,target)){
    assert.throws(()=>artifact('pumpkin','26.4'),{code:'ARTIFACT_REQUIRED'})
    return
  }
  const pin=artifact('pumpkin','26.4')
  assert.equal(pin.cacheName,files[target])
  assert.equal(pin.artifactTarget,target)
  assert.match(pin.sha256,/^[a-f0-9]{64}$/)
  assert.equal(new URL(pin.url).hostname,'github.com')
})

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

test('native verification opts into game access and covers each supported release once',()=>{
  assert.deepEqual(nativePlan().flat().map(x=>x.id),['stdio','schematic','render','design'])
  const plan=nativePlan(true)
  const keys=plan.flat().map(x=>x.id)
  assert.equal(new Set(keys).size,keys.length)
  for(const prefix of ['game-','terrain-']){
    assert.deepEqual(keys.filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length)),Object.keys(modern))
  }
  assert(plan.every(batch=>batch.length<=2))
  for(const name of ['arrivals-263','capacity-263','silkport-263']){
    assert(keys.indexOf(name)>keys.indexOf('revisions-263'))
    assert.equal(plan.find(jobs=>jobs.some(task=>task.id===name)).length,1)
  }
  for(const id of Object.keys(profiles)){
    assert(keys.indexOf('build-'+id)>0)
    assert(keys.indexOf('lab-'+id)>keys.indexOf('build-'+id))
    assert(keys.includes('lab-'+id+'-project'))
    for(const kind of ['lodge','revisions','motion'])assert(keys.indexOf(kind+'-'+id)>keys.indexOf('lab-'+id+'-project'))
  }
})

test('staging confines designs and create-only exports to operator choices',()=>{
  const dir=mkdtempSync(join(tmpdir(),'tickbridge export '))
  const out=join(dir,'copy.schem')
  const args=['--profile','263','--design','examples/lodge.json','--export','capture='+out]
  const opts=labOptions(args)
  assert.equal(opts.design,resolve('examples/lodge.json'))
  assert.deepEqual({...opts.write},{capture:out})
  assert.equal(opts.config.id,'263')
  assert.equal(labOptions([]).write,undefined)
  assert.throws(()=>parseArgs(args),{code:'BAD_ARGUMENT'})
  assert.throws(()=>labOptions([...args,'--design','another.schem']),/EXPECTED_ONE_DESIGN/)
  assert.throws(()=>labOptions([...args,'--export','capture=two.schem']),{code:'EXPECTED_UNIQUE_ALIAS'})
  assert.throws(()=>labOptions([...args,'--export','design='+join(dir,'second.schem')]),/RESERVED_ALIAS/)
  assert.throws(()=>labOptions([...args,'--export','other='+out]),/OUTPUT_UNAVAILABLE/)
  assert.throws(()=>labOptions(['--export','../file='+out]),{code:'EXPECTED_UNIQUE_ALIAS'})
  assert.throws(()=>labOptions(['--export','log='+out+'.txt']),{code:'EXPECTED_UNIQUE_ALIAS'})
  assert.throws(()=>labOptions(['--design','--studio']),/EXPECTED_ONE_DESIGN/)
  assert.throws(()=>labOptions(Array.from({length:33},(_,i)=>['--export','x'+i+'='+join(dir,i+'.schem')]).flat()),/FILE_LIMIT/)
  writeFileSync(out,'preserve')
  assert.throws(()=>labOptions(args),/OUTPUT_UNAVAILABLE/)
  assert.equal(readFileSync(out,'utf8'),'preserve')
  const allow=labOptions(['--scene','whole='+out,'--combat'])
  assert.equal(readFileSync(allow.read.whole,'utf8'),'preserve')
  assert(allow.config.allow.includes('combat'))
  assert(!labOptions([]).config.allow.includes('combat'))
  assert.throws(()=>labOptions(['--combat','--combat']),{code:'DUPLICATE_COMBAT'})
  assert.throws(()=>labOptions(['--scene','first='+out,'--export','first='+out]),{code:'EXPECTED_UNIQUE_ALIAS'})
  assert.throws(()=>labOptions(['--design','lodge.json','--scene','design='+out]),{code:'RESERVED_ALIAS'})
  assert.throws(()=>labOptions(['--scene','../outside='+out]),{code:'EXPECTED_UNIQUE_ALIAS'})
})

test('the 26.4.1 beta lab is native-only and opt-in',()=>{
  assert.equal(parseArgs([]).id,'263')
  assert.throws(()=>parseArgs(['--profile','264']),/BAD_PROFILE/)
  const cfg=parseArgs(['--profile','264','--studio'],{native:true})
  assert.equal(cfg.server,'26.4.1')
  assert.equal(cfg.channel,'BETA')
  assert(cfg.managed&&cfg.studio)
  assert(!plan().flat().some(t=>t.id.includes('-264')))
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
