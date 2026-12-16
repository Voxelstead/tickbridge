import { requireThat } from './core.mjs'

const sub=(a,b)=>a.map((v,i)=>v-b[i])
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const midpoint=g=>g.origin.map((v,i)=>v+g.size[i]/2)

// Perspective projection of exposed box faces. Near clipping keeps a wall or
// stair crossing the camera plane from obscuring everything behind the player.
export function perspective(g,cells,width,{eye,focus=midpoint(g),fov=72}){
  const [dx,dy,dz]=sub(focus,eye),horizontal=Math.hypot(dx,dz),length=Math.hypot(dx,dy,dz)
  requireThat(length>.001,'INVALID_CAMERA','Choose a different focus point.')
  const forward=[dx/length,dy/length,dz/length]
  const right=horizontal>.001?[-dz/horizontal,0,dx/horizontal]:[1,0,0]
  const up=[right[2]*-forward[1],horizontal/length,right[0]*forward[1]]
  const height=Math.round(width*9/16),f=width/(2*Math.tan(fov*Math.PI/360))
  const pixels=Buffer.alloc(width*height*3)
  const invDepth=new Float64Array(width*height),owner=new Int32Array(width*height).fill(-1)
  const list=Array.from(cells.values())
  const near=.045
  let faces=0
  for(let i=0;i<height;i++){
    const t=Math.min(1,Math.max(0,i/height))
    for(let j=3*i*width;j<3*(i+1)*width;j+=3){
      pixels[j]=137+103*t;pixels[j+1]=195+44*t;pixels[j+2]=230+3*t
    }
  }
  function project(v){
    const p=sub(v,eye)
    return [dot(p,right),dot(p,up),dot(p,forward)]
  }
  function triangle(a,b,c,color,id){
    const x0=Math.max(0,Math.floor(Math.min(a[0],b[0],c[0]))),x1=Math.min(width-1,Math.ceil(Math.max(a[0],b[0],c[0])))
    const y0=Math.max(0,Math.floor(Math.min(a[1],b[1],c[1]))),y1=Math.min(height-1,Math.ceil(Math.max(a[1],b[1],c[1])))
    if(x1<x0||y1<y0)return
    const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1],det=ux*vy-uy*vx
    if(Math.abs(det)<.001)return
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const u=((x+.5-a[0])*vy-(y+.5-a[1])*vx)/det
      const v=((y+.5-a[1])*ux-(x+.5-a[0])*uy)/det
      if(u<-.00001||v<-.00001||u+v>1.00001)continue
      const z=a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]),i=y*width+x
      if(z<=invDepth[i])continue
      invDepth[i]=z;owner[i]=id
      for(let j=0;j<3;j++)pixels[3*i+j]=color[j]
    }
  }
  function face(vertices,base,shade,id){
    const poly=vertices.map(project),clipped=[]
    for(let i=0;i<4;i++){
      const a=poly[i],b=poly[(i+1)%4]
      if(a[2]>=near)clipped.push(a)
      if((a[2]>=near)!==(b[2]>=near)){
        const t=(near-a[2])/(b[2]-a[2])
        clipped.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),near])
      }
    }
    if(clipped.length<3)return
    const screen=clipped.map(([u,v,z])=>[width/2+f*u/z,height/2-f*v/z,1/z])
    const color=base.map((v,j)=>Math.min(255,v*shade+(1-Math.min(1,shade))*[8,18,30][j]))
    for(let i=2;i<screen.length;i++)triangle(screen[0],screen[i-1],screen[i],color,id)
    faces++
  }
  for(const [id,cell] of list.entries()){
    const {at,state,shape,backdrop,conflict}=cell
    const glowing=/lantern|shroomlight|glowstone|froglight/.test(state.name)
    const ambient=backdrop?.86:1
    for(const box of shape.boxes){
      for(let axis=0;axis<3;axis++){
        const positive=eye[axis]>at[axis]+box[axis+3]
        if(!positive&&eye[axis]>=at[axis]+box[axis])continue
        const fixed=box[axis+(positive?3:0)]
        if(fixed===Number(positive)){
          const adjacent=[...at]
          adjacent[axis]+=positive?1:-1
          if(cells.get(adjacent.join())?.shape.full)continue
        }
        const u=(axis+1)%3,v=(axis+2)%3
        const vertices=[[0,0],[3,0],[3,3],[0,3]].map(([i,j])=>{
          const p=[...at]
          p[axis]+=fixed;p[u]+=box[u+i];p[v]+=box[v+j]
          return p
        })
        const base=conflict?[250,60,78]:axis===1&&positive?shape.top:shape.base
        const shade=glowing?1.13:ambient*(axis===1?(positive?1.09:.55):axis===0?.75:.95)
        face(vertices,base,shade,id)
      }
    }
  }
  const visible=new Map()
  for(let i=0;i<owner.length;i++){
    if(owner[i]<0)continue
    const name=list[owner[i]].state.name
    visible.set(name,(visible.get(name)??0)+1)
    if(i%width>0&&owner[i]!==owner[i-1]||i>=width&&owner[i]!==owner[i-width]){
      for(let j=0;j<3;j++)pixels[3*i+j]*=.83
    }
  }
  // Sample a screen grid using the exact same depth buffer as the PNG.
  const probes=[]
  for(const y of [.25,.5,.75])for(const x of [.25,.5,.75]){
    const i=Math.floor(y*height)*width+Math.floor(x*width)
    const cell=list[owner[i]]
    probes.push(cell?{uv:[x,y],at:cell.at,state:cell.state.key,depth:+(1/invDepth[i]).toFixed(2)}:{uv:[x,y],at:null})
  }
  return {pixels,height,faces,eye,focus,fov,probes,
    visiblePixels:Object.fromEntries([...visible].sort((a,b)=>b[1]-a[1]).slice(0,16))}
}
