// Real route and camera probes on the already constructed world.
import {join} from 'node:path'
import {work,write,read,player} from './mcp.mjs'
import {begin,post} from './lab.mjs'
import assert from 'node:assert/strict'
const [name='build',label='walk']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(name)&&/^[a-z0-9_-]+$/i.test(label))
const {manifest}=read(join(work,name,'run.local.json'))
const m=await begin(label,manifest)
const {call,out,phase}=m
const report={routes:[],movement:[],views:[],unloaded:[]}
const stations={
  gate:{box:[[-17,92,-86],[35,19,49]],targets:[[-3,96,-76],[3,96,-76],[0,96,-79],[0,96,-65],[0,96,-52],[18,96,-65],[-18,96,-65],[0,96,-27],[0,96,0]]},
  stair:{box:[[-20,93,-19],[40,31,42]],targets:[[4,102,8],[4,100,12],[4,99,13],[4,97,15],[0,96,0],[0,96,27]]},
  deck:{box:[[-20,91,-19],[40,32,42]],targets:[[4,96,16],[4,100,12],[0,102,-7]]},
  quay:{box:[[-7,88,-57],[15,51,80]],targets:[[0,96,-27],[0,96,-77]]},
  landing:{box:[[-11,92,-30],[23,47,51]],targets:[[0,96,0],[0,96,27],[0,96,18]]}
}
try{
  for(const [id,{box:[origin,size],targets}] of Object.entries(stations)){
    phase('pose')
    await call('act',post(id))
    const local=await call('survey',{player,origin,size,waitMs:4500,limit:1})
    const pos=(await call('snapshot',{player,include:['pose']})).pose
    const v=await call('view',{player,mode:'camera',ref:local.ref,width:512,pick:[.5,.5],fov:82},{image:id})
    report.views.push({id,origin,size,unknown:local.unknown,pose:pos.server,probe:v.render.probe})
    phase('route')
    for(const at of targets){
      const res=await call('path',{player,at,radius:0},{probe:true})
      report.routes.push({from:id,at,outcome:res.error??'path',waypoints:res.waypoints,expanded:res.expanded})
      console.log(id,at.join(','),res.error??'path')
    }
    if(id==='gate'||id==='landing'){
      phase('move')
      const at=id==='gate'?[0,96,-52]:[0,96,18]
      const r=await call('act',{player,action:{op:'goto',at,radius:0},expect:{op:'paper_position',at:[.5,96,at[2]+.5],radius:.31},timeoutMs:10000},{probe:true})
      const {pose}=await call('snapshot',{player,include:['pose']})
      report.movement.push({id,at,outcome:r.error??r.effect?.status,pose})
      console.log('goto',at,r.error??r.effect?.status,pose.server)
    }
  }
  phase('unknown')
  await call('act',post('gate'))
  const points=[[0,95,-79],[0,95,-64],[0,95,-27],[0,95,0],[0,95,27],[0,95,72]]
  const {states}=await call('survey',{player,points})
  report.unloaded=points.map((at,i)=>({at,state:states[i]}))
  const cut=await call('survey',{player,origin:[-6,92,-80],size:[13,35,102],waitMs:250})
  const image=await call('view',{player,ref:cut.ref,mode:'slice',x:0,width:512},{image:'cache'})
  report.longSection={known:cut.known,unknown:cut.unknown,timedOut:cut.timedOut}
  console.log(report.longSection)
}finally{write(join(out,'audit.json'),report);await m.close()}
