// An independent Vanilla console changes a marker while one of two clients
// cannot see it. Each round forces unload, reload and a fresh comparison.
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync } from 'node:fs'
import { join,relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { root } from '../src/config.mjs'
import { Fixture,digest } from '../src/fixtures.mjs'
import { fingerprint } from '../src/verification.mjs'
import { connectNative,executable } from './client.mjs'
import { sampler } from './process-sample.mjs'

const version='26.4.1',players=['LabAlice','LabBob'],[anchor,traveller]=players
const fixture=new Fixture('vanilla',version),report=join(fixture.dir,'stream.json')
// Two disjoint four-column surveys per round. Even the short test must
// receive more than the entire 169-column working set.
const at=[2,300,2],rounds=process.argv.includes('--quick')?22:160
const sample=sampler(),rows=[]
console.log(relative(root,report))
let api,retries=0
try{
  await fixture.prepare()
  const file=join(fixture.dir,'server.properties')
  writeFileSync(file,readFileSync(file,'utf8').replace('minecraft:flat','minecraft:normal')
    .replace(/^generator-settings=.*$/m,'generator-settings={}'))
  await fixture.start()
  const config=join(fixture.dir,'native.json')
  writeFileSync(config,JSON.stringify({version,players,host:'127.0.0.1',port:fixture.port,auth:'offline',marker:fixture.marker}))
  api=await connectNative('--attach',config)
  const {call}=api
  const wait=(player,expect)=>call('wait',{player,expect,timeoutMs:10000})
  const point=async(player,pos)=>(await call('survey',{player,points:[pos]})).states[0]
  async function visit(player,x){
    fixture.send('tp '+player+' '+(x+.5)+' 300 0.5')
    await wait(player,{op:'position',at:[x,300,0],radius:.1})
    for(let i=0;;i++){
      const region=await call('survey',{player,origin:[x-16,40,-16],size:[32,64,32],waitMs:10000})
      if(!region.unknown){
        assert.equal(region.known,65536)
        return
      }
      assert(region.timedOut&&i<5,'incomplete terrain after 60s')
      retries++
    }
  }
  async function record(x){
    const row={x,...await sample.read(api.transport.pid)}
    for(const player of players){
      const {chunks,network}=(await call('observe',{player,fields:['metrics']})).metrics
      assert(chunks.loaded>0&&chunks.loaded<=169)
      row[player]={...chunks,...network}
    }
    if(rows.length)assert(row[traveller].received>=rows.at(-1)[traveller].received+4)
    rows.push(row)
  }
  for(const player of players){
    await call('session',{player,op:'join'})
    fixture.send('gamemode spectator '+player)
    await visit(player,0)
    await wait(player,{op:'block',at,expected:'air'})
  }
  const first=(await call('survey',{player:traveller,origin:at,size:[1,1,1]})).ref
  await call('survey',{player:anchor,ref:first},'STALE_REGION')
  let ref=first,previous='air'
  await record(0)
  for(let i=0;i<rounds;i++){
    const x=i%2?-384:384,expected=i%2?'diamond_block':'gold_block'
    await visit(traveller,x)
    assert.equal(await point(anchor,[x,300,0]),null)
    for(let j=0;await point(traveller,at)!==null;j++){
      assert(j<100,'home was still visible after 5s')
      await sleep(50)
    }
    const absent=await call('compare',{player:traveller,ref})
    assert.deepEqual([absent.equal,absent.compared,absent.lost,absent.unknown,absent.changed],[null,0,1,1,0])
    fixture.send('setblock 2 300 2 minecraft:'+expected)
    await wait(anchor,{op:'block',at,expected})
    assert.equal(await point(traveller,at),null)
    await record(x)
    await visit(traveller,0)
    await wait(traveller,{op:'block',at,expected})
    const diff=await call('compare',{player:traveller,ref})
    assert.deepEqual([diff.equal,diff.compared,diff.lost,diff.unknown,diff.changed],[false,1,0,0,1])
    assert.deepEqual(diff.changes,[[at,previous,expected]])
    previous=expected
    ref=diff.against
    await record(0)
  }
  await call('survey',{player:traveller,ref:first},'STALE_REGION')
  assert(rows.at(-1)[traveller].received>169)
  for(const player of players)await call('session',{player,op:'leave'})
}finally{
  sample.close()
  try{await api?.client.close()}finally{await fixture.stop()}
}
const result={version,binary:digest(executable),jar:fixture.pin.sha256,source:fingerprint(),rounds,retries,rows,finished:new Date().toISOString()}
writeFileSync(report,JSON.stringify(result,null,2)+'\n')
console.log('PASS',rounds,'rounds',rows.at(-1))
