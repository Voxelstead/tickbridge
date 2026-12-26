// A curved pavilion. Geometry is authored through the public MCP, with no
// schematics or external voxelizer. All dimensions below are local cells.
const timber='stripped_dark_oak_log'
const gold='gold_block'
const white='smooth_sandstone'
const light='ochre_froglight'
const jade='waxed_oxidized_copper'
const rim='dark_prismarine'
const size=[47,29,47]
const box=(block,from,to=from,args)=>({from,to,block,...args})
const arc=(block,from,via,to,radii=[0])=>box(block,from,to,{shape:'sweep',via,radii})
const patch=(seed,size,spread)=>({seed,size,spread})

// A flared eave with matching corner profiles. A raised seam and a
// contrasting drip edge follow the same pair of boundary curves.
const eave=[
  [[8,21,8],[16,15,8],[30,15,8],[38,21,8]],
  [[12,13,12],[18,14,12],[28,14,12],[34,13,12]],
  [[15,16,15],[19,17,15],[27,17,15],[31,16,15]],
  [[21,22,21],[22,22,21],[24,22,21],[25,22,21]]
]
const columns=[13,19,27]
const wing=[
  box('cut_sandstone',[12,7,12],[33,7,14]),
  ...columns.flatMap(x=>[
    box('cut_sandstone',[x-1,8,12],[x+1,8,14]),
    box('chiseled_sandstone',[x,9,13]),
    box('red_terracotta',[x,10,13],[x,15,13]),
    box(gold,[x,10,13]),
    box('dark_oak_planks',[x-1,14,12],[x+1,14,14]),
    box('waxed_cut_copper',[x,14,12]),
    box('mangrove_planks',[x,15,10],[x,15,15]),
    box(timber+'[axis=z]',[x,16,9],[x,16,16])
  ]),
  box('mangrove_planks',[13,14,13],[33,15,13]),
  box(timber+'[axis=x]',[11,16,11],[35,16,11]),
  arc(white,[19,10,12],[[19,16,12],[27,16,12]],[27,10,12]),
  ...[16,30].flatMap(x=>[
    box('waxed_cut_copper',[x,12,11],[x,15,11]),
    box(light,[x,12,11],[x,13,11]),
    box('mangrove_planks',[x,11,11]),
    box('red_wool',[x,10,11])
  ]),
  {shape:'sheet',net:eave,block:[rim,'warped_planks',jade,'waxed_weathered_copper',jade],axis:'z',patch:patch(11,4,.63)},
  arc(rim,eave[0][0],eave[0].slice(1,3),eave[0][3],[1,.55,1]),
  arc('waxed_exposed_copper',eave[0][0],[eave[1][0],eave[2][0]],eave[3][0],[.85,.7,.9]),
  arc(gold,[8,21,8],[[7,21,7]],[6,23,6]),
  box(light,[8,19,8]),
  box('waxed_copper_block',[8,18,8]),
  // Lantern bollards and corner planting.
  box('cut_sandstone',[17,7,5],[29,7,13]),
  box('smooth_sandstone',[20,7,4],[26,7,13]),
  ...[20,26].flatMap(x=>[
    box(rim,[x,7,4],[x,7,12]),box(gold,[x,7,7]),box(gold,[x,7,11])
  ]),
  box('red_terracotta',[22,7,5],[24,7,12]),
  box('red_wool',[23,7,5],[23,7,13]),
  box(gold,[23,7,6]),
  box('mangrove_planks',[14,8,9],[17,8,9]),
  box('cut_sandstone_slab[type=top]',[14,9,9],[17,9,9]),
  box('mangrove_planks',[29,8,9],[32,8,9]),
  box('cut_sandstone_slab[type=top]',[29,9,9],[32,9,9]),
  box(rim,[17,7,6],[17,7,10]),box(rim,[29,7,6],[29,7,10]),
  ...[18,28].flatMap(x=>[
    box('tuff_bricks',[x,8,6],[x,9,6]),box(light,[x,10,6]),box(rim,[x,11,6])
  ]),
  box('moss_block',[10,7,10],[16,7,11]),
  box(['azalea_leaves[persistent=true]','flowering_azalea_leaves[persistent=true]'],
      [10,8,10],[16,9,11],{shape:'ellipsoid',patch:patch(7,3)})
]

const stone=['deepslate_bricks','cobbled_deepslate','tuff','cobblestone','andesite','stone']
const base=[
  box(stone,[2,1,2],[44,10,44],{shape:'ellipsoid',patch:patch(5,5,1.3)}),
  ...[[8,15],[14,34],[34,32],[31,12],[25,9]].map(([x,z])=>
    ({...arc('cobbled_deepslate',[x,0,z],[[x,5,z]],[23,4,23],[.5,3.8,5]),clip:true})),
  box('omit',[0,8,0],[46,12,46]),
  box(['green_terracotta','moss_block','moss_block'],[0,2,0],[46,7,46],
      {exposed:['up'],only:stone,patch:patch(102,4)}),
  box('tuff_bricks',[10,6,10],[36,6,36]),
  box(white,[11,7,11],[35,7,35]),
  box(rim,[15,7,15],[31,7,31],{shape:'cylinder'}),
  box('cut_sandstone',[16,7,16],[30,7,30],{shape:'cylinder'}),
  box(jade,[18,7,18],[28,7,28],{shape:'cylinder'}),
  box(rim,[19,7,19],[27,7,27],{shape:'cylinder'}),
  box('waxed_cut_copper',[20,7,20],[26,7,26],{shape:'cylinder'}),
  box(gold,[21,7,21],[25,7,25],{shape:'cylinder'}),
  box(light,[22,7,22],[24,7,24],{shape:'cylinder'})
]
const spire=[
  box(rim,[21,21,21],[25,22,25]),
  box(gold,[22,23,22],[24,23,24]),
  box(light,[22,24,22],[24,25,24]),
  box(rim,[21,26,21],[25,26,25],{shape:'cylinder'}),
  box(gold,[23,27,23],[23,28,23]),
  box('waxed_cut_copper',[23,18,23],[23,20,23]),
  box(light,[22,16,22],[24,18,24],{shape:'ellipsoid'}),
  box(gold,[23,15,23])
]

// Replace only weathered external faces. Air at the edge of a cropped
// capture is never implied. Surfaces are evaluated in the local frame.
export const patina=box('waxed_weathered_cut_copper',[0,14,0],[46,26,46],
  {only:[jade,'warped_planks'],exposed:['up','north','south','east','west']})

export async function pavilion(call,player,origin=[0,0,0]){
  const build=p=>call('model',{player,summary:true,size,keep:true,...p})
  const terrace=await build({pieces:base})
  const side=await build({pieces:wing,marks:{face:[[8,10,8],[38,22,16]],door:[23,8,13]}})
  const stamps=[{ref:terrace.ref,at:[0,0,0]},...[0,90,180,270].map(rotate=>({
    ref:side.ref,pivot:[23,0,23],at:[23,0,23],rotate,as:'nesw'[rotate/90]
  }))]
  const plan=await build({origin,stamps,pieces:spire,marks:{
    core:[23,8,23],approach:{eye:[33.5,13,-12],focus:[23.5,13.4,18],fov:67}
  }})
  return {plan,template:{ref:plan.ref,at:origin}}
}
