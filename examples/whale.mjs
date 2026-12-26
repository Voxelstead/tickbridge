// A 3D profile study. Width and depth follow bends in the spine.
// Use as the input to mc_model, supplying a configured player.
const outline=(block,rings,up=[0,1,0])=>({block,shape:'loft',rings,up})
const stroke=(block,from,via,to,radii)=>({block,from,via,to,radii,shape:'sweep'})
const area=(block,from,to,other)=>({block,from,to,...other})
const skin=['cyan_concrete','cyan_wool','cyan_concrete','dark_prismarine']
const blue='cyan_concrete',white='calcite',pale='white_concrete'
const ocean='prismarine',eye='black_concrete'
const spine=[
  [7,15,12,1.9,1.85],[11,14,13,4.9,4.25],[17,13,15,6.1,5.6],
  [23,11,17,5.9,5.3],[29,10,19,4.6,4.3],[34,10,20,3.35,3.2],
  [38,11,20,2.4,2.4],[42,13,19,1.8,1.9],[45,16,17,1.8,1.5]
]
export const whale={
  size:[53,27,42],summary:true,keep:true,
  pieces:[
    {...outline(skin,spine),patch:{size:4,seed:117,spread:1}},
    area(pale,[6,3,6],[32,11,25],{only:skin,exposed:['down','north','south','west']}),
    outline(white,[[8,14,12,1.7,.8],[12,12,13,3.9,1.2],[18,10,15,5,2.7],
      [25,8,18,4,2],[31,8,19,3.1,1.2],[37,10,20,1.5,.9]]),
    // Mottled back. Weights match a palette with 16 cyan entries.
    area([blue,'prismarine_bricks','sea_lantern'],
      [10,12,8],[39,19,23],{only:skin,exposed:['up'],patch:{size:1,seed:271,weights:[16,1,1]}}),
    // Swept mouth line and eyes
    ...[-1,1].flatMap(d=>[
      stroke('sculk',[7,15,12],[[8,14,12+5*d]],[16-d,12,15+6*d],[.55,.65,.3]),
      area(eye,[15-2*d,14,15+6*d],[16-2*d,14,15+6*d]),
      area('sea_lantern',[16-2*d,15,15+6*d],[16-2*d,15,15+6*d])
    ]),
    // Tail forks turn in different planes, with thin outer tips.
    outline([blue,ocean,pale],[[44,15,17,2,1],[46,17,13,2.8,1.3],[46,19,9,2,1],[43,22,6,.45,.5]]),
    outline([blue,ocean,pale],[[44,15,17,2,1],[48,16,19,3,1.2],[50,19,22,2,1],[50,23,25,.5,.5]]),
    // Dorsal and pectorals
    outline(blue,[[26,14,18,2,2],[29,17,18,1.6,.9],[32,18,18,.3,.4]],[0,0,1]),
    outline([blue,ocean,pale],[[18,12,10,2.4,1.3],[22,10,6,2.2,1.1],[28,6,3,1.6,1],[31,5,2,.6,.35]]),
    outline([blue,ocean,white],[[18,11,20,2.4,1.3],[20,8,25,2.4,1.1],[25,7,30,1.7,1],[30,6,32,.65,.5]])
  ],
  marks:{eye:[14,14,21],fluke:[[40,14,4],[52,24,28]],side:{eye:[-5,16,78],focus:[26,13,18],fov:51}}
}
