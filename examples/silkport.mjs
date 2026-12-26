// Silkport. Build a full scene from local components using only MCP calls.
// Y=14 is the promenade surface block. The four ports share one frame.
const jade='waxed_oxidized_cut_copper',peacock='dark_prismarine',brass='gold_block'
const brown='stripped_dark_oak_log',wood='spruce_planks',trim='waxed_exposed_cut_copper'
const pale='smooth_sandstone',shell='cut_sandstone',sand='chiseled_sandstone'
const light='ochre_froglight',ruby='red_terracotta',wine='red_nether_bricks'
const box=(block,from,to=from,extras)=>({block,from,to,...extras})
const curve=(block,from,via,to,radii=[.6])=>box(block,from,to,{shape:'sweep',via,radii})
const loft=(block,rings,props)=>({block,shape:'loft',rings,...props})
const radial=(block,r,...rows)=>loft(block,rows.map(([y,w])=>[r,y,r,w,w]))
const sheet=(block,...net)=>({shape:'sheet',net,block})
const paint=(seed,size,erode,spread=1)=>({patch:{size,seed,spread,erode}})
const spin=([x,y,z],i)=>i?spin([-z,y,x],i-1):[x,y,z]
const radialAt=(x,y,z,i,r=78)=>spin([x,y,z],i).map((v,k)=>k===1?v:r+v)
const names=['south','west','north','east']
export const departures=names.map(n=>n+'.berth')
export const dimensions=[157,45,157]

// A ribbed undercroft. Project small spurs out from the keel. The upper
// surface is painted only on stone that faces known open space.
const rock=['blackstone','deepslate','cobbled_deepslate','tuff','stone','andesite','tuff','stone']
function crag(r,outer){
  const n=outer?8:12
  const rim=r*.73
  const colour=outer?['moss_block','green_terracotta','moss_block']:['moss_block','mossy_stone_bricks']
  return [
    loft(rock,[[r-2,0,r,1,1],[r-2,4,r-1,r*.48,r*.36],[r,10,r,rim,rim],[r,13,r,rim,rim]],paint(r,4,2.1)),
    ...Array.from({length:n},(_,i)=>{
      const a=i*2*Math.PI/n+.12, dx=Math.sin(a),dz=Math.cos(a)
      const u=r*.27+.55*Math.sin(i), v=r*.25
      const ring=(y,d,s)=>[r+d*rim*dx,y,r+d*rim*dz,u*s,v*s]
      return loft(rock,[ring(2+i%4,.61,.32),ring(8,.84,.83),ring(12,1,1),ring(14+i%3,.97,.89)],paint(i+7,3,1.6))
    }),
    box(colour,[0,12,0],[r*2,16,r*2],{only:rock,exposed:['up'],patch:{size:3,seed:185}}),
    radial(shell,r,[12,rim*.9],[13,rim+.9],[14,rim+.5]),
    radial(pale,r,[13,rim-.6],[14,rim-.5]),
    ...[-1,1].flatMap(d=>[-1,1].flatMap(e=>{
      const x=r+Math.round(.55*r)*d,z=r+Math.round(.55*r)*e
      return [curve('mossy_cobblestone',[x-d,14,z-e],[[x+d,12,z+e]],[x,6,z],[1.8,1,.4]),
        loft('azalea_leaves[persistent=true]',[[x,9,z,.8,1],[x,13,z,2.8,2.2],[x,15,z,2,1.6]],
          {patch:{size:2,seed:x,erode:1.26}})]
    })),
    box('omit',[1,15,r-2],[2*r-1,16,r+2]),box('omit',[r-2,15,1],[r+2,16,2*r-1]),
    ...(outer?[
      box(wood,[r-2,14,r-10],[r+2,14,r*2]),
      box('birch_planks',[r-1,14,r-10],[r+1,14,r*2]),
      ...[r-2,r+2].flatMap(x=>[
        box(brown+'[axis=z]',[x,13,r+8],[x,13,r*2]),
        box(brown,[x,10,r*2-1],[x,15,r*2-1]),
        box(trim,[x,15,r*2-1]),box(light,[x,16,r*2-1]),
        box(peacock+'_slab',[x,17,r*2-1])
      ]),
      box(peacock,[r-1,14,r*2],[r+1,14,r*2]),
      box(brass,[r,14,r*2-1])
    ]:[])]
}

