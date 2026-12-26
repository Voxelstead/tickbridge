// Differential test of the walk view against independent, full camera
// frames. No conversion of a missing projection into a blocked sight line.
import assert from 'node:assert/strict'
export async function approach(call,player){
  const origin=[-13,60,47],size=[27,7,15]
  const model=args=>call('model',{player,summary:true,...args})
  const view=async (args,err)=>(await call('view',{player,mode:'camera',...args},err)).render
  const road={from:[0,0,0],to:[26,0,1],block:'tuff'}
  const beacon={from:[13,2,13],block:'ochre_froglight'}
  const pillars=height=>[10,16].map(x=>({from:[x,0,7],to:[x,height,7],block:'bricks'}))
  const marks={west:[1,1,1],east:[25,1,1],lamp:beacon.from}
  const wall=async h=>model({origin,size,marks,pieces:[road,beacon,...pillars(h)]})
  const before=await wall(4),after=await wall(1)
  const crossing={from:'west',to:'east',lookAt:'lamp'}
  const fixed={width:159,coverage:['lamp'],fov:67}
  const tracked=await view({ref:before.ref,walk:crossing,...fixed})
  assert.equal(tracked.walk.frames,25)
  assert(tracked.walk.hidden>0&&tracked.walk.spans.length===3)
  assert(tracked.walk.sampledPixels<159*89*25/10)
  // Solve the entire walk. Check the recommendation in a new draft.
  assert(!tracked.shots&&!tracked.walk.shots)
  const {uncover}=await view({ref:before.ref,walk:crossing,...fixed,uncover:{max:8}})
  assert.equal(uncover.per,'waypoint')
  assert.equal(uncover.gain.length,25)
  assert.equal(uncover.cells.length,2)
  assert.equal(uncover.omittedPixels+uncover.excluded+uncover.unknown,0)
  const edits=uncover.cells.map(([at,state])=>{
    assert.equal(state,'bricks')
    return {from:at.map((v,k)=>v-origin[k]),block:'air'}
  })
  const alternative=await model({origin,size,marks,pieces:[road,beacon,...pillars(4),...edits]})
  const restored=await view({ref:alternative.ref,walk:crossing,before:before.ref,...fixed})
  assert.equal(restored.walk.delta.gained,uncover.gain.reduce((x,y)=>x+y))
  assert.equal(restored.walk.visible,25)
  const one=await view({ref:before.ref,walk:crossing,...fixed,uncover:{max:1}})
  assert.equal(one.uncover.cells.length,1)
  assert(one.uncover.gain.reduce((x,y)=>x+y)<restored.walk.delta.gained)
  const args={...fixed,ref:after.ref,before:before.ref,image:true}
  const improved=await view({...args,walk:crossing})
  assert.equal(improved.walk.visible,25)
  assert(improved.walk.delta.gained>0&&improved.walk.delta.lost===0)
  assert.equal(improved.walk.pixels-tracked.walk.pixels,improved.walk.delta.gained)
  const onward=await view({...args,walk:{from:marks.west.map((v,k)=>v+origin[k]),to:'east'}})
  assert.equal(onward.walk.heading,'level')
  assert(onward.walk.noProjection>0)

  const path=await call('path',{player,ref:after.ref,from:'west',at:'east'})
  const pose=([x,y,z])=>[x+.5,y+Math.fround(1.62),z+.5]
  const eyes=[path.from,...path.path].map(pose)
  const refocus=(i,track)=>track?[.5,62.5,60.5]:eyes[i].map((v,k)=>k===0?v+1:v)
  const zero={gained:0,lost:0,replaced:0,uncertain:0}
  for(const [walk,report] of [[crossing,improved],[{from:'west',to:'east'},onward]]){
    const shots=eyes.map((eye,i)=>({eye,focus:refocus(i,!!walk.lookAt),fov:fixed.fov}))
    const rows=[]
    for(let i=0;i<shots.length;i+=8){
      const full=await view({...args,occlusion:true,shots:shots.slice(i,i+8)})
      rows.push(...full.shots)
    }
    const proof=report.walk
    assert.deepEqual(proof.shots,proof.indices.map(i=>shots[i]))
    assert.deepEqual(report.shots,proof.indices.map(i=>rows[i]))
    assert.equal(proof.ticks,path.ticks)
    const sum=fn=>rows.reduce((n,r)=>n+fn(r.areas[0]),0)
    assert.equal(sum(a=>a.pixels),proof.pixels)
    assert.equal(sum(a=>a.blocked),proof.blockedPixels)
    assert.equal(proof.visible,sum(a=>Number(a.pixels>0)))
    for(const key of Object.keys(zero))assert.equal(proof.delta[key],sum(a=>a.delta[key]))
  }

  const strip=await model({origin,size:[27,7,2],pieces:[road]})
  const light=await model({origin:[0,62,60],size:[1,1,1],pieces:[{...beacon,from:[0,0,0]}]})
  const layers=[{ref:strip.ref},{ref:light.ref}]
  const base={...fixed,walk:crossing,marksFrom:before.ref}
  const gap=await view({...base,scene:layers})
  assert.equal(gap.walk.uncertain,25)
  assert.equal(gap.walk.visible+gap.walk.hidden,0)
  assert(gap.walk.unknownPixels>0)
  const assumed=await call('survey',{player,scene:layers,assumeAir:true,format:'brief'})
  await view({...base,ref:assumed.ref},'ASSUMED_LAYER')
  await view({...args,walk:crossing,coverage:[]},'ONE_TARGET_REQUIRED')
  await view({...args,walk:crossing,extract:{}},'INVALID_WALK')
  await view({...args,walk:crossing,shots:improved.walk.shots},'INVALID_WALK')
  await view({...args,walk:{...crossing,from:'east'}},'WALK_LENGTH')
  await view({...args,walk:{...crossing,to:[0,60,69]}},'DESTINATION_OUT_OF_RANGE')
  const blocked=await model({origin,size,marks,pieces:[road,beacon,{block:'tuff',from:marks.east}]})
  const error=await call('view',{player,mode:'camera',ref:blocked.ref,walk:crossing,...fixed},'NO_KNOWN_PATH')
  assert.equal(error.source,'simulation')
  return {frames:25,visible:[tracked.walk.visible,improved.walk.visible],blind:tracked.walk.hidden,
    sampled:improved.walk.sampledPixels,gained:improved.walk.delta.gained}
}
