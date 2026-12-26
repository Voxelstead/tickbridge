// Independent design fixture shared by offline rendering and the live lab.
// One retained gate, four orientations, a domed platform and a branching
// canopy. The only geometry supplied to the server is mc_model's own input.
import assert from 'node:assert/strict'
const box=(block,from,to=from,extra)=>({block,from,to,...extra})
const arc=(block,from,via,to,radii,extra)=>box(block,from,to,{shape:'sweep',via,radii,...extra})
const gate=[
  box('polished_tuff',[0,0,1],[16,1,7]),
  box('tuff_bricks',[1,2,1],[15,2,7]),
  box('smooth_sandstone',[2,3,1],[14,3,7]),
  box('dark_oak_planks',[6,3,0],[10,3,10]),
  ...[1,13].flatMap(x=>[
    box('cut_sandstone',[x,3,3],[x+2,4,5]),
    box('stripped_spruce_log',[x+1,5,4],[x+1,12,4]),
    box('waxed_weathered_cut_copper',[x,11,3],[x+2,11,5]),
    box('chiseled_sandstone',[x,6,3],[x+2,6,5]),
    box('ochre_froglight',[x+1,5,3]),
    box('sandstone_stairs[facing=south]',[x+1,4,2])
  ]),
  arc('smooth_sandstone',[2,7,4],[[2,14,4],[14,14,4]],[14,7,4],[1.35,0.7,1.35],{scale:[1,1,1.3]}),
  arc('waxed_oxidized_copper',[1,14,4],[[4,10,4],[12,10,4]],[15,14,4],[1,1.1,1],{scale:[1,0.85,2.5]}),
  box('gold_block',[8,11,4],[8,13,4]),
  box('lantern[hanging=true]',[8,10,4]),
  ...[2,14].map(x=>box('cut_sandstone',[x,1,6],[x,2,10]))
]
const bark='dark_oak_wood'
const blossom=['pink_wool','cherry_leaves[persistent=true]','white_wool']
const clump=(x,y,z,r,h,seed)=>box(blossom,[x-r,y-h,z-r],[x+r,y+h,z+r],
  {shape:'ellipsoid',patch:{seed,size:4},only:['air']})
const branches=[
  [7,21,17,5,2], [15,25,11,5,2], [25,27,19,6,2], [35,21,15,5,2],
  [36,18,26,4,2], [27,23,33,6,2], [15,20,33,5,2], [10,16,25,4,2]
]
const garden=[
  box(['deepslate_bricks','tuff_bricks','stone_bricks'],[5,0,5],[39,2,39],{shape:'cylinder'}),
  box('cut_sandstone',[6,3,6],[38,3,38],{shape:'cylinder'}),
  box('waxed_oxidized_cut_copper',[10,3,10],[34,3,34],{shape:'cylinder'}),
  box('smooth_sandstone',[11,3,11],[33,3,33],{shape:'cylinder'}),
  box(['moss_block','green_terracotta','moss_block'],[14,3,14],[30,4,30],{shape:'cylinder',patch:{seed:823,size:6}}),
  arc(bark,[22,4,22],[[15,10,25],[27,14,20]],[24,24,21],[3.4,2.7,1.4,0.7]),
  ...branches.flatMap(([x,y,z])=>[
    arc(bark,[22,5,22],[[22,11,22],[x,y-8,z]],[x,y,z],[1.7,1,0.5]),
    arc('spruce_wood',[22,6,22],[[22,4,22]],
      [Math.round((x+44)/3),4,Math.round((z+44)/3)],[1.2,0.45]),
    box('ochre_froglight',[x,y-1,z],[x,y-1,z],{only:[bark]})
  ]),
  ...branches.map(([x,y,z,r,h],i)=>clump(x,y,z,r,h,i+21))
]
export async function design(call,player,origin=[0,0,0]){
  const model=args=>call('model',{player,summary:true,keep:true,...args})
  const shot=dx=>({eye:[8.5+dx,5.62,-10.5],focus:[8.5,9,4.5],fov:66})
  const marks={foot:[8,0,0],entry:[8,4,0],sign:[[8,11,4],[8,13,4]],lamp:[8,10,4],
    left:[[0,5,0],[6,15,7]],right:[[10,5,0],[16,15,7]],
    west:shot(-6),front:shot(0),east:shot(6)}
  const part=await model({pieces:gate,size:[17,16,11],marks})
  const stamps=[0,90,180,270].map(rotate=>({ref:part.ref,pivot:'foot',as:'nesw'[rotate/90],rotate,
    at:[[22,0,0],[44,0,22],[22,0,44],[0,0,22]][rotate/90],
    replace:rotate===180?[['gold_block','diamond_block']]:[]}))
  const base=await model({origin,size:[45,31,45],stamps,pieces:garden})
  const template={ref:base.ref,at:origin}
  const variant=await model({template,pieces:[
    box('waxed_weathered_copper',[0,10,0],[44,15,44],{only:['waxed_oxidized_copper']}),
    box('pearlescent_froglight',[0,4,0],[44,27,44],{only:['ochre_froglight']})
  ]})
  return {part,base,variant,template}
}