// The bridge uses a pair of arched trusses and two shallow cable spans.
// It extends into the landing pads so the route never depends on a jump.
const span=[
  box(wood,[3,13,0],[7,14,40]),
  box('birch_planks',[4,14,0],[6,14,40]),
  ...[3,7].flatMap((x,k)=>{
    const dir=2*k-1
    return [
      box(brown+'[axis=z]',[x,13,0],[x,13,40]),
      box(peacock,[x,14,0],[x,14,40]),
      curve(trim,[x,5,1],[[x,16,11],[x,16,29]],[x,5,39],[1.6,.65,.65,1.6]),
      ...[5,20].map(z=>curve(brown,[x+dir,19,z],[[x+dir,12,z+7]],[x+dir,19,z+15],[.4])),
      ...[5,20,35].flatMap(z=>[
        box(brown,[x+dir,11,z],[x+dir,19,z]),
        box(shell,[x,15,z],[x+dir,16,z]),box(brass,[x+dir,14,z]),
        box(light,[x+dir,20,z]),box(peacock+'_slab',[x+dir,21,z]),
        box(trim,[x,12,z],[x+dir,12,z])
      ]),
      ...[9,13,17,24,28,32].flatMap(z=>[
        box(trim,[x,13,z],[x+dir,14,z]),box(brown,[x+dir,15,z],[x+dir,16,z])])
    ]
  }),
  ...[5,20,35].map(z=>box(shell,[4,14,z],[6,14,z]))
]

const arcade=[
  ...[6,10,20,24].flatMap(x=>[
    box(shell,[x-1,0,4],[x+1,2,6]),box(sand,[x,1,4]),
    box(wine,[x,3,5],[x,10,5]),box(ruby,[x,3,4],[x,8,4]),
    box(brass,[x,3,4]),box(brown,[x-1,9,4],[x+1,10,6]),
    box(trim,[x,10,3]),box(light,[x,8,3]),box(peacock+'_slab',[x,9,3])
  ]),
  box(brown+'[axis=x]',[4,10,5],[26,10,5]),
  box(peacock,[4,11,4],[26,11,6]),
  box(jade,[4,12,4],[26,12,6]),
  curve(pale,[10,5,5],[[10,11,5],[20,11,5]],[20,5,5],[1.2,.9,1.2]),
  curve(trim,[10,5,4],[[10,11,4],[20,11,4]],[20,5,4],[.7]),
  box(brass,[15,9,4],[15,11,5]),box(light,[15,8,4]),
  ...[7,21].map(x=>box('cyan_stained_glass',[x,3,5],[x+2,8,5])),
  sheet(jade,[[2,11,2],[15,9,2],[28,11,2]],[[4,14,7],[15,14,7],[26,14,7]]),
  curve(peacock,[2,11,2],[[15,9,2]],[28,11,2],[.86]),
  box(brass,[2,11,2],[2,12,2]),
  ...[3,5,8,11,19,22,25].map(x=>box(trim,[x,11,3],[x,12,4]))
]

// A hollow dome. The lower roof masks the square corners of the arcade.
// The rib ends land on the square cornice. 'omit' hollows only the dome.
const dome=[
  box(peacock,[4,13,4],[26,13,26]),
  box(jade,[5,14,5],[25,14,25]),
  radial(peacock,15,[13,12.6],[15,11.8],[16,10.6]),
  radial([jade,'waxed_weathered_copper',jade],15,[16,10],[19,10.5],[22,9],[24,6.8],[27,1]),
  radial('omit',15,[13,8.5],[18,8.3],[21,7.8],[23,5.8],[25,2]),
  radial('yellow_stained_glass',15,[23,5.5],[24,4.2]),
  ...Array.from({length:12},(_,i)=>{
    const a=i/6*Math.PI
    const rt=(d,y)=>[15+Math.round(d*Math.cos(a)),y,15+Math.round(d*Math.sin(a))]
    return [
      curve(i%3?peacock:brass,rt(10,15),[rt(13,22),rt(6,24)],rt(1,27),[.78,.52,.9]),
      box(brass,rt(11,14),rt(11,16)),box(light,rt(10,17)),
      box(light,rt(8,13),rt(8,14))]
  }).flat(),
  radial(peacock,15,[26,3],[27,2]),box(brass,[15,27,15],[15,29,15]),
  box(light,[15,28,15]),box('waxed_lightning_rod',[15,30,15]),
  // Suspended lantern and three levels of nested ceiling ribs.
  box(trim,[15,19,15],[15,24,15]),
  radial(light,15,[14,1.2],[15,2.4],[17,2.6],[19,1]),
  radial(trim,15,[13,1.5],[14,2]),
  ...[12,18].flatMap(x=>[12,18].flatMap(z=>[
    box(peacock,[x,13,z],[x,17,z]),box(light,[x,12,z]),
    curve(trim,[x,17,z],[[x,20,z]],[15,20,15])
  ])),
  // Inlaid stone compass below. Its centre has headroom in all directions.
  radial(peacock,15,[0,8.4],[1,8.4]),radial('omit',15,[0,7.2],[1,7.2]),
  box('omit',[1,1,1],[29,1,29],{only:[peacock]}),
  ...[-1,1].flatMap(k=>[-1,1].flatMap(j=>[
    box(brass,[15+6*k,0,15+6*j]),
    box(wood,[15+6*k,0,15+4*j],[15+9*k,0,15+4*j]),
    curve(trim,[15+2*k,0,15+2*j],[],[15+5*k,0,15+5*j],[0])
  ])),
  box('sea_lantern',[14,0,14],[16,0,16])
]

