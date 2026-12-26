import {readFileSync} from 'node:fs'
import {inflateSync} from 'node:zlib'
import assert from 'node:assert/strict'
// Small decoder restricted to the known, local RGB8 / non-interlaced PNGs.
export function pixels(file,W=512,H=288){
  const buf=Buffer.isBuffer(file)?file:readFileSync(file)
  assert.equal(buf.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  assert.equal(buf.readUInt32BE(16),W);assert.equal(buf.readUInt32BE(20),H)
  assert.equal(buf.subarray(24,29).toString('hex'),'0802000000')
  const chunks=[]
  for(let i=8;i<buf.length;){
    const len=buf.readUInt32BE(i)
    if(buf.toString('ascii',i+4,i+8)==='IDAT')chunks.push(buf.subarray(i+8,i+8+len))
    i+=len+12
  }
  const bytes=inflateSync(Buffer.concat(chunks),{maxOutputLength:(W*3+1)*H})
  assert.equal(bytes.length,(W*3+1)*H)
  const dst=Buffer.alloc(W*H*3)
  for(let y=0;y<H;y++){
    const start=(W*3+1)*y,f=bytes[start]
    assert(f<=4)
    for(let i=0;i<3*W;i++){
      const n=y*3*W+i,a=i<3?0:dst[n-3],b=y?dst[n-3*W]:0,c=i<3||!y?0:dst[n-3*W-3]
      const da=Math.abs(b-c),db=Math.abs(a-c),dc=Math.abs(a+b-2*c)
      const filter=f===0?0:f===1?a:f===2?b:f===3?(a+b)>>1:da<=db&&da<=dc?a:db<=dc?b:c
      dst[n]=(bytes[start+1+i]+filter)&255
    }
  }
  return dst
}