// Discover the nearest gold emblem and the material obscuring it from three
// approaches. These are measurements of one fixed projection, not pixels
// from a Minecraft client. Deliberately leave the edit size unknown until
// after inspection, then render three small candidates in their surroundings.
export async function inspectGate(call,player,base,live=false,marksFrom=base.ref){
  const found=await call('survey',{player,ref:base.ref,find:'gold_block'})
  assert.equal(found.unknown,0)
  const north=Math.min(...found.matches.map(p=>p[2]))
  const sign=found.matches.filter(p=>p[2]===north).sort((a,b)=>a[1]-b[1])
  const [x,y,z]=sign[0]
  assert.equal(sign.length,3)
  const shots=[-6,0,6].map(dx=>({eye:[x+dx+.5,y-5.38,z-14.5],focus:[x+.5,y-2,z+.5],fov:66}))
  const lamp=[x,y-1,z]
  const coverage=[[sign[0],sign.at(-1)],[lamp,lamp],[[x-8,y-6,z-4],[x-2,y+4,z+3]],[[x+2,y-6,z-4],[x+8,y+4,z+3]]]
  const camera={player,mode:'camera',shots,coverage,width:192}
  const named={player,mode:'camera',marksFrom,shots:['n.west','n.front','n.east'],
    coverage:['n.sign','n.lamp','n.left','n.right'],width:192}
  const trim='waxed_oxidized_cut_copper_slab[type=top]'
  const before=await call('view',{...named,ref:base.ref,blockers:2,uncover:{max:6,variants:[trim]}})
  const manual=await call('view',{...camera,ref:base.ref,blockers:2})
  assert.deepEqual(before.render.shots,manual.render.shots)
  const eyes=before.render.shots
  const hits=eyes.map(s=>s.areas[0].blockers[0])
  const [origin,material]=hits[0]
  for(const [i,[at,state,count]] of hits.entries()){
    assert.equal(state,material)
    assert(count>eyes[i].areas[0].pixels)
    assert.deepEqual(at,[origin[0]+i,origin[1],origin[2]])
  }
  const suggestion=before.render.uncover
  assert.equal(suggestion.omittedPixels+suggestion.unknown,0)
  const predicted=suggestion.cells.map(([[a,b,c],block])=>{
    assert.equal(block,material)
    assert.equal(b,origin[1])
    return [a-origin[0],c-origin[2]]
  })
  assert.deepEqual(predicted,[[0,0],[1,0],[2,0],[0,1],[1,1],[2,1]])
  const visible=rows=>rows.reduce((n,r)=>n+r.areas[0].pixels,0)
  const scores=[]
  let best
  // A different profile can have a different optimal set. Check the
  // obvious rectangle and the proposed six cells independently.
  const variant=suggestion.variants[0]
  assert.equal(variant.cells.length,6)
  assert(!variant.sameCells)
  for(const [depth,block,selected] of [[1,'air'],[2,trim],[3,trim,variant.cells],[2,'air']]){
    const size=[3,1,depth]
    const pieces=selected?selected.map(([p,old])=>({from:p.map((v,k)=>v-origin[k]),block,...live&&{only:[old]}})):
      [{from:[0,0,0],to:[2,0,depth-1],block,...live&&{only:[material]}}]
    const plan=await call('model',{player,live,summary:true,origin,size,pieces})
    assert.equal(plan.plan.targeted,selected?.length??3*depth)
    const scene=[{ref:base.ref},{ref:plan.ref,overlay:true}]
    const report=await call('view',{...named,scene,before:base.ref})
    assert.equal(report.source,live?'mixed':'simulation')
    const rows=report.render.shots
    const safe=rows.every((r,i)=>!r.delta.uncertain&&r.areas.every((a,j)=>
      !a.delta.lost&&!a.delta.replaced&&a.pixels===eyes[i].areas[j].pixels+a.delta.gained))
    const pixels=visible(rows)
    if(selected){
      assert.deepEqual(rows.map(s=>s.areas[0].delta.gained),variant.gain)
      assert(pixels>scores.at(-1)[3]&&safe)
    }
    scores.push([block,depth,safe,pixels])
    if(safe&&pixels>(best?.pixels??visible(eyes)))best={plan,report,pixels}
  }
  assert(best?.pixels>2*visible(eyes),JSON.stringify(scores))
  assert.equal(best.plan.plan.targeted,6)
  assert.deepEqual(best.report.render.shots.map(s=>s.areas[0].delta.gained),suggestion.gain)
  assert.deepEqual(best.report.size,base.size)
  assert.equal(best.report.unknown,0)
  console.log('PASS gate',visible(eyes),'visible before, candidates',JSON.stringify(scores))
  return {...best,before,camera,named}
}

