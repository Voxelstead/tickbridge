// Headland. A complete, detached model built by a normal MCP client.
// Coordinates are local. The recipe sends control sections and placements,
// never a voxel array. See test/native-design.mjs for an executable example.
const box=(block,from,to=from,extra)=>({block,from,to,...extra})
const line=(block,from,to)=>box(block,from,to,{shape:'line',connected:true})
const loft=(block,rings,extra)=>({shape:'loft',block,rings,...extra})
const stone='stone_bricks',dark='deepslate_bricks',wood='spruce_planks',log='stripped_dark_oak_log'
const copper='waxed_oxidized_cut_copper',teal='dark_prismarine',brass='waxed_exposed_copper'
const white='smooth_quartz',red='red_concrete',glass='glass',lamp='ochre_froglight'
const coast=['blackstone','deepslate','cobbled_deepslate','tuff','cobblestone','andesite','stone','tuff']
const weather=(seed,size,erode,spread=1.2)=>({patch:{seed,size,erode,spread}})

// These ribs intersect the core. Their centres, slope and two horizontal
// radii can change independently. A later pass coats just the exposed turf.
const stacks=[
  [7,10,6,16,5.6,4.4], [6,17,8,17,4.1,5.1], [10,23,3,16,4.6,4.5],
  [17,24,7,15,4.8,4.2], [22,24,8,16,4.6,4.9], [28,19,4,16,5.8,4.8],
  [28,12,8,16,4.6,4.7], [25,7,5,16,6.1,4.5], [14,6,4,17,5.8,5.1]
]
const promontory=[
  loft(coast,[[16,0,14,1.3,1],[16,5,13,6,5],[17,10,15,11,9],[17,14,15,14,12],
    [17,16,15,14,12]],weather(72,4,2.4)),
  ...stacks.map(([x,z,a,b,u,v],i)=>{
    const dx=Math.sign(16-x),dz=Math.sign(15-z)
    return loft(coast,[[x+2*dx,a,z+2*dz,1.2,1.1],[x+dx,a+3,z+dz,u*.63,v*.72],
      [x,b-2,z,u,v],[x,b,z,u*.92,v*.9]],weather(171+i,4,1.8))
  }),
  box(['moss_block','green_terracotta','moss_block'],[0,14,0],[34,17,33],
    {only:coast,exposed:['up'],patch:{size:4,seed:14}}),
  box('moss_block',[10,15,9],[27,16,21]),
  box('moss_block',[10,16,20],[22,16,24]),
  // Salt-resistant drapes follow the broken edge, with several roots
  // reaching down into the underside of the overhang.
  ...[[7,9,23],[5,11,15],[12,9,26],[22,10,26],[28,10,21],[29,8,7],[8,8,6]].flatMap(([x,y,z],i)=>{
    const dx=Math.sign(16-x),dz=Math.sign(15-z)
    return [
      {shape:'sweep',from:[x+dx*2,16,z+dz*2],via:[[x-dx,14,z-dz]],to:[x,y,z],
        block:'mossy_cobblestone',radii:[1.6,1,.6]},
      loft(['moss_block','azalea_leaves[persistent=true]','moss_block'],
        [[x,y+3,z,1.3,1],[x,15,z,2,1.6],[x+dx,16,z+dz,2.4,1.7]],weather(17+i,2,1))
    ]
  }),
  // Dressed quay, capstones, moorings and diagonal braces.
  box(stone,[12,15,22],[16,16,27]),
  box(wood,[12,16,27],[16,16,34]),
  ...[12,16].flatMap(x=>[
    box(log+'[axis=z]',[x,15,26],[x,15,34]),
    line(log,[x,10,23],[x,15,30]),
    ...[27,33].flatMap(z=>[box(log,[x,13,z],[x,17,z]),box(brass,[x,17,z]),box(lamp,[x,18,z])])
  ]),
  box('smooth_sandstone',[13,16,16],[15,16,26]),
  box('smooth_sandstone',[15,16,20],[25,16,22]),
  ...[13,15].map(x=>box('cut_sandstone',[x,16,18],[x,16,26]))
]

