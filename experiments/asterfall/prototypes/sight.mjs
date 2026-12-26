// Camera coverage measured on the very same rays as the renderer, with no
// screenshots in the metrics path. The reference PNGs are checked separately.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {read,write,offline,player,work,sha,totals} from '../mcp.mjs'
import {rotate} from '../canvas.mjs'
import {pixels} from '../visual/rgb.mjs'

const [name='sight',label='atlas',control='fusion']=process.argv.slice(2)
for(const v of [name,label,control])assert(/^[a-z0-9_-]+$/i.test(v))
const source=join(work,label,'Asterfall-26.3.schem')
const clip=join(work,control,'bounded.schem')
const proof=read(join(work,label,'proof.json'))
assert.equal(sha(readFileSync(source)),proof.digest)
const m=await offline(name,{read:{atlas:source,near:clip}})
const {call,out,phase}=m
const info={executable:m.meta.executable,source:proof.digest,frames:[],samples:0}
const camera={player,scene:'atlas',mode:'camera',width:512,fov:82,eye:[.5,1.62,-75.5],focus:[.5,1.62,.5]}
const base={
  bed:[[0,0,-64],[0,0,-63]],
  counter:[[-4,0,-76],[-4,0,-76]],
  smith:[[4,0,-76],[4,0,-76]],
  bank:[[2,0,-80],[2,0,-80]],
  crest:[[13,22,-78],[17,28,-70]],
  dock:[[-20,-25,-90],[19,35,-52]],
  carp:[[30,8,-55],[55,24,-30]],
  diamond:[[42,-1,-42],[42,-1,-42]],
  rotunda:[[-27,-29,-27],[27,27,27]],
  armillary:[[-12,28,-12],[12,49,12]],
  opposite:[[-19,-25,52],[20,35,90]]
}
const minmax=(a,b,f)=>a.map((v,k)=>f(v,b[k]))
const point=(p,i)=>rotate([p[0]-.5,p[1],p[2]-.5],i).map((v,n)=>n===1?v:v+.5)
function bounds(i){
  return Object.values(base).map(pair=>{
    const [a,b]=pair.map(p=>rotate(p,i))
    return [minmax(a,b,Math.min),minmax(a,b,Math.max)]
  })
}
async function scan(key,i,eye,focus,fov=82){
  phase('compose')
  const cam={...camera,eye:point(eye,i),focus:point(focus,i),fov}
  const coverage=bounds(i)
  const frame=await call('view',{...cam,coverage})
  assert.equal(m.rows.at(-1).mediaB??0,0)
  assert.equal(frame.unknown,0)
  const {surface,unknown,noHitInVolume,areas}=frame.render.coverage
  assert.equal(unknown,0)
  assert.equal(surface+unknown+noHitInVolume,512*288)
  const counters=Object.fromEntries(Object.keys(base).map((k,j)=>[k,areas[j].pixels]))
  const row={key,i,eye:cam.eye,focus:cam.focus,fov,surface,noHitInVolume,counters}
  info.frames.push(row)
  if(i)return
  phase('check')
  const render=await call('view',cam,{image:key})
  const rgb=pixels(join(out,key+'.png'))
  if(key==='gate')assert(rgb.equals(readFileSync(join(work,control,'joined.rgb'))))
  let clear=0
  for(let n=0;n<rgb.length;n+=3)if(rgb.readUIntBE(n,3)===0xe2eaf0)clear++
  assert.equal(clear,noHitInVolume)
  assert.equal(render.render.width,512)
  // Probe one reported foreground pixel in each visible box using normal
  // image mode. Check the first hit independently of the stats path.
  for(const [j,area] of areas.entries()){
    if(!area.pixels){assert.deepEqual(area,{pixels:0});continue}
    const [x,y]=area.first
    const px=await call('view',{...cam,pick:[(x+.5)/512,(y+.5)/288]})
    const {at}=px.render.probe.hit
    const [lo,hi]=coverage[j]
    assert(at.every((v,n)=>lo[n]<=v&&v<=hi[n]))
    const [u,v]=area.bounds
    assert(area.pixels<=(v[0]-u[0]+1)*(v[1]-u[1]+1))
    info.samples++
  }
  console.log(key,counters)
}
try{
  phase('guard')
  const catalog=await m.client.listTools()
  assert.equal(catalog.tools.find(t=>t.name==='mc_view').inputSchema.properties.coverage.maxItems,12)
  await call('view',{...camera,coverage:Array(13).fill(base.bed)},{expect:'COVERAGE_LIMIT'})
  for(const range of [[[0,1,1],[0,0,0]],[[1,2,-91],[1,2,1]]])
    await call('view',{...camera,coverage:[range]},{expect:'COVERAGE_BOUNDS'})
  await call('view',{player,mode:'map',coverage:[]},{expect:'CAMERA_OR_ISO_REQUIRED'})
  phase('near')
  const {ref}=await call('schematic',{op:'load',player,name:'near'})
  const result=await call('view',{player,ref,mode:'camera',width:512,fov:82,
    eye:[.5,97.62,-75.5],focus:[.5,97.62,.5],coverage:[[[0,96,-64],[0,96,-63]]]})
  info.near=result.render.coverage
  for(const i of [0,1,2,3]){
    await scan('gate',i,camera.eye,camera.focus)
    await scan('up',i,camera.eye,[.5,15,.5])
    await scan('bed',i,[.5,1.62,-67.5],[.5,13,.5])
    await scan('pier',i,[.5,1.62,-52.5],[.5,17,.5])
    await scan('counter',i,[.5,1.62,-69.5],[.5,1.6,-77.5],99)
    await scan('fork',i,[18.5,1.62,-62.5],[42.5,7,-41.5])
    await scan('return',i,[.5,1.62,-20.5],[.5,10,-71.5])
  }
  assert.equal(info.near.surface,111737)
  assert.equal(info.near.areas[0].pixels,info.frames[0].counters.bed)
  assert.equal(info.frames[0].surface-info.near.surface,17129)
  m.flush()
  info.metrics=totals(m.rows.filter(r=>r.phase==='compose'))
  console.log('PASS',info.samples,info.metrics)
  write(join(out,'audit.json'),info)
}finally{await m.close()}
