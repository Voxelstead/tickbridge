import { crc32,deflateSync } from 'node:zlib'
import { rgb } from './materials.mjs'
import { voxels } from './terrain.mjs'
import { requireThat } from './core.mjs'
import { perspective } from './camera.mjs'

const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
function chunk(type,payload){
  const block=Buffer.concat([Buffer.from(type),payload])
  return Buffer.concat([u32(payload.length),block,u32(crc32(block))])
}
function png(w,h,pixels){
  const scan=Buffer.alloc((3*w+1)*h)
  for(let y=0;y<h;y++)pixels.copy(scan,y*(3*w+1)+1,y*w*3,(y+1)*w*3)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(scan,{level:4})),chunk('IEND',Buffer.alloc(0))])
}
const unit=[[0,0,0,1,1,1]]
function geometry(data,s){
  const key=data.blockCollisionShapes?.blocks[s.name]
  const index=Array.isArray(key)?key[s.id-data.blocksByName[s.name].minStateId]:key
  const boxes=data.blockCollisionShapes?.shapes[index]
  return boxes?.length?boxes:unit
}

// CPU orthographic rasterizer. Project each visible parallelogram and solve
// for its face coordinates at pixel centers. Depth testing handles partial
// blocks and intersecting collision boxes without relying on draw order.
export function render(data,g,{view='se',width=720,ceiling,context,eye,focus,fov}={}){
  const cells=new Map(),shapes=new Map()
  let unknown=0,conflicts=0
  function include(grid,backdrop){
    for(const id of grid.ids)if(id===-1)unknown++
    for(const {at,state} of voxels(data,grid)){
      if(ceiling!==undefined&&at[1]>ceiling)continue
      const key=at.join(),old=cells.get(key)
      const conflict=!!old&&old.state.id!==state.id
      if(conflict)conflicts++
      if(!shapes.has(state.id)){
        const boxes=geometry(data,state)
        const full=boxes.length===1&&boxes[0].join()==='0,0,0,1,1,1'
        shapes.set(state.id,{boxes,full,base:rgb(state.color),top:rgb(state.swatch.top??state.color)})
      }
      cells.set(key,{at,state,shape:shapes.get(state.id),backdrop,conflict})
    }
  }
  if(context)include(context,true)
  include(g,false)
  requireThat(cells.size>0,'EMPTY_VIEW','No visible blocks below this ceiling.')
  if(view==='eye'){
    const {pixels,...info}=perspective(g,cells,width,{eye,focus,fov})
    return {...info,view,width,ceiling,image:png(width,info.height,pixels),blocks:cells.size,conflicts,unknown,
      note:'Schematic. Depth is along the view axis. Only supplied cells participate. Glass is opaque and unknown cells are omitted.'}
  }
  const top=view==='top',sx=view.endsWith('w')?-1:1,sz=view.startsWith('n')?-1:1
  const east=sx*sz
  const project=(x,y,z)=>top?[x,z,y]:[(sz*x-sx*z)*.866,(sx*x+sz*z)*.5-y,sx*x+sz*z+y]
  let left=Infinity,right=-Infinity,bottom=-Infinity,upper=Infinity
  const heights=new Map()
  for(const {at:[x,y,z]} of cells.values()){
    const [u,v]=project(x+.5,y+.5,z+.5)
    left=Math.min(left,u);right=Math.max(right,u)
    upper=Math.min(upper,v);bottom=Math.max(bottom,v)
    const key=x+','+z
    heights.set(key,Math.max(heights.get(key)??-Infinity,y))
  }
  const spanU=right-left+(top?1:1.75),spanV=bottom-upper+(top?1:2)
  const scale=Math.min(width*.91/spanU,width*1.1/spanV)
  const height=Math.ceil(Math.max(.45*width,scale*spanV+width*.09))
  const cx=width/2-(right+left)*scale/2,cy=height/2-(upper+bottom)*scale/2
  const pixels=Buffer.alloc(width*height*3)
  const depth=new Float64Array(width*height).fill(-Infinity)
  for(let i=0;i<width*height;i++){
    const t=i/(width*height)
    pixels[i*3]=218+25*t;pixels[i*3+1]=234+9*t;pixels[i*3+2]=239-7*t
  }
  function face(p,a,b,shade,base,glow,glazed){
    const u=p[0]*scale+cx,v=p[1]*scale+cy
    const ax=(a[0]-p[0])*scale,ay=(a[1]-p[1])*scale,az=a[2]-p[2]
    const bx=(b[0]-p[0])*scale,by=(b[1]-p[1])*scale,bz=b[2]-p[2]
    const det=ax*by-bx*ay
    if(Math.abs(det)<.01)return
    const xmin=Math.max(0,Math.floor(u+Math.min(0,ax)+Math.min(0,bx)))
    const xmax=Math.min(width-1,Math.ceil(u+Math.max(0,ax)+Math.max(0,bx)))
    const ymin=Math.max(0,Math.floor(v+Math.min(0,ay)+Math.min(0,by)))
    const ymax=Math.min(height-1,Math.ceil(v+Math.max(0,ay)+Math.max(0,by)))
    const edge=Math.min(.05,.7/scale)
    for(let y=ymin;y<=ymax;y++)for(let x=xmin;x<=xmax;x++){
      const s=((x+.5-u)*by-(y+.5-v)*bx)/det
      const t=((y+.5-v)*ax-(x+.5-u)*ay)/det
      if(s<-.00001||t<-.00001||s>1.00001||t>1.00001)continue
      const d=p[2]+az*s+bz*t,i=y*width+x
      if(d<depth[i])continue
      depth[i]=d
      const rim=Math.min(s,t,1-s,1-t)<edge
      const k=(glow?1.12:shade)*(rim?(glazed?.68:.89):1)
      const spec=glazed&&((s+t>.72&&s+t<.84)||(s+t>.92&&s+t<.96))?34:0
      for(let j=0;j<3;j++)pixels[3*i+j]=Math.min(255,base[j]*k+spec+(1-Math.min(k,1))*[12,20,34][j])
    }
  }
  const covered=(x,y,z)=>cells.get(x+','+y+','+z)?.shape.full
  let faces=0
  for(const {at:[x,y,z],state,shape,backdrop,conflict} of cells.values()){
    const above=covered(x,y+1,z),sideX=covered(x+sx,y,z),sideZ=covered(x,y,z+sz)
    if(shape.full&&above&&(top||sideX&&sideZ))continue
    let ambient=backdrop?.79:1
    const glow=['glowstone','shroomlight','sea_lantern'].includes(state.name)
    const glazed=state.name.includes('glass')
    const base=conflict?[247,57,79]:shape.base
    if(!top){
      for(let k=1;k<=10;k++)if(heights.get((x-k)+','+(z+Math.floor(k*.6)))>=y+k){
        ambient*=.74;break
      }
      if(above)ambient*=.89
    }
    for(const [x0,y0,z0,x1,y1,z1] of shape.boxes){
      const X=x+(sx>0?x1:x0),Z=z+(sz>0?z1:z0),Y=y+y1
      const p=project(X,Y,Z),q=project(x+x0+x1-(X-x),Y,Z),r=project(X,Y,z+z0+z1-(Z-z)),s=project(X,y+y0,Z)
      if(!above||y1!==1){face(p,q,r,ambient*1.1,conflict?base:shape.top,glow,glazed);faces++}
      if(!top){
        if(!sideX||X!==x+Number(sx>0)){face(p,s,r,ambient*(east>0?.73:.94),base,glow,glazed);faces++}
        if(!sideZ||Z!==z+Number(sz>0)){face(p,q,s,ambient*(east>0?.94:.73),base,glow,glazed);faces++}
      }
    }
  }
  return {image:png(width,height,pixels),width,height,view,ceiling,blocks:cells.size,faces,conflicts,unknown,
    note:'Schematic colors and collision shapes. Unknown cells are omitted. Overlap conflicts appear red.'}
}