// Apply a single discovered repair to previously unlabelled architecture.
// Inspect the result from all four approaches and preserve the custom crest.
export async function adaptGates(call,player,base,marksFrom,carving){
  const found=await call('survey',{player,ref:base.ref,find:'gold_block'})
  const [x,y,z]=found.matches.sort((a,b)=>a[2]-b[2]||a[1]-b[1])[0]
  const origin=[x-7,y-7,z-2],size=[15,12,6]
  const model=args=>call('model',{player,summary:true,...args})
  const from=await model({extract:{ref:base.ref},origin,size})
  const errors=3
  const parts=await call('survey',{player,ref:base.ref,pattern:{ref:from.ref,errors}})
  assert.equal(parts.targets,244)
  assert.deepEqual(parts.different,[0,0,0,3])
  assert.deepEqual(parts.poses.map(o=>o.rotate??0),[0,270,90,180])
  const local=carving.origin.map((v,i)=>v-origin[i])
  const to=await model({size,pieces:[
    {block:'air',from:local,to:local.map((v,i)=>v+carving.size[i]-1)},
    {block:'emerald_block',from:[7,7,2],to:[7,9,2]},
    ...[1,13].map(x=>({block:'quartz_stairs[facing=south]',from:[x,0,0]}))
  ]})
  const fit=await model({ref:base.ref,refit:{from:from.ref,to:to.ref,poses:parts.poses,errors}})
  assert.deepEqual([fit.refit.changed,fit.refit.preserved,fit.refit.already],[41,3,0])
  assert.deepEqual(fit.refit.samples.map(a=>a.slice(1)),Array(3).fill(['diamond_block','emerald_block']))
  const directions=[...'nesw']
  const camera={player,ref:fit.ref,mode:'camera',marksFrom,before:base.ref,width:192,
    shots:directions.map(n=>n+'.front'),coverage:directions.map(n=>n+'.sign')}
  const report=await call('view',camera)
  const visible=report.render.shots.map((s,i)=>s.areas[i].pixels)
  assert.deepEqual(visible,[290,290,290,290])
  assert(report.render.shots.every(s=>s.delta.uncertain===0))
  return {fit,camera,visible}
}
