// Produce reproducible, offline inspection images. No screenshot API and
// no use of texture packs. Only the reserved 'draft' is an unverified preview.
import {join,resolve} from 'node:path'
import {readFileSync,writeFileSync,mkdirSync,existsSync,statSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {deflateSync,crc32} from 'node:zlib'
import assert from 'node:assert/strict'
import {dir,work,read} from '../mcp.mjs'
import {binary} from './scene.mjs'
export function png(width,height,bytes){
  assert.equal(bytes.length,width*height*3)
  function chunk(name,data){
    const c=Buffer.alloc(data.length+12)
    c.writeUInt32BE(data.length,0);c.write(name,4,'ascii')
    data.copy(c,8)
    c.writeUInt32BE(crc32(c.subarray(4,-4)),c.length-4)
    return c
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(width);header.writeUInt32BE(height,4)
  header[8]=8;header[9]=2
  const rows=Buffer.alloc((width*3+1)*height)
  for(let i=0;i<height;i++)bytes.copy(rows,i*(width*3+1)+1,i*width*3,(i+1)*width*3)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(rows,{level:7})),chunk('IEND',Buffer.alloc(0))])
}
export const shots={
  skyline:{eye:[118,79,167],target:[0,1,0],fov:58,fog:0.0000028},
  ports:{eye:[-32,28,-19],target:[0,6,-73],fov:60,ratio:1.04,fog:0.000013},
  foyer:{eye:[.5,1.62,-59.5],target:[.5,2,-77],fov:82,fog:.000016},
  gate:{eye:[.5,1.62,-75.5],target:[.5,1.62,0],fov:82,fog:.000013},
  market:{eye:[2.5,1.9,-69.7],target:[.5,2,-77],fov:78},
  koi:{eye:[14,17,-12],target:[42,4,-42],fov:71,ratio:1.18,sun:[-.55,.74,.46]},
  sun:{eye:[26,33,69],target:[0,11,0],fov:76,ratio:1.15,fog:.000009},
  plaza:{eye:[-2.5,1.62,23.5],target:[.5,6,0],fov:86},
  chart:{eye:[.5,260,.51],target:[.5,0,.5],fov:42,span:201,fog:0,ratio:1},
  ring:{eye:[13.5,19,18.5],target:[.5,32,1],fov:87},
  crossing:{eye:[-22,5,-57],target:[30,8,-53],fov:83},
  drift:{eye:[65,54,164],target:[0,3,-1],fov:64,fog:.0000034},
  terra:{eye:[-130,96,164],target:[0,1,0],fov:58,fog:.0000023},
  root:{eye:[25,-14,-32],target:[0,-6,-74],fov:82,sun:[.5,.4,.78]},
  herald:{eye:[118,96,189],target:[0,-1,0],fov:53,fog:.0000012,sun:[-.44,.74,.62]},
  breeze:{eye:[-104,113,153],target:[0,-4,0],fov:58,fog:.0000015,sun:[-.56,.61,.66]},
  shop:{eye:[-.25,1.62,-70],target:[.5,2,-77],fov:101},
  quay:{eye:[-12,9,-38],target:[0,5,-72],fov:77,ratio:1.34},
  sail:{eye:[3,26,-47],target:[13,24,-78],fov:56,ratio:1.08},
  poster:{eye:[-64,35,-40],target:[1,4,0],fov:90,fog:.000013}
}
export function render(src,label,name,camera,width,samples){
  const folder=join(work,label,'views'),height=Math.round(width/(camera.ratio??16/9))
  mkdirSync(folder,{recursive:true})
  const exe=join(work,'light'+(process.platform==='win32'?'.exe':''))
  const rs=join(dir,'visual','light.rs')
  if(!existsSync(exe)||statSync(exe).mtimeMs<statSync(rs).mtimeMs)
    execFileSync('rustc',['--edition','2021','-O',rs,'-o',exe],{windowsHide:true,stdio:'inherit'})
  const out=join(folder,name+'.rgb')
  const args=[src,out,width,height,samples,...camera.eye,...camera.target,camera.fov??70,camera.span??0,...(camera.sun??[-.52,.83,.44]),camera.fog??.000012]
  const time=Date.now()
  execFileSync(exe,args.map(String),{windowsHide:true,stdio:'inherit',timeout:1500000})
  const image=png(width,height,readFileSync(out))
  writeFileSync(join(folder,name+'.png'),image)
  console.log(name,width,height,samples,'samples',Date.now()-time,'ms')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [label='atlas',size='960',quality='8',...names]=process.argv.slice(2)
  assert(/^[a-z0-9_-]+$/i.test(label))
  const src=binary(label)
  for(const name of names.length?names:Object.keys(shots)){
    assert(Object.hasOwn(shots,name))
    render(src,label,name,shots[name],Number(size),Number(quality))
  }
}