// A moored packet airship. Local zero follows the keel. Interchangeable
// fabric, a gondola with windows, diagonal rigging and four swept fins.
const silk='red_wool',tape='orange_wool',canvas='white_wool'
const ship=[
  loft([ruby,silk,silk,tape,silk,silk,ruby],[
    [2,17,14,1,1],[4,18,14,4,4],[8,18,14,7,6.6],[15,18,14,8,7.65],
    [23,18,14,6,6.5],[28,18,14,3.8,4],[32,19,14,1,1]
  ],{axis:'x'}),
  ...[5,12,22,27].map(x=>box(canvas,[x,9,4],[x,27,24],{only:[ruby,silk,tape]})),
  box(tape,[5,17,4],[27,18,24],{only:[ruby,silk]}),
  box(wine,[2,16,5],[31,16,23],{only:[ruby,silk]}),
  box(sand,[2,17,14]),box(brass,[1,17,14]),
  ...[-1,1].flatMap(d=>[
    sheet(silk,[[23,18,14],[34,19,14]],[[28,18,14+d*10],[34,19,14+d*11]]),
    sheet(silk,[[24,18,14],[33,19,14]],[[30,18+d*9,14],[34,19+d*10,14]]),
    curve(brass,[23,18,14],[],[28,18,14+d*10]),
    curve(trim,[24,18,14],[],[30,18+d*9,14]),
    curve(canvas,[28,18,14+d*10],[],[34,19,14+d*11]),
    curve(canvas,[30,18+d*9,14],[],[34,19+d*10,14]),
    ...[10,20].map(x=>curve(brown,[x,6,14+d*2],[],[x,14,14+d*6])),
    curve(trim,[15,15,14+7*d],[[17,9,14+8*d]],[21,15,14+6*d]),
    box(brass,[14,18,14+d*8],[16,18,14+d*8]),box(light,[15,18,14+d*8]),
    curve(trim,[12,21,14+7*d],[[15,24,14+7*d]],[18,21,14+7*d]),
    ...[11,15,19].flatMap(x=>[
      box(brass,[x,6,14+d*3]),box(peacock+'_slab',[x,7,14+d*3]),
      box(brown,[x+1,5,14+d*2],[x+1,9,14+d*2])
    ])
  ]),
  loft(peacock,[[7,7,14,.7,.5],[12,5,14,1.4,2.7],[19,5,14,1.3,2.7],[23,7,14,.7,.65]],{axis:'x'}),
  box(wood,[9,6,12],[22,6,16]),box(light,[10,7,12],[21,8,16]),
  box(trim,[9,9,11],[22,9,17]),
  ...[9,13,17,22].map(x=>box(brown,[x,6,12],[x,9,16])),
  ...[11,20].map(x=>box(brown,[x,0,14],[x,11,14])),
  box(brass,[10,1,13],[12,1,15]),box(peacock,[19,1,13],[21,1,15])
]