// A salt-worn keeper's cottage, built once in its own frame.
const cottage=[
  box(stone,[1,0,1],[9,1,9]),
  box('smooth_sandstone',[1,2,1],[9,5,9]),
  ...[1,9].flatMap(x=>[1,5,9].map(z=>box(log,[x,1,z],[x,6,z]))),
  ...[1,9].flatMap(x=>[3,7].map(z=>box(lamp,[x,3,z-1],[x,4,z]))),
  box(log+'[axis=x]',[1,5,9],[9,5,9]),
  ...[3,7].flatMap(x=>[box(lamp,[x,3,9],[x,4,9]),box('dark_oak_slab[type=top]',[x-1,2,10],[x+1,2,10])]),
  box('omit',[2,1,2],[8,4,8]),box('omit',[5,1,9],[5,3,9]),
  box(wood,[2,0,2],[8,0,8]),box('bricks',[7,1,3],[8,4,4]),
  box(log+'[axis=x]',[2,4,5],[8,4,5]),box(lamp,[5,4,5]),
  ...[4,6].map(x=>box(log,[x,1,9],[x,4,9])),
  box('gold_block',[5,4,9]),
  ...[0,1,2,3,4].flatMap(i=>[
    box(wood,[i+1,5+i,1],[9-i,5+i,9]),
    ...[i,10-i].flatMap(x=>{
      const face=x<5?'east':'west'
      return [
        box('waxed_weathered_cut_copper_stairs[facing='+face+']',[x,5+i,0],[x,5+i,10]),
        ...[0,10].map(z=>box('dark_prismarine_stairs[facing='+face+']',[x,5+i,z]))
      ]
    })
  ]),
  box(teal,[5,10,0],[5,10,10]),
  box('waxed_exposed_cut_copper_slab',[5,11,0],[5,11,10]),
  box(log,[5,6,9],[5,8,9]),box(lamp,[5,7,9]),
  box('bricks',[7,7,3],[8,11,4]),box(dark,[7,12,3],[8,12,4])
]

const spruce='spruce_leaves[persistent=true]'
const fir=[
  box('spruce_log',[4,0,4],[4,12,4]),
  ...[2,5,8,10].map((y,i)=>{
    const r=4-.65*i
    return loft(spruce,[[4,y,4,r,r],[4,y+1,4,r,r],[4,y+4,4,1,1]],
      {only:['air'],patch:{size:2,seed:42+i,erode:1.55}})
  }),
  box(spruce,[4,13,4],[4,15,4])
]

// Paint stripes over the tapered shell. The cap is another loft. The
// gallery is a thin annulus with its centre deliberately left unselected.
// The stair turns on a proper landing. One turn climbs twelve blocks.
// The last tread meets the narrow opening in the lantern gallery.
const helix=[
  [13,15,'west'],[12,15],[12,14,'north'],[12,13,'north'],
  [12,12,'north'],[12,11],[13,11,'east'],[14,11,'east'],
  [15,11,'east'],[16,11],[16,12,'south'],[16,13,'south'],
  [16,14,'south'],[16,15],[15,15,'west'],[14,15,'west']
]
function staircase(){
  const pieces=[
    box('omit',[12,17,11],[16,39,15]),
    box('omit',[14,17,16],[14,19,18]),
    box('omit',[15,40,15],[15,41,17]),
    box('omit',[16,40,13],[16,41,15]),
    box(log,[14,17,13],[14,39,13]),
    ...[19,25,31,37].map(y=>box(lamp,[14,y,13]))
  ]
  let y=16
  for(const [x,z,facing] of [...helix,...helix.slice(0,-1)]){
    if(facing)y++
    pieces.push(box(facing?'spruce_stairs[facing='+facing+']':wood,[x,y,z]))
  }
  return pieces
}

