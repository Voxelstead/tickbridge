import {teams,choose,hash,mat,leaves,log,slab,stairs,chain,lamp,jade,teal,copper,dark,oak,cream,wax,state,stamp} from './canvas.mjs'
import {cliff,pier,tree,shrub,finial,sail} from './islands.mjs'

const wall=(x,y,z)=>choose(['sandstone','smooth_sandstone','smooth_sandstone','cut_sandstone','smooth_sandstone'],x,y>>1,z,14)
const timber=['spruce_planks','spruce_planks','oak_planks','stripped_spruce_wood','spruce_planks']
const floor=(x,y,z)=>choose(timber,x>>1,z,31)

function hall(g,team,gate){
  const {put,box,sub}=g
  // Main hall faces the bed. The two stalls and forge are recessed.
  box('air',-6,0,-10,6,6,2)
  box('deepslate_bricks',-6,-3,-10,6,-2,3)
  box(floor,-5,-1,-9,5,-1,2)
  box('stripped_spruce_log[axis=x]',-5,-1,2,5,-1,2)
  for(const s of [-1,1]){
    box(wall,5*s,0,-9,5*s,6,1)
    box('dark_oak_log[axis=z]',5*s,6,-10,5*s,6,2)
    box(team+'_wool',2*s,-1,1,2*s,-1,-5)
    box('stripped_dark_oak_log[axis=z]',3*s,-1,1,3*s,-1,-6)
    for(const z of [-9,-6,-2,1]){
      box('spruce_log',5*s,-4,z,5*s,7,z)
      box('stone_bricks',6*s,-4,z,6*s,1,z)
      put(6*s,1,z,copper)
      box('stripped_dark_oak_log',6*s,2,z,6*s,5,z)
      put(6*s,5,z,'gold_block')
      put(6*s,6,z,'dark_oak_log[axis=x]')
      put(6*s,7,z,slab('dark_oak'))
    }
    for(const z of [-8,-7,0]){
      box('light_blue_stained_glass_pane',5*s,2,z,5*s,4,z)
      put(6*s,1,z,slab('sandstone'))
      put(6*s,5,z,slab('spruce','top'))
    }
    // A real block opens each shop. Keep the aisle at least five wide.
    box('dark_oak_planks',4*s,0,-5,4*s,0,-3)
    put(4*s,0,-4,s<0?'crafting_table':'smithing_table')
    for(const z of [-5,-3]){
      box('spruce_fence',4*s,1,z,4*s,2,z)
      put(4*s,3,z,team+'_wool')
    }
    put(4*s,3,-4,'white_wool')
    put(4*s,2,-4,lamp)
    box('stripped_dark_oak_log[axis=z]',3*s,5,-9,3*s,5,0)
    for(const z of [-8,-1]){
      put(3*s,4,z,chain)
      put(3*s,3,z,lamp)
    }
  }
  box(wall,-4,0,-9,4,6,-9)
  for(const x of [-3,3])box('stripped_spruce_log',x,-1,-9,x,6,-9)
  for(const x of [-2,-1,0,1,2]){
    box('tinted_glass',x,2,-9,x,5-Math.abs(x),-9)
    put(x,5-Math.abs(x),-9,'yellow_stained_glass')
  }
  box('dark_oak_log[axis=x]',-5,6,-9,5,6,-9)
  box('stone_bricks',-2,-1,-8,2,-1,-6)
  box('waxed_copper_grate',-1,-1,-8,1,-1,-6)
  box('shroomlight',-1,-2,-8,1,-2,-6)
  put(0,-1,-7,'iron_block')
  box('stripped_spruce_log[axis=x]',-3,5,-5,3,5,-5)
  put(0,4,-5,chain);put(0,3,-5,lamp)
  for(const z of [-9,-5,0]){
    for(const s of [-1,1])put(4*s,4,z,stairs('spruce',s===1?'east':'west','top'))
  }
  // The roof is layered in courses. Copper ribs and projecting eaves
  // break up the large planes and remain visible from a bridge below.
  for(let i=0;i<6;i++)for(const s of [-1,1]){
    const x=s*(6-i),y=7+i
    const face=s===1?'west':'east'
    for(let z=-11;z<=1;z++){
      const rib=z===-11||z===-6||z===0
      const tile=i<2?dark:i<4?jade:teal
      put(x,y,z,rib?'stripped_spruce_log[axis=z]':dark)
      put(x,y+1,z,stairs(rib?copper:tile,face))
      if(i>0)put(x,y-1,z,stairs('spruce',face,'top'))
    }
  }
  box('dark_oak_log[axis=z]',0,12,-11,0,12,2)
  box(copper,0,13,-11,0,13,2)
  for(let y=7;y<=11;y++){
    box(cream,y-11,y,-9,11-y,y,-9)
    put(0,y,-9,team+'_wool')
  }
  for(const z of [-10,-2])finial(g,0,13,z,jade)
  stamp(sub(0,0,2),gate,id=>state(id).name==='blue_wool'?mat(team+'_wool'):id)
}

