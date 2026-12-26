// Optional, offline measurement of the operator's own square sRGB samples.
// The server accepts only the resulting numbers. No model or archive lookup.
import {lstatSync,readFileSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {pngCodec} from '../src/blockbench.mjs'
import {requireThat} from '../src/core.mjs'

const linear=Array.from({length:256},(_,i)=>{
  const x=i/255
  return x<=.04045?x/12.92:((x+.055)/1.055)**2.4
})
const srgb=x=>Math.round(255*Math.min(1,x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))

// CIELAB with the sRGB D65 white point for variation, matching the
// existing swatch table. Palette ranking itself still uses Oklab.
function lab(r,g,b){
  const f=t=>t>(6/29)**3?Math.cbrt(t):t*841/108+4/29
  const x=f((.4124564*r+.3575761*g+.1804375*b)/.95047)
  const y=f(.2126729*r+.7151522*g+.072175*b)
  const z=f((.0193339*r+.119192*g+.9503041*b)/1.08883)
  return [116*y-16,500*(x-y),200*(y-z)]
}

export function sample(rgba){
  const sum=[0,0,0]
  let weight=0
  for(let i=0;i<rgba.length;i+=4){
    const w=rgba[i+3]
    for(let k=0;k<3;k++)sum[k]+=w*linear[rgba[i+k]]
    weight+=w
  }
  requireThat(weight>0,'TRANSPARENT_SAMPLE')
  const mean=sum.map(v=>v/weight)
  const [L,a,b]=lab(...mean)
  let distance=0
  for(let i=0;i<rgba.length;i+=4){
    const [l,u,v]=lab(linear[rgba[i]],linear[rgba[i+1]],linear[rgba[i+2]])
    distance+=Math.hypot(L-l,a-u,b-v)*rgba[i+3]
  }
  const noise=+(distance/weight).toFixed(2)
  requireThat(noise<=100,'NOISE_OUT_OF_RANGE')
  return {rgb:mean.map(srgb),noise}
}

const check=(file,max)=>{
  const s=lstatSync(file)
  requireThat(s.isFile()&&s.size>0&&s.size<=max,'SAMPLE_FILE_LIMIT')
  return readFileSync(file)
}

export function measure(path){
  const doc=JSON.parse(check(path,512*1024).toString('utf8').replace(/^\uFEFF/,''))
  const {version,blocks}=doc
  requireThat(typeof version==='string'&&/^[0-9.]{3,16}$/.test(version)&&Array.isArray(blocks)&&
    blocks.length>0&&blocks.length<=2048&&Object.keys(doc).length===2,'INVALID_SAMPLE_SPEC')
  const seen=new Set(),cache=new Map()
  let budget=16*1024*1024
  function read(name){
    requireThat(typeof name==='string'&&/^[a-z0-9_-]{1,128}\.png$/.test(name),'EXPECTED_PNG_BASENAME')
    if(cache.has(name))return cache.get(name)
    const bytes=check(join(dirname(path),name),2*1024*1024)
    requireThat(bytes.length>=33&&bytes.toString('hex',0,16)==='89504e470d0a1a0a0000000d49484452','INVALID_PNG')
    const n=bytes.readUInt32BE(16)
    requireThat(n>=1&&n<=512&&n===bytes.readUInt32BE(20)&&bytes[24]===8&&bytes[28]===0,'EXPECTED_SQUARE_SAMPLE')
    budget-=n*n
    requireThat(budget>=0,'SAMPLE_BUDGET')
    const {width,height,data}=pngCodec().sync.read(bytes)
    requireThat(width===n&&height===n&&data.length===4*n*n,'INVALID_PNG')
    const result=sample(data)
    cache.set(name,result)
    return result
  }
  return {version,blocks:blocks.map(row=>{
    const {id,side,top=side,bottom=side}=row
    requireThat(Object.keys(row).every(k=>['id','side','top','bottom'].includes(k))&&
      typeof id==='string'&&/^[a-z0-9_]{1,128}$/.test(id)&&!seen.has(id),'INVALID_SAMPLE_BLOCK')
    seen.add(id)
    const {rgb,noise}=read(side)
    return {id,side:rgb,top:read(top).rgb,bottom:read(bottom).rgb,noise}
  })}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  requireThat(process.argv.length===4,'Usage: node tools/swatches.mjs SPEC.json NEW_PROFILE.json')
  const data=measure(process.argv[2])
  writeFileSync(process.argv[3],JSON.stringify(data)+'\n',{flag:'wx'})
  console.log(data.blocks.length,'custom block swatches')
}
