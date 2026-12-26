// Fit a camera, then measure how much of each island survives z-buffering.
// This is an inexpensive proxy: surface-cell footprints, no texture or alpha.
// The evaluator has no special knowledge of which sail or face is attractive.
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {work,write} from '../mcp.mjs'
import {key,xyz} from '../canvas.mjs'
import {components,compose} from '../map.mjs'
import {readAtlas} from '../atlas.mjs'
import {shots,render} from './render.mjs'
import {binary} from './scene.mjs'
const [label='atlas',size='0',quality='8']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(label))
const cells=label==='draft'?compose().cells:readAtlas(label)
const markers={north:[0,-72],east:[72,0],south:[0,72],west:[-72,0],ne:[42,-42],se:[42,42],sw:[-42,42],nw:[-42,-42],centre:[0,0]}
const parts=components(cells)
assert.equal(parts.length,9)
const names=parts.map(group=>Object.entries(markers).find(([,p])=>group.includes(key(p[0],-1,p[1])))[0])
const surface=parts.map(area=>{
  const out=[]
  for(const k of area)if(![1,-1,256,-256,65536,-65536].every(d=>cells.has(k+d))){
    const [x,y,z]=xyz(k)
    out.push(x+.5,y+.5,z+.5)
  }
  return new Float32Array(out)
})
const count=surface.reduce((n,a)=>n+a.length/3,0)
const radians=Math.PI/180
const round=n=>+n.toFixed(5)
const normal=a=>{const h=Math.hypot(...a);return a.map(v=>v/h)}
function measure(cam,fit=false,w=320){
  const h=Math.round(w/(cam.ratio??16/9)),n=w*h
  const depth=new Float32Array(n).fill(Infinity),mask=new Uint16Array(n),front=new Uint8Array(n)
  const [ox,oy,oz]=cam.eye
  const [fx,fy,fz]=normal(cam.target.map((x,i)=>x-cam.eye[i]))
  const [rx,,rz]=normal([-fz,0,fx])
  const [ux,uy,uz]=[-rz*fy,rz*fx-rx*fz,rx*fy]
  const points=Array.from(surface,arr=>new Float32Array(arr.length))
  let extent=0
  for(const [j,out] of points.entries()){
    const src=surface[j]
    for(let i=0;i<out.length;i+=3){
      const x=src[i]-ox,y=src[i+1]-oy,z=src[i+2]-oz
      const d=fx*x+fy*y+fz*z
      const u=(rx*x+rz*z)/d,v=(ux*x+uy*y+uz*z)/d
      extent=Math.max(extent,Math.abs(u)+.85/d,(Math.abs(v)+.85/d)*w/h)
      out[i]=u;out[i+1]=v;out[i+2]=d
    }
  }
  if(fit)cam.fov=round(2*Math.atan(extent/.917)/radians)
  const scale=w/2/Math.tan(cam.fov*radians/2)
  const apart=Array(9).fill(0),seen=apart.slice()
  let cropped=0
  for(const [j,p] of points.entries()){
    const flag=1<<j
    for(let i=0;i<p.length;i+=3){
      const a=w/2+scale*p[i],b=h/2-scale*p[i+1],d=p[i+2]
      const r=.62*scale/d
      if(a<0||b<0||a>=w||b>=h)cropped++
      for(let y=Math.max(0,Math.floor(b-r));y<=Math.min(h-1,b+r);y++){
        for(let x=Math.max(0,Math.floor(a-r));x<=Math.min(w-1,a+r);x++){
          const k=y*w+x
          if(!(mask[k]&flag)){apart[j]++;mask[k]|=flag}
          if(d<depth[k]){front[k]=j;depth[k]=d}
        }
      }
    }
  }
  let occupied=0
  for(let k=0;k<n;k++)if(mask[k]){occupied++;seen[front[k]]++}
  const coverage=seen.map((v,i)=>v/(apart[i]||1))
  const worst=Math.min(...coverage),average=coverage.reduce((a,b)=>a+b)/coverage.length
  const fill=occupied/n
  const score=.62*worst+.23*average+.56*fill
  const story=.32*Math.min(.85,worst)+.28*average+1.50*fill
  return {camera:cam,score:round(score),story:round(story),fill:round(fill),cropped,worst:round(worst),average:round(average),
    fractions:Object.fromEntries(names.map((s,i)=>[s,round(coverage[i])]))}
}
const trials=[]
for(let pitch=18;pitch<=54;pitch+=4)for(let yaw=0;yaw<360;yaw+=4){
  const a=yaw*radians,b=pitch*radians,d=235
  const eye=[.5+Math.sin(a)*d*Math.cos(b),1+d*Math.sin(b),.5+Math.cos(a)*d*Math.cos(b)].map(round)
  const camera={eye,target:[.5,1,.5],fog:.0000014}
  trials.push({yaw,pitch,...measure(camera,true,272)})
}
trials.sort((a,b)=>b.score-a.score)
const shortlist=[]
for(const t of trials){
  if(shortlist.some(s=>Math.abs(s.yaw-t.yaw)<18&&Math.abs(t.pitch-s.pitch)<10))continue
  shortlist.push({yaw:t.yaw,pitch:t.pitch,...measure(t.camera,false,768)})
  if(shortlist.length>=12)break
}
shortlist.sort((a,b)=>b.score-a.score)
const frames=[]
for(const t of trials.sort((a,b)=>b.story-a.story)){
  if(frames.some(s=>Math.abs(s.yaw-t.yaw)<18&&Math.abs(t.pitch-s.pitch)<10))continue
  frames.push({yaw:t.yaw,pitch:t.pitch,...measure(t.camera,false,768)})
  if(frames.length>=10)break
}
frames.sort((a,b)=>b.story-a.story)
const candidates={studio:shots.skyline,axis:{eye:[.5,91,224],target:[.5,1,.5],fov:54,fog:.0000014},
  ...Object.fromEntries(shortlist.map((t,i)=>['shot'+i,t.camera])),
  ...Object.fromEntries(frames.map((t,i)=>['frame'+i,t.camera]))}
const evaluation=Object.fromEntries(Object.entries(candidates).map(([id,camera])=>[id,measure(camera,false,768)]))
write(join(work,label,'orbit.json'),{count,search:trials.length,coarse:[272,153],final:[768,432],evaluation,shortlist,frames})
console.table(Object.entries(evaluation).map(([id,v])=>({id,score:v.score,worst:v.worst,average:v.average,fill:v.fill,cropped:v.cropped})))
if(Number(size)>0){
  const src=binary(label)
  for(const [id,camera] of Object.entries(candidates).filter(([id])=>!id.startsWith('shot')||id==='shot0'||id==='shot1'))
    render(src,label,id,camera,Number(size),Number(quality))
}
