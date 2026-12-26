import assert from 'node:assert/strict'
import {inflateSync} from 'node:zlib'

// Only for RGB8 non-interlaced PNG output from the two local executables.
// Verify every sample after the timed call. Compression and tiling can differ.
export function rgb(b,w,h){
  assert.equal(b.readUInt32BE(16),w)
  assert.equal(b.readUInt32BE(20),h)
  assert.equal(b.subarray(24,29).toString('hex'),'0802000000')
  const chunks=[]
  for(let i=8;i<b.length;i+=b.readUInt32BE(i)+12){
    if(b.toString('ascii',i+4,i+8)==='IDAT')chunks.push(b.subarray(i+8,i+8+b.readUInt32BE(i)))
  }
  const pitch=w*3,raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:(pitch+1)*h})
  assert.equal(raw.length,(pitch+1)*h)
  const pixels=Buffer.alloc(pitch*h)
  for(let y=0;y<h;y++){
    const row=y*(pitch+1),filter=raw[row]
    assert(filter<=4)
    for(let x=0;x<pitch;x++){
      const i=y*pitch+x,L=x>2?pixels[i-3]:0,U=y?pixels[i-pitch]:0,P=x>2&&y?pixels[i-pitch-3]:0
      const a=Math.abs(U-P),b=Math.abs(L-P),c=Math.abs(L+U-P-P)
      const base=filter===0?0:filter===1?L:filter===2?U:filter===3?(L+U)>>1:a<=b&&a<=c?L:b<=c?U:P
      pixels[i]=raw[row+1+x]+base
    }
  }
  return pixels
}
