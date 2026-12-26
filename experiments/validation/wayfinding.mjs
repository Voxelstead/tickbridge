// A deliberately temporary refit in a fresh test world. Removing the
// most visible blockers damages the floor. Try a lower profile instead
// and verify its projection, full crop and actual traversability.
import assert from 'node:assert/strict'
import {post} from '../asterfall/lab.mjs'
import {wait,ticks} from '../asterfall/match.mjs'

const feet=([x,y,z])=>[x+.5,y,z+.5]
export async function wayfinding(m,commit){
  const {call,phase,crew:[player,reader]}=m
  phase('arrival')
  const home=[42,96,-42]
  const pos=at=>({op:'paper_position',at:feet(at),radius:.08})
  await call('scenario',{steps:[post('koi0',reader),post('gem',player),wait(player,pos(home))]})
  phase('sightline')
  const bounds={origin:[18,90,-64],size:[34,34,32]}
  const survey=player=>call('survey',{player,...bounds,format:'brief',waitMs:9500})
  const base=await survey(player)
  assert.equal(base.unknown,0)
  const target=[42,95,-42]
  const camera={mode:'camera',eye:[18.5,97.62,-62.5],focus:[42.5,103,-41.5],fov:82,width:512,
    coverage:[[target,target],[[36,96,-48],[48,120,-36]]]}
  const allowed=['dark_prismarine_slab[type=top]','dark_prismarine_slab[type=bottom]']
  const before=await call('view',{player,...camera,ref:base.ref,uncover:{max:4,variants:allowed}})
  const {cells,gain,omittedPixels,unknown}=before.render.uncover
  assert.equal(omittedPixels+unknown,0)
  assert.equal(cells.length,4)
  const original=before.render.coverage.areas.map(a=>a.pixels)
  assert.equal(original[0],2)
  const origin=target.map((_,k)=>Math.min(...cells.map(([p])=>p[k])))
  const size=origin.map((v,k)=>Math.max(...cells.map(([p])=>p[k]))+1-v)
  const stance=dy=>cells.map(([[x,y,z]])=>[x,y+dy,z])
  const routes=async(ref,dy)=>(await call('path',{player,ref,from:home,at:stance(dy)})).paths
  assert((await routes(base.ref,1)).every(p=>p.ok))
  async function simulate(block,step){
    const pieces=cells.map(([p,expected])=>({from:p.map((v,i)=>v-origin[i]),only:[expected],block}))
    const plan=await call('model',{player,live:true,origin,size,pieces,summary:true})
    assert.equal(plan.plan.targeted,cells.length)
    const scene=[{ref:base.ref},{ref:plan.ref,overlay:true}]
    const result=await call('view',{player,...camera,scene,before:base.ref})
    const [goal,crest]=result.render.coverage.areas
    assert.deepEqual(gain,[goal.delta.gained])
    assert.equal(goal.delta.lost+goal.delta.uncertain+goal.delta.replaced,0)
    assert.equal(crest.delta.lost+crest.delta.uncertain+crest.delta.replaced,0)
    return {plan,result,visible:[goal.pixels,crest.pixels],paths:await routes(result.ref,step)}
  }
  const holes=await simulate('air',1)
  assert(holes.paths.every(p=>!p.ok&&p.reason==='support'))
  const winner=before.render.uncover.variants.find(t=>t.sameCells&&t.gain[0]===gain[0])
  assert(winner?.block.includes('type=bottom'))
  const best=await simulate(winner.block,.5)
  assert(best.paths.every(p=>p.ok))
  assert.deepEqual(best.visible,holes.visible)
  assert.equal(best.visible[0],19)
  phase('refit')
  const done=await commit(best.plan,'revise',best.plan.plan.deltaSha256,true)
  assert.equal(done.changed,4)
  const proof=await call('snapshot',{player,include:['states'],blocks:cells.map(([at])=>at)})
  assert(proof.blocks.every(b=>b.matches&&b.server.includes('dark_prismarine_slab[type=bottom')))
  const confirm=async(expected,counts)=>{
    for(const name of [player,reader]){
      const v=await call('compare',{player,reader:name,ref:expected.ref,limit:1,waitMs:9500})
      assert(v.equal&&v.unknown===0&&v.compared===34*34*32)
      const sight=await call('view',{...camera,player:name,ref:v.against})
      assert.deepEqual(sight.render.coverage.areas.map(a=>a.pixels),counts)
    }
  }
  await confirm(best.result,best.visible)
  phase('traverse')
  const sync=async()=>(await call('observe',{player,fields:['sync']})).sync
  const baseline=await sync()
  const checkpoints=stance(.5).concat([home])
  const steps=checkpoints.map(at=>({player,action:{op:'goto',at,radius:0},expect:pos(at),timeoutMs:6500}))
  const trip=await call('scenario',{steps:[...steps,wait(player,ticks(6))]})
  assert.deepEqual(trip.steps.slice(0,-1),checkpoints.map(()=>'serverObserved'))
  assert.equal((await sync()).corrections,baseline.corrections)
  phase('restore')
  const undo=await call('construct',{player,op:'undo',ref:best.plan.ref,strict:true})
  assert.equal(undo.changed,4)
  assert.equal(undo.effect.status,'serverObserved')
  await confirm(base,original)
  const report={original,predicted:gain,visible:best.visible,blocked:holes.paths.length,walked:steps.length,
    changed:done.changed,restored:undo.changed}
  console.log('PASS wayfinding',JSON.stringify(report))
  return report
}