function tower(g,team){
  const {put,box,path,sub}=g
  // Octagonal sail house and a suspended beacon.
  for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++){
    const r=Math.abs(x)+Math.abs(z)
    if(r>4)continue
    box('tuff_bricks',x,-6,z,x,0,z)
    box(wall,x,1,z,x,8,z)
    for(const h of [1,6,8])put(x,h,z,h===6?team+'_concrete':'dark_oak_planks')
    if(r<=2)box('yellow_stained_glass',x,9,z,x,11,z)
    if(r<=1)box('shroomlight',x,9,z,x,11,z)
    put(x,12,z,jade)
    if(r<=3)put(x,13,z,teal)
  }
  for(let i=0;i<4;i++){
    const q=sub(0,0,0,i)
    q.box('cyan_stained_glass',0,3,3,0,5,3)
    q.put(0,2,4,slab('spruce'))
    q.put(0,6,4,slab('dark_oak','top'))
    for(const x of [-2,2]){
      q.box('stripped_dark_oak_log',x,-3,2,x,8,2)
      q.put(x,7,3,stairs('spruce','north','top'))
      q.box('stripped_spruce_log[axis=x]',x,8,3,0,8,3)
      q.put(x,8,4,copper)
      q.put(x,7,4,lamp)
      q.box('spruce_fence',x,9,2,x,11,2)
      q.put(x,12,2,dark)
    }
    q.box(slab(dark),-2,12,3,2,12,3)
    q.box(slab(teal),-1,13,2,1,13,2)
  }
  sail(sub(0,14,0),team)
}

export function port(g,color,gate){
  const team=teams[color]
  const {put,get,box,sub,path}=g
  cliff(g,17,17,25,9)
  // Exact docks take precedence over scenery.
  for(const s of [-1,1]){
    box('tuff_bricks',s*7,-3,5,s*15,-2,9)
    box(floor,s*7,-1,5,s*15,-1,9)
    pier(sub(s*10,0,7,s===1?3:1),2,8,5,team+'_wool')
  }
  pier(g,12,20,5,team+'_wool')
  box('air',-4,0,2,4,4,14)
  box(floor,-3,-1,1,3,-1,14)
  for(let x=-13;x<=13;x++)for(let z=4;z<=12;z++){
    const r=Math.hypot(x,z-8)
    if(Math.abs(z-7)<=1||r<5.4){
      box('air',x,0,z,x,3,z)
      put(x,-1,z,r<3?'smooth_sandstone':r<3.8?team+'_wool':r<5?'cut_sandstone':floor(x,0,z))
    }
  }
  for(const s of [-1,1]){
    box('stripped_spruce_log[axis=z]',2*s,-1,10,2*s,-1,15)
    for(const z of [4,11]){
      const x=6*s
      box('dark_oak_log',x,-3,z,x,0,z)
      put(x,0,z,copper);put(x,1,z,'lantern')
      if(z===11)shrub(g,x+s,z,2)
    }
    box('air',s*4,0,5,s*14,3,9)
    // Under the overhang, a copper tension band and angled braces.
    path('stripped_spruce_log',[[s*12,-2,8],[s*9,-6,9],[s*4,-11,5]])
    box('dark_oak_log[axis=x]',0,-7,10,s*7,-7,10)
    path(copper,[[s*7,-7,10],[s*4,-10,10],[0,-12,10]])
    box('iron_chain',s*7,-8,10,s*7,-11,10)
    put(s*7,-12,10,lamp)
  }
  tree(sub(-11,0,-4))
  shrub(g,-9,2,2)
  shrub(g,11,1,3)
  shrub(g,-5,-12,2)
  tower(sub(10,0,-7),team)
  hall(g,team,gate)
  // Preserve a full three-cell approach in front of the arch.
  box('air',-2,0,2,2,3,14)
  for(const s of [-1,1]){
    put(s*2,-1,5,'gold_block')
    put(s*2,-1,11,'gold_block')
  }
  put(0,0,8,team+'_bed[facing=north,part=head]')
  put(0,0,9,team+'_bed[facing=north,part=foot]')
}
