// A controlled, one-way delay for departure.mjs. A client-side reset does
// not invalidate bytes we already received. A server-side failure always does.
import assert from 'node:assert/strict'
import {connect,createServer} from 'node:net'
import {once} from 'node:events'

export function relay(from,destination,sockets){
  const through=connect({...destination,allowHalfOpen:true})
  for(const s of [from,through]){
    sockets.add(s)
    s.setNoDelay(true)
    s.on('close',()=>sockets.delete(s))
  }
  let buffer=null,closed=false,reset,failure
  function leave(){
    if(closed)return
    closed=true
    through.unpipe(from)
    if(!from.destroyed)from.end()
    through.resume()
    if(!buffer)through.end()
  }
  through.on('error',e=>{failure=e;from.destroy()})
  from.on('error',e=>{
    if(buffer&&['ECONNRESET','EPIPE','ECONNABORTED'].includes(e.code)){
      reset=e.code
      leave()
    }else{
      failure=e
      through.destroy()
    }
  })
  through.pipe(from)
  from.on('data',d=>{
    if(buffer)buffer.push(d)
    else through.write(d)
  })
  from.on('end',leave)
  return {
    pause(){assert.equal(buffer,null);buffer=[]},
    async flush(){
      const bytes=Buffer.concat(buffer)
      buffer=null
      if(failure)throw failure
      assert(bytes.length>0,'No queued movement')
      assert(through.writable,'Server connection closed before delivery')
      const early=closed
      await new Promise((resolve,reject)=>{
        const done=e=>e?reject(e):resolve()
        if(early)through.end(bytes,done)
        else through.write(bytes,done)
      })
      return {early,bytes:bytes.length,reset}
    }
  }
}

if(import.meta.main){
  const {test}=await import('node:test')
  for(const mode of ['connected','fin','reset']){
    test('deliver queued bytes once after '+mode,{timeout:5000},async t=>{
      const host='127.0.0.1',sockets=new Set()
      const server=createServer(),gate=createServer({allowHalfOpen:true})
      t.after(()=>{
        for(const s of sockets)s.destroy()
        gate.close()
        server.close()
      })
      for(const s of [server,gate]){
        s.listen(0,host)
        await once(s,'listening')
      }
      const client=connect({host,port:gate.address().port})
      sockets.add(client)
      const [input]=await once(gate,'connection')
      const link=relay(input,{host,port:server.address().port},sockets)
      const [output]=await once(server,'connection')
      sockets.add(output)
      const received=[]
      output.on('data',d=>received.push(d))
      const ended=once(output,'end')
      link.pause()
      const closed=new Promise(resolve=>input.once('close',resolve))
      for(const piece of ['held ','movement']){
        const next=once(input,'data')
        client.write(piece)
        await next
      }
      if(mode==='fin')client.end()
      if(mode==='reset')client.resetAndDestroy()
      if(mode!=='connected')await closed
      assert.equal(received.length,0)
      const r=await link.flush()
      assert.equal(r.early,mode!=='connected')
      if(mode==='connected')client.end()
      await ended
      assert.equal(Buffer.concat(received).toString(),'held movement')
    })
  }
}
