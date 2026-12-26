// Coalesce a one-block walk on the way to a fresh loopback Vanilla fixture.
// Pass all bytes in order, then FIN if the client has already disconnected.
// A new connection asks the server where the walk actually ended.
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {relay} from './relay.mjs'
import {once} from 'node:events'
import {writeFileSync} from 'node:fs'
import {join,relative} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {Fixture,digest} from '../../src/fixtures.mjs'
import {root} from '../../src/config.mjs'
import {fingerprint} from '../../src/verification.mjs'
import {connectCommand,executable} from '../../test/client.mjs'

const version=process.argv[2]??'1.21.9', quick=process.argv.includes('--quick')
const control=process.env.TICKBRIDGE_LEAVE_CONTROL
const fixture=new Fixture('vanilla',version)
const player='LabAlice',host='127.0.0.1'
const output=join(fixture.dir,'departures.json'),config=join(fixture.dir,'attach.json')
const sockets=new Set(),rows=[]
let active
const gate=createServer({allowHalfOpen:true},from=>{
  active=relay(from,{host,port:fixture.port},sockets)
})
async function run(binary,index,delay,idle){
  const {client,call}=await connectCommand(binary,['--attach',config])
  const get=(tool,args)=>call(tool,{player,...args})
  const session=op=>get('session',{op})
  let hold
  try{
    await session('join')
    fixture.send('tp LabAlice 0.5 -60 0.5 0 0')
    await get('wait',{expect:{op:'position',at:[0,-60,0],radius:.1}})
    assert.equal((await get('survey',{origin:[-1,-61,-1],size:[4,5,4],waitMs:5000})).unknown,0)
    await get('wait',{expect:{op:'ticks',count:6}})
    const at=[1,-60,0]
    const path=await get('path',{at,radius:0})
    assert.equal(path.path.length,1)
    hold=active
    hold.pause()
    const result=await get('act',{action:{op:'goto',at,radius:0},expect:{op:'position',at,radius:.1}})
    assert.equal(result.effect.status,'unconfirmed')
    if(idle)await get('wait',{expect:{op:'ticks',count:idle}})
    const start=performance.now()
    const leaving=session('leave').then(v=>({ms:performance.now()-start,source:v.drain}))
    await sleep(delay)
    const queued=hold
    hold=null
    const buffered=await queued.flush()
    const receipt=await leaving
    await sleep(350)
    const {position}=await session('join')
    const error=Math.hypot(...position.map((x,i)=>x-[1.5,-60,.5][i]))
    const row={index,idle,delay,...buffered,...receipt,error}
    console.log(JSON.stringify(row))
    rows.push(row)
    await session('leave')
  }finally{
    if(hold)await hold.flush().catch(()=>{})
    await client.close()
    await sleep(350)
  }
}
console.log(relative(root,output))
try{
  await fixture.prepare()
  await fixture.start()
  gate.listen(0,host)
  await once(gate,'listening')
  writeFileSync(config,JSON.stringify({version,host,port:gate.address().port,auth:'offline',marker:fixture.marker,players:[player],allow:['move']}))
  const bins=control?[control,executable]:[executable]
  for(let i=0;i<(quick?1:6);i++){
    const order=control?(i%2===0?[0,1]:[1,0]):[0]
    for(const idle of (i%2===0?[0,9]:[9,0])){
      for(const j of order)await run(bins[j],j,200+i%3*60,idle)
    }
  }
  // The peer can also stay silent. Leave must finish with an explicit
  // no-reply result. Do not require a successful save in that case.
  const last=bins.length-1
  await run(bins[last],last,1200,0)
  writeFileSync(output,JSON.stringify({version,jar:fixture.pin.sha256,binaries:bins.map(digest),
    source:fingerprint(),quick,rows},null,2)+'\n')
  const checks=rows.filter(r=>r.index===last&&r.delay<1000)
  assert(checks.every(r=>!r.early&&r.error<1e-6&&r.source==='stats'))
  assert.equal(rows.at(-1).source,'noReply')
  assert(rows.at(-1).early)
  console.log('PASS',checks.length,'saved walks and bounded wait for a silent server')
}finally{
  for(const s of sockets)s.destroy()
  gate.close()
  await fixture.stop()
}
