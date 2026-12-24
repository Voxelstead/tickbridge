// Compare the cost of obtaining a usable, isolated Java Edition server.
// Each candidate must deliver a full region and a new block update over MCP.
import assert from 'node:assert/strict'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join,relative} from 'node:path'
import {root} from '../src/config.mjs'
import {digest,Fixture,scratch} from '../src/fixtures.mjs'
import {Platform} from '../src/platforms.mjs'
import {fingerprint} from '../src/verification.mjs'
import {connectNative,executable} from './client.mjs'
import {sampler} from './process-sample.mjs'

const player='LabAlice',version='26.4',quick=process.argv.includes('--quick')
const folder=scratch('startup'),output=join(folder,'report.json')
const report={version,platform:process.platform,arch:process.arch,source:fingerprint(),
  binary:digest(executable),quick,arms:[]}
const sample=sampler()
const save=()=>writeFileSync(output,JSON.stringify(report,null,2)+'\n')
const ms=start=>Math.round((performance.now()-start)*10)/10
console.log(relative(root,output))

async function run(kind){
  const pumpkin=kind==='pumpkin'
  const host=pumpkin?new Platform(kind,version):new Fixture(kind,version)
  if(pumpkin)await host.prepare(undefined,{offline:true})
  else{
    await host.prepare()
    const file=join(host.dir,'server.properties')
    writeFileSync(file,readFileSync(file,'utf8').replace('minecraft:flat','minecraft:normal')
      .replace(/^generator-settings=.*$/m,'generator-settings={}')
      .replace(/^level-seed=.*$/m,'level-seed=1798555181180956319'))
  }
  const config=join(host.dir,'target.local.json')
  writeFileSync(config,JSON.stringify({host:'127.0.0.1',port:host.port,version,auth:'offline',marker:host.marker,players:[player]}))
  const arm={kind,build:host.pin.build,sha256:host.pin.sha256,java:host.jdk?.version}
  report.arms.push(arm)
  for(const mode of ['fresh','restart']){
    let api
    const row=arm[mode]={}
    const start=performance.now()
    try{
      // Fixture.start already rechecks Vanilla immediately before spawn.
      if(pumpkin)assert.equal(digest(host.executable),host.pin.sha256)
      await host.start()
      row.logMs=ms(start)
      if(!pumpkin)assert(['libraries','versions'].every(name=>!existsSync(join(host.dir,name))))
      api=await connectNative('--attach',config)
      const {call}=api
      assert.equal((await call('status')).mode,'attach')
      const first=await call('session',{op:'join',player})
      assert(first.connected&&first.protocol===778)
      row.joinMs=ms(start)
      // Center the same 13 x 4 x 13 box within the actual spawn column.
      const [x,,z]=first.position.map(v=>Math.floor(v/16)*16+8)
      const area=await call('survey',{player,origin:[x-6,218,z-6],size:[13,4,13],waitMs:10000})
      assert.equal(area.unknown,0)
      assert.equal(area.known,676)
      row.regionMs=ms(start)
      const at=row.at=[x,218,z]
      const block=async()=>(await call('survey',{player,points:[at]})).states[0]
      row.before=await block()
      assert(row.before)
      if(mode==='restart'){
        assert.deepEqual(at,arm.fresh.at,'Player rejoined a different column')
        assert.equal(row.before,arm.fresh.after,'Previous edit did not survive shutdown')
      }
      const expected=row.before==='stone'?'dirt':'stone'
      host.send('fill '+[...at,...at,'minecraft:'+expected].join(' '))
      await call('wait',{player,expect:{op:'block',at,expected},timeoutMs:8000})
      row.after=await block()
      assert.equal(row.after,expected)
      row.changedMs=ms(start)
      row.server=await sample.read(host.proc.pid)
      row.client=await sample.read(api.transport.pid)
      await call('session',{op:'leave',player})
    }finally{
      try{await api?.client.close()}finally{
        const stop=performance.now()
        await host.stop()
        row.stopMs=ms(stop)
        row.flushWarnings=host.lines.filter(l=>l.includes('Failed to flush packets')).length
        save()
      }
    }
    row.totalMs=ms(start)
    row.status='pass'
    console.log(kind,mode,row.logMs,row.regionMs,row.changedMs,row.totalMs)
  }
  save()
}
try{
  await sample.read(process.pid)
  const pair=['vanilla','pumpkin']
  for(const kind of quick?pair:[...pair,...pair.toReversed()])await run(kind)
  report.finished=new Date().toISOString()
  report.status='pass'
  save()
}finally{sample.close()}
