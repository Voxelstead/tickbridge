// Conservative ground-level route audit. One cost unit per missing
// support; second priority is steps. No diagonal jumps, swimming, flight,
// stairs, mining or collision guesses for partial blocks.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {compose,components} from './map.mjs'
import {key,xyz,rotate,teams,D,side,state,data,mat,Y,dxz} from './canvas.mjs'
import {work,write} from './mcp.mjs'
const {cells,parts}=compose()
const report={routes:[],shapes:[],sight:[]}
const at=(x,y,z)=>state(cells.get(key(x,y,z))??0)
function empty(v){
  return v.air||['short_grass','oxeye_daisy','fern','dandelion','orange_tulip','cornflower','poppy'].includes(v.name)
}
function walk(x,z){
  const below=at(x,-1,z)
  if(!empty(at(x,0,z))||!empty(at(x,1,z)))return -1
  if(below.air)return 1
  if(/leaves|moss_carpet|_slab|_stairs|_fence|_wall|_pane|_chain|_bed|_lantern$/.test(below.name)&&!below.name.endsWith('sea_lantern'))return -1
  return data.blocksByStateId[below.id]?.boundingBox==='block'?0:-1
}
const node=(x,z)=>(z+128)*256+x+128
const pos=k=>[(k&255)-128,(k>>8)-128]
const cost=new Int8Array(65536).fill(-1)
for(let x=-97;x<=97;x++)for(let z=-97;z<=97;z++)cost[node(x,z)]=walk(x,z)
function routes(from){
  const first=node(...from),q=[first],dist=new Float64Array(65536).fill(Infinity)
  const prev=new Int32Array(65536).fill(-1),todo=new Uint8Array(65536)
  assert.equal(cost[first],0)
  dist[first]=0
  for(let i=0;i<q.length;i++){
    const u=q[i]
    todo[u]=0
    for(const delta of [1,-1,256,-256]){
      const v=u+delta
      if(cost[v]===-1)continue
      const d=dist[u]+1+cost[v]*65536
      if(d<dist[v]){
        dist[v]=d;prev[v]=u
        if(!todo[v]){todo[v]=1;q.push(v)}
      }
    }
  }
  return target=>{
    const goal=node(...target)
    assert(Number.isFinite(dist[goal]),'no route to '+target)
    const path=[]
    for(let i=goal;i>=0;i=prev[i])path.push(pos(i))
    return {steps:dist[goal]%65536,blocks:Math.floor(dist[goal]/65536),path:path.reverse()}
  }
}
function ray(a,b){
  const n=Math.ceil(Math.hypot(...a.map((v,i)=>v-b[i]))*100)
  for(let i=0;i<=n;i++){
    const p=a.map((v,j)=>v+(b[j]-v)*i/n),c=p.map(Math.floor)
    const block=at(...c)
    if(!empty(block)&&(!block.name.endsWith('_bed')||p[1]-c[1]<.5625))return {hit:block.name,at:c}
  }
  return null
}
for(const [i,t] of teams.entries()){
  const team=(x,z)=>{const [a,,b]=rotate([x,0,z],i);return [a,b]}
  const from=team(0,-D-4),route=routes(from)
  for(const [name,target] of Object.entries({
    forge:team(0,-D-7),shop:team(-3,-D-4),upgrades:team(3,-D-4),bed:team(0,-D+7),
    dock:team(0,-D+20),left:team(18,-D+7),right:team(-18,-D+7),
    centre:[0,0],clockwise:team(side,-side),counter:team(-side,-side)
  })){
    const {steps,blocks,path}=route(target)
    report.routes.push({team:t,name,steps,blocks,...(i===0?{path}:{})})
  }
  const eye=[from[0]+.5,1.62,from[1]+.5]
  const [x,z]=team(0,-D+8)
  const hit=ray(eye,[x+.5,.4,z+.5])
  assert.equal(hit?.hit,t+'_bed')
  report.sight.push({team:t,spawnBed:hit,solar:ray(eye,[.5,37.5,.5])})
}
for(const list of Object.values(Object.groupBy(report.routes,r=>r.name))){
  assert.equal(new Set(list.map(r=>r.blocks+':'+r.steps)).size,1,list[0].name)
}
for(const part of parts){
  assert.equal(components(part.cells).length,1,part.name+' detached parts')
  const original=parts.find(p=>p.name===(part.name.startsWith('koi')?'koi0':part.name==='sol'?'sol':'red'))
  const missing=[...original.cells.keys()].filter(k=>!part.cells.has(key(...rotate(xyz(k),part.turn))))
  assert.equal(missing.length,0)
  assert.equal(original.blocks,part.blocks)
  report.shapes.push({name:part.name,connected:true,rotatedCells:original.blocks})
}
assert.equal(components(cells).length,9)
for(const name of ['centre','clockwise','counter'])assert(report.routes.find(r=>r.name===name).blocks>0)
const centerRoutes=routes([0,0])
report.diamondToCentre=centerRoutes([side,-side])
write(join(work,process.env.ASTERFALL_DESIGN==='play'?'routes-play.json':'routes.json'),report)
console.table(report.routes.slice(0,10).map(({name,blocks,steps})=>[name,blocks,steps]))
console.log('middle to shoal',report.diamondToCentre.blocks,report.diamondToCentre.steps,'first sight',report.sight[0])