const foliage='flowering_azalea_leaves[persistent=true]'
const leaves='azalea_leaves[persistent=true]'
const tree=[
  curve('acacia_log',[6,1,6],[[5,4,6],[8,6,6]],[7,10,6],[1.3,.85,.7]),
  ...[[3,8,7],[8,10,9],[8,11,4],[5,11,5]].flatMap(([x,y,z],i)=>[
    curve('acacia_wood',[6,5,6],[[6,y-2,6]],[x,y,z]),
    loft([leaves,leaves,foliage],[[x,y-1,z,1.7,1.8],[x,y,z,3.8,3.55],[x,y+1,z,3,3],[x,y+2,z,1.2,1.2]],
      {patch:{size:2,seed:x*7+i,erode:1.55},only:['air']})])
]

export async function silkport(call,player,origin=[-78,42,-78]){
  const part=(size,pieces,marks,stamps)=>call('model',{player,summary:true,size,pieces,marks,stamps})
  const core=await part([47,17,47],crag(23,false))
  const pad=await part([31,18,31],crag(15,true))
  const spanPart=await part([11,23,41],span)
  const side=await part([31,15,31],arcade)
  const hall=await part([31,31,31],dome,{dial:[15,1,15],cupola:[[4,16,4],[26,30,26]],
    chandeliers:[[12,12,12],[18,21,18]]},names.map((_,i)=>({ref:side.ref,pivot:[15,0,15],at:[15,0,15],rotate:90*i})))
  const craft=await part([35,30,29],ship,{
    berth:[17,1,12],envelope:[[2,9,6],[32,26,22]],light:[15,18,6],
    inbound:{eye:[17.5,2.62,-23.5],focus:[17.5,16,14],fov:66},
    mooring:[17,1,29],
    plaza:{eye:[17.5,2.62,9.5],focus:[17.5,12,-46],fov:57}
  })
  const bloom=await part([13,15,13],tree)
  const dyestuffs=[null,['cyan','light_blue'],['purple','magenta'],['green','lime']]
  const stamps=[
    {ref:core.ref,pivot:[23,14,23],at:[78,14,78]},
    {ref:hall.ref,pivot:[15,0,15],at:[78,14,78],as:'hall'},
    ...names.flatMap((name,i)=>{
      const stamp=(part,pivot,x,y,z,extra)=>({ref:part.ref,pivot,at:radialAt(x,y,z,i),rotate:90*i,...extra})
      const tint=dyestuffs[i]
      return [
        stamp(pad,[15,14,15],0,14,60),
        stamp(spanPart,[5,14,0],0,14,14),
        stamp(craft,[17,0,14],0,14,60,{as:name,...tint&&{replace:[[silk,tint[0]+'_wool'],[tape,tint[1]+'_wool'],[ruby,tint[0]+'_terracotta']]}}),
        stamp(bloom,[6,0,6],-12,11,12),
        stamp(bloom,[6,0,6],9,10,66),
        stamp(bloom,[6,0,6],-8,11,53),
        stamp(bloom,[6,0,6],8,10,52)
      ]
    })
  ]
  const base=await call('survey',{player,origin,size:dimensions,scene:{fill:'air'},format:'brief'})
  const result=await call('model',{player,ref:base.ref,stamps,marks:{
    lantern:{eye:[78.5,16.62,101.5],focus:[78.5,24,78.5],fov:76},
    outlook:{eye:[124,55,138],focus:[79,24,78],fov:66}
  }})
  return {base,result}
}

// Recolour the first ship from two approaches. A block which also
// appears from the rear must keep its original finish.
export function livery(marks){
  const front=marks['south.inbound']
  const [x,y,z]=front.focus
  return {mode:'camera',width:240,
    shots:[front,{eye:[x+11.5,y+2,z-30],focus:[x-.5,y+2,z],fov:66},
      {eye:[x,front.eye[1],z+37.5],focus:front.focus,fov:66}],
    coverage:[{area:marks['south.envelope'],only:['red_wool']}],
    extract:{minShots:2,minPixels:3,protectLast:1}}
}

// Preserve every rear view along the upper deck, including eyes between
// the sampled camera positions. Only the two approach views need rendering.
export function deckLivery(marks){
  const {shots,extract,...lens}=livery(marks)
  const [x,y,z]=shots[2].eye
  return {...lens,shots:shots.slice(0,2),extract:{
    minShots:extract.minShots,minPixels:extract.minPixels,
    protectFrom:[[x-12,y-1.5,z-9],[x+12,y+4,z]]}}
}
