// Wall-clock controls for the two join deadlines. Three synthetic loopback
// peers use the uncompressed 26.4.1 wire. None ever sends a world or position.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync,mkdtempSync,writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join,relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { root } from '../src/config.mjs'
import { digest } from '../src/fixtures.mjs'
import { fingerprint } from '../src/verification.mjs'
import { connectNative,executable } from './client.mjs'

const host='127.0.0.1',player='LabAlice',version='26.4.1'
const description=JSON.stringify({version:{protocol:779},description:'DeadlineTest'})
const status=Buffer.from([2+description.length,0,description.length,...Buffer.from(description)])
const login=Buffer.from([36+player.length,2,...Buffer.alloc(16,1),player.length,...Buffer.from(player),0,...Buffer.alloc(16),0])
const parent=join(root,'runtime','matrix')
mkdirSync(parent,{recursive:true})
const dir=mkdtempSync(join(parent,'join-'))
const report=join(dir,'report.json')
console.log(relative(root,report))

async function run(mode){
  const sockets=new Set()
  let api,attempts=0,pongs=0
  const server=createServer(socket=>{
    sockets.add(socket)
    socket.on('error',()=>socket.destroy())
    let data=Buffer.alloc(0),frame=0,timer
    socket.on('data',bytes=>{
      data=Buffer.concat([data,bytes])
      // All frames used here have a single-byte length.
      while(data.length>data[0]){
        const body=data.subarray(1,1+data[0])
        data=data.subarray(body.length+1)
        frame++
        if(frame===2){
          if(body.length===1){socket.write(status);continue}
          attempts++
          if(mode!=='noProfile')socket.write(login)
        }else if(frame===3&&body[0]===3){
          timer=setInterval(()=>socket.write(Buffer.from([5,5,0,0,0,1])),2000)
        }else if(frame>3&&body.length===5&&body[0]===5)pongs++
      }
    })
    socket.once('close',()=>{clearInterval(timer);sockets.delete(socket)})
  })
  server.listen(0,host)
  await once(server,'listening')
  try{
    const path=join(dir,mode+'.json')
    writeFileSync(path,JSON.stringify({host,port:server.address().port,auth:'offline',marker:'DeadlineTest',version,players:[player]}))
    api=await connectNative('--attach',path)
    const {call}=api
    const code=mode==='cancel'?'CANCELLED':'JOIN_TIMEOUT'
    const args={op:'join',player,requestId:'slow'}
    const start=performance.now()
    const joining=call('session',args,code).then(()=>Math.round(performance.now()-start))
    async function cancel(){
      if(mode!=='cancel')return
      await sleep(22000)
      assert.equal((await call('cancel',{player,target:'slow'})).cancellation,'requested')
    }
    const [elapsedMs]=await Promise.all([joining,cancel()])
    const targetMs={noProfile:20000,noSpawn:35000,cancel:22000}[mode]
    assert(elapsedMs>=targetMs-100&&elapsedMs<targetMs+3000,mode+' took '+elapsedMs+' ms')
    assert(mode==='noProfile'?pongs===0:pongs>=8)
    assert.equal((await call('session',args,code)).replayed,true)
    await call('session',{op:'leave',player})
    const [p]=(await call('status')).players
    assert(!p.busy&&!p.connected)
    assert.equal(attempts,1)
    return {mode,code,elapsedMs,pongs,attempts}
  }finally{
    server.close()
    for(const socket of sockets)socket.destroy()
    await api?.client.close()
  }
}
const rows=await Promise.all(['noProfile','noSpawn','cancel'].map(run))
writeFileSync(report,JSON.stringify({version,binary:digest(executable),source:fingerprint(),rows},null,2)+'\n')
console.log('PASS',JSON.stringify(rows))
