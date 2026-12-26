// Same four real stairs, both directions, no granted movement except goto
// after the fixed initial setup. Read server pose before and after each leg.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {work,read,write,player} from './mcp.mjs'
import {post,begin} from './lab.mjs'
import {rotate} from './canvas.mjs'
import {go,wait,ticks} from './match.mjs'
const [name='final',label='stairs',mode='candidate']=process.argv.slice(2)
for(const v of [name,label])assert(/^[a-z0-9_-]+$/i.test(v))
assert(['candidate','baseline'].includes(mode))
const {manifest}=read(join(work,name,'run.local.json'))
const m=await begin(label,manifest)
const {out,call,phase}=m
const report={mode,legs:[],passed:0}
const pose=async id=>(await call('snapshot',{player,include:['pose']},{save:'pose-'+id})).pose
const centre=([x,y,z])=>[x+.5,y,z+.5]
const match=(at,pt)=>Math.hypot(...at.map((v,i)=>v-pt[i]))<.04
async function leg(which,at,move){
  const [x,y,z]=at
  const step={which,at}
  const index=report.legs.length
  report.legs.push(step)
  step.from=(await pose('from-'+index)).server
  phase('route')
  const p=await call('path',{player,at,radius:0},{probe:true})
  step.route=p.error??'path'
  step.nodes=p.path
  step.expanded=p.expanded
  if(move&&p.ok){
    phase('motion')
    const result=await call('act',go(player,x,z,y),{save:'leg-'+index,probe:true})
    step.effect=result.effect?.status
    step.error=result.error
    await call('wait',wait(player,ticks(6)))
    const end=await pose('to-'+index)
    step.to=end.server
    step.ok=result.ok&&step.effect==='serverObserved'&&match(step.to,centre(at))
    if(!step.ok){
      await call('events',{player,kinds:['teleport','health','position'],limit:20},{save:'events-'+index})
    }
  }
  write(join(out,'audit.json'),report)
  console.log(which,at.toString(),step.route,step.effect??'',step.error??'',step.ok===undefined?'':step.ok)
  return step
}
try{
  phase('post')
  await call('act',post('stair'))
  await call('wait',wait(player,{op:'paper_position',at:[4.5,96,16.5],radius:.05}))
  await call('survey',{player,origin:[-20,93,-19],size:[40,12,42],waitMs:4500,limit:1})
  for(const index of [1,3,4,6]){
    const target=[4,96+index,index===6?8:16-index]
    const row=await leg('preview',target,false)
    if(mode==='baseline')assert.equal(row.route,index===6?'DESTINATION_OUT_OF_RANGE':'NO_KNOWN_PATH')
  }
  const metrics=async()=>(await call('observe',{player,fields:['metrics']})).metrics
  report.before=await metrics()
  for(let i=0;i<4;i++){
    const lo=rotate([4,96,16],i)
    const hi=rotate([4,102,8],i)
    if(i>0)assert((await leg('walk',lo,true)).ok)
    const up=await leg('up',hi,true)
    if(mode==='baseline'){
      assert.equal(up.route,'DESTINATION_OUT_OF_RANGE')
      continue
    }
    assert(up.ok)
    const down=await leg('down',lo,true)
    assert(down.ok)
    report.passed++
  }
  report.after=await metrics()
  report.corrections=report.after.corrections-report.before.corrections
  assert.equal(report.corrections,0)
  report.done=true
  console.log('PASS',report.passed,'stair pairs')
}finally{write(join(out,'audit.json'),report);await m.close()}