const radial=(block,rings)=>loft(block,rings.map(([y,r])=>[14,y,13,r,r]))
const tower=[
  radial(stone,[[16,5.75],[17,5.7],[19,5],[20,5]]),
  radial(white,[[20,5.2],[21,4.9],[29,4.45],[36,3.8],[38,4]]),
  ...[23,30,36].map((y,i)=>box(red,[8,y,7],[20,y+(i===2?1:2),19],{only:[white]})),
  radial(dark,[[37,4.3],[38,5.4],[39,6.1]]),
  radial(teal,[[40,6.1],[41,6.1]]),
  radial('omit',[[40,5.15],[41,6.1]]),
  radial(brass,[[40,3.7],[41,3.7]]),
  radial(glass,[[42,3.55],[45,3.55]]),
  radial(lamp,[[42,2],[45,2]]),
  ...[-1,1].flatMap(a=>[
    box(log,[14+3*a,41,13],[14+3*a,45,13]),
    box(log,[14,41,13+3*a],[14,45,13+3*a]),
    ...[-1,1].flatMap(b=>[
      box(brass,[14+2*a,41,13+2*b],[14+2*a,45,13+2*b]),
      box(teal,[14+4*a,38,13+4*b],[14+4*a,41,13+4*b]),
      box('waxed_exposed_cut_copper_slab',[14+4*a,42,13+4*b])
    ])
  ]),
  radial(teal,[[46,4.5],[47,4]]),
  radial(copper,[[47,4.05],[48,3.1],[50,1.05]]),
  box('gold_block',[14,50,13],[14,51,13]),box('waxed_lightning_rod',[14,52,13]),
  ...[1,-1].flatMap(d=>[
    ...[[21,5],[27,4],[33,4]].flatMap(([y,r])=>[
      box(lamp,[14,y,13+d*r],[14,y+1,13+d*r]),
      box(lamp,[14+d*r,y,13],[14+d*r,y+1,13]),
      box('dark_oak_slab[type=top]',[14,y-1,13+d*(r+1)]),
      box('dark_oak_slab[type=top]',[14+d*(r+1),y-1,13])
    ]),
    box('chiseled_stone_bricks',[14+2*d,17,18],[14+2*d,19,18]),
    box('dark_prismarine_slab',[14+2*d,20,18]),
    box(log,[14+d,17,18],[14+d,20,18])
  ]),
  box(teal,[13,20,18],[15,20,19]),
  box('waxed_oxidized_cut_copper_slab',[13,21,18],[15,21,18]),
  box('gold_block',[14,20,19]),...staircase()
]

export async function headland(call,player,origin=[0,0,0]) {
  const part=(size,pieces,marks)=>call('model',{player,size,pieces,marks,summary:true})
  const base=await part([35,53,35],promontory)
  const keeper=await part([11,13,11],cottage,{door:[5,1,10],hall:[5,1,5]})
  const tree=await part([9,16,9],fir,{root:[4,0,4]})
  const marks={jetty:[14,17,33],entrance:[14,17,19],landing:[14,29,15],gallery:[15,40,17],beacon:[[11,42,10],[17,45,16]],
    landfall:{eye:[14.5,18.62,33.5],focus:[14.5,29,13.5],fov:99},
    seaward:{eye:[58,27,73],focus:[17,25,15],fov:72},
    ledge:{eye:[-14,4,36],focus:[17,9,16],fov:72}}
  const stamps=[
    {ref:keeper.ref,at:[19,16,9],as:'keeper'},
    ...[[6,15,14],[10,14,7],[23,14,6],[8,13,22],[29,11,19]].map((at,i)=>
      ({ref:tree.ref,pivot:'root',at,rotate:90*(i%4)}))
  ]
  const plan=await call('model',{player,summary:true,template:{ref:base.ref,at:origin},
    stamps,pieces:tower,marks,keep:true})
  return {plan,template:{ref:plan.ref,at:origin}}
}
