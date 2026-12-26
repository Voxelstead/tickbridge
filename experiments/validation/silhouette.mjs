// Independent z-forward silhouette oracle for the original gate camera.
// Project each box into a conservative screen rectangle and test only
// those pixel centres. No DDA, empty-brick skipping or depth sorting.
// Opaque first hits do not depend on surface colour or iteration order.
import assert from 'node:assert/strict'
import {inflateSync} from 'node:zlib'
import {readFileSync} from 'node:fs'
import {rgb} from '../../test/rgb.mjs'
import {xyz} from '../asterfall/canvas.mjs'

const width=512, height=288, half=width/2
const k=Math.tan(41*Math.PI/180)/half
const horizon=height/2-.5, middle=half-.5
const sx=Float64Array.from({length:width},(_,x)=>1/(k*(middle-x)))
const sy=Float64Array.from({length:height},(_,y)=>1/(k*(horizon-y)))

function span(a,b,z0,z1,offset){
  const u=a/k/(a<0?z0:z1),v=b/k/(b<0?z1:z0)
  return [Math.floor(offset-v),Math.ceil(offset-u)]
}

function raster(mask,kind,x,y,z,[a,b,c,d,e,f]){
  const z1=z+f/32
  if(z1<=0)return
  const z0=Math.max(1e-8,z+c/32)
  const x0=x+a/32,x1=x+d/32,y0=y+b/32,y1=y+e/32
  const [left,right]=span(x0,x1,z0,z1,middle)
  if(right<0||left>=width)return
  const [top,bottom]=span(y0,y1,z0,z1,horizon)
  for(let j=Math.max(0,top);j<=Math.min(height-1,bottom);j++){
    const u=y0*sy[j],v=y1*sy[j]
    const near=Math.max(z0,Math.min(u,v))
    const far=Math.min(z1,Math.max(u,v))
    if(near>=far)continue
    for(let i=Math.max(0,left);i<=Math.min(width-1,right);i++){
      const l=x0*sx[i],r=x1*sx[i]
      if(Math.max(near,Math.min(l,r))+1e-10<Math.min(far,Math.max(l,r)))mask[j*width+i]|=kind
    }
  }
}

export function outline(cells,image){
  const past=rgb(readFileSync(new URL('../asterfall/media/all.png',import.meta.url)),width,height)
  const db=JSON.parse(inflateSync(readFileSync(new URL('../../native/data/777.zlib',import.meta.url))))
  const cube=[0,0,0,32,32,32]
  const geometry=new Map(),mask=new Uint8Array(width*height)
  for(const [key,id] of cells){
    let shape=geometry.get(id)
    if(!shape){
      const [name,first,,,layout]=db.blocks.findLast(row=>row[1]<=id)
      const [,refs]=db.layouts[layout]
      const index=refs[refs.length===1?0:id-first]
      shape={boxes:db.shapes[index-1]??[cube],chain:name==='iron_chain'?2:name==='waxed_copper_chain'?4:0}
      geometry.set(id,shape)
    }
    const [x,y,z]=xyz(key)
    for(const box of shape.boxes)raster(mask,1,x-.5,y-1.62,z+75.5,box)
    // The historical table lacked both chain shapes, producing full cubes.
    if(shape.chain)raster(mask,shape.chain,x-.5,y-1.62,z+75.5,cube)
  }
  let iron=0,copper=0
  for(let i=0;i<mask.length;i++){
    const solid=(mask[i]&1)!==0
    assert.equal(image.readUIntBE(3*i,3)!==0xe2eaf0,solid,'current silhouette at '+i)
    assert.equal(past.readUIntBE(3*i,3)!==0xe2eaf0,mask[i]!==0,'historical silhouette at '+i)
    if(mask[i]===2)iron++
    if(mask[i]===4)copper++
  }
  return {rays:mask.length,iron,copper}
}
