// A deliberately asymmetric inset with an explicit aperture and a
// surrounding margin. Only authored cells constrain the search.
import assert from 'node:assert/strict'
export async function insets(call,player){
  const piece=(block,from,to=from)=>({block,from,to})
  const model=(query,e)=>call('model',{player,summary:true,...query},e)
  const survey=(query,e)=>call('survey',{player,...query},e)
  const size=[7,5,4]
  const pieces=[
    piece('mud_bricks',[1,0,1],[5,0,2]),
    piece('stone_bricks',[1,1,1],[1,3,1]),
    piece('oak_stairs[facing=west,shape=outer_left]',[3,1,1]),
    piece('polished_diorite',[5,1,2]),
    piece('air',[4,1,1])
  ]
  const from=(await model({size,pieces,keep:true})).ref
  const to=(await model({size,pieces:[
    piece('polished_basalt[axis=x]',[1,1,1]),
    piece('quartz_stairs[facing=south,shape=inner_right]',[3,1,1]),
    piece('air',[5,1,2]),piece('cut_copper',[2,1,2])
  ]})).ref
  const origin=[-42,71,-9]
  const poses=Array.from({length:8},(_,j)=>({
    at:[(j%4)*19+7,2,7+Math.floor(j/4)*24].map((k,i)=>k+origin[i]),
    ...j%4?{rotate:90*(j%4)}:{},...j>=4?{mirror:true}:{}
  }))
  const stamps=poses.map(o=>({ref:from,...o,at:o.at.map((k,i)=>k-origin[i])}))
  const base=await model({origin,size:[76,9,40],stamps,pieces:[
    piece('cobblestone',[7,3,7]), // unselected
    piece('gold_block',[8,3,8]), // different post
    piece('emerald_block',[9,3,9]), // new destination occupied
    piece('bricks',[11,3,8]) // filled aperture
  ],keep:true})
  const {ref}=base
  const pattern={ref:from,mirror:true}
  const exact=await survey({ref,pattern})
  assert.equal(exact.total,7)
  const any={...pattern,errors:2}
  const first=await survey({ref,pattern:any,limit:5})
  assert.equal(first.next,5)
  const second=await survey({ref,pattern:any,offset:first.next})
  // Sort by difference, then by the minimum YZX of the rotated box.
  assert.deepEqual([...first.poses,...second.poses],[3,2,1,5,6,4,7,0].map(i=>poses[i]))
  assert.equal(second.next,undefined)
  assert.deepEqual(second.different,[0,0,2])
  const refit={from,to,poses,errors:2}
  await model({ref,refit:{...refit,errors:1}},'INSTANCE_MISMATCH')
  await model({ref,refit:{...refit,poses:[...poses,poses[2]]}},'OVERLAPPING_INSTANCES')
  await model({ref,refit,live:true},'MODEL_SOURCE_CONFLICT')
  await model({ref,refit:{...refit,poses:[{at:origin,rotate:180}]}},'OUTSIDE_MODEL')
  await survey({ref,pattern:{...pattern,errors:8}},'PATTERN_LIMIT')
  const after=await model({ref,refit})
  assert.deepEqual([after.refit.changed,after.refit.preserved,after.refit.already],[30,2,0])
  assert.equal(after.scene.readOnly,true)
  const diff=await call('compare',{player,ref,against:after.ref,limit:2})
  assert.equal(diff.changed,30)
  const points=[[1,1,1],[2,1,2],[5,1,2],[4,1,1],[0,1,0]].map(p=>p.map((v,i)=>v+poses[0].at[i]))
  assert.deepEqual((await survey({ref:after.ref,points})).states,['gold_block','emerald_block','air','bricks','cobblestone'])
  const empty=await model({size:[1,1,1],pieces:[piece('air',[0,0,0])]})
  await survey({ref,pattern:{ref:empty.ref}},'PATTERN_LIMIT')
  const solid=await model({size:[4,2,4],pieces:[piece('quartz_block',[0,0,0],[3,1,3])]})
  const one=await model({size:[1,1,1],pieces:[piece('quartz_block',[0,0,0])]})
  const same={ref:one.ref,mirror:true}
  const dense=await survey({ref:solid.ref,pattern:same})
  assert.deepEqual([dense.total,dense.orientations],[32,1])
  const layers=[{ref:solid.ref},{ref:solid.ref,origin:[6,0,0]}]
  const cut=await survey({scene:layers,pattern:same})
  assert.deepEqual([cut.total,cut.unknown],[64,16])
  const blind=await survey({scene:layers,assumeAir:true,format:'brief'})
  await survey({ref:blind.ref,pattern:same},'ASSUMED_LAYER')
  await model({ref:cut.ref,refit:{from:one.ref,to:empty.ref,poses:[{at:[4,0,0]}]}},'UNKNOWN_UNDERLAY')
  return {orientations:first.orientations,known:diff.compared,changed:diff.changed,preserved:after.refit.preserved}
}
