import {choose,hash,between,mod,mat,leaves,log,slab,stairs,chain,lamp,jade,teal,copper,dark,oak,cream,state} from './canvas.mjs'

const floorRock=['tuff','tuff','andesite','tuff','stone','cobblestone']
const bands=[
  ['blackstone','polished_blackstone','deepslate_tiles','deepslate_tiles'],
  ['deepslate','cobbled_deepslate','deepslate_bricks','deepslate'],
  ['deepslate','deepslate','tuff','deepslate','cobbled_deepslate'],
  ['tuff','polished_tuff','andesite','tuff','tuff','stone'],
  floorRock,
  ['andesite','stone','stone','andesite','mossy_cobblestone']
]
const turf=['moss_block','grass_block','grass_block','grass_block','grass_block','moss_block']
const blossoms=['dandelion','short_grass','oxeye_daisy','fern','short_grass','orange_tulip','short_grass','cornflower','poppy']
// Eroded ribs grow into separate basalt keels. Broad noise bands follow
// strata; small speckle is restricted to the exposed edges.
export function cliff(g,rx,rz,depth,seed,quadrant=false){
  const {put,get,bulb,box}=g
  const rotate=(x,z)=>quadrant?[Math.max(Math.abs(x),Math.abs(z)),Math.min(Math.abs(x),Math.abs(z))]:[x,z]
  const spikes=[
    [-.43,.30,.34,1.05],[.45,-.17,.38,.96],[.18,.54,.27,.68],[-.47,-.36,.27,.75],
    [0,0,.62,.92],[.71,.21,.18,.48],[-.1,-.60,.28,.62],[.5,.57,.16,.42],[-.75,-.10,.14,.53]
  ]
  for(let x=-rx-3;x<=rx+3;x++)for(let z=-rz-3;z<=rz+3;z++){
    const [u,v]=rotate(x,z),a=Math.atan2(v/rz,u/rx)
    const r=Math.hypot(u/rx,v/rz),n=hash(u,v,0,seed)
    const rim=quadrant?1.02+.059*Math.cos(8*a)+.019*Math.cos(16*a):
      1+.079*Math.cos(3*a+seed)+.04*Math.sin(5*a-seed)+.035*Math.cos(9*a+seed)
    const rel=r/rim+(n-.5)*.068
    if(rel>1.015)continue
    let drop=depth*(.09+.35*(1-rel*rel))
    for(const [cx,cz,w,h] of spikes){
      const dist=Math.hypot(u/rx-cx,v/rz-cz)
      drop=Math.max(drop,depth*h*(1-.80*dist/w))
    }
    const cut=Math.max(2,Math.round(drop+(hash(u>>1,v>>1,seed)-.5)*2+(n-.5)*2.1))
    for(let d=0;d<cut;d++){
      if(d===0){
        put(x,-1,z,choose(turf,u,v,seed))
        if(rel>.62&&hash(u,v,seed+7)<.18)put(x,0,z,choose(blossoms,u,v,seed+14))
        continue
      }
      const flow=1.1*Math.sin(u*.32+v*.19+seed)+.63*Math.cos(u*.75-v*.3)+(n-.5)*1.2
      const t=between(Math.floor(5.96-(d+flow)/depth*6.8),0,5)
      const fissure=hash(u>>1,v>>1,0,seed+17)
      let stone=choose(bands[t],u>>1,v>>1,(d>>1)+seed)
      if(d>2&&d>cut-3&&fissure>.88)stone=d%5===1?'amethyst_block':d%2===0?'dark_prismarine':'warped_planks'
      else if(d===1)stone=rel>.7?choose(['rooted_dirt','moss_block','coarse_dirt'],u,v,seed):'dirt'
      put(x,-1-d,z,stone)
    }
    if(n<.10&&rel>.65&&cut>4)put(x,-1-cut,z,slab('cobbled_deepslate','top'))
  }
  // Hanging tendrils attach to a grass lip, never to empty sky.
  for(let x=-rx-3;x<=rx+3;x++)for(let z=-rz-3;z<=rz+3;z++){
    const [u,v]=rotate(x,z)
    if(!get(x,-1,z)||hash(u,v,21,seed)>.48||!state(get(x,-1,z)).name.match(/grass_block|moss_block/))continue
    for(const [i,k] of [[1,0],[-1,0],[0,1],[0,-1]]){
      if(get(x+i,-1,z+k))continue
      const len=2+Math.floor(hash(u,v,9,seed)**2*9)
      for(let j=0;j<len;j++){
        const block=j<Math.min(len/2,4)?leaves(j%3?'azalea':'oak'):'pale_hanging_moss[tip='+(j===len-1)+']'
        if(!get(x+i,-1-j,z+k))put(x+i,-1-j,z+k,block)
      }
    }
  }
}

export function pier(g,z1,z2,width,accent){
  const {box,put}=g
  const r=Math.floor(width/2)
  box('air',-r,0,z1,r,3,z2)
  box('stripped_spruce_log[axis=z]',-r,-2,z1,r,-2,z2)
  for(let z=z1;z<=z2;z++){
    for(let x=-r;x<=r;x++){
      const planks=choose(['spruce_planks','oak_planks','spruce_planks','spruce_planks'],x,z)
      let m=Math.abs(x)===r?'dark_oak_log[axis=z]':z===z2?'stripped_spruce_log[axis=x]':planks
      if(z===z2-1&&Math.abs(x)<r||z===z2-2&&x===0)m=accent
      put(x,-1,z,m)
    }
  }
  for(const s of [-1,1]){
    const x=(r+1)*s
    box('spruce_log',x,-3,z2-2,x,0,z2-2)
    put(x,-1,z2-2,copper)
    put(x,1,z2-2,'lantern')
    box('dark_oak_log[axis=x]',x,-2,z2-2,-x,-2,z2-2)
    put(r*s,-2,z2,stairs('dark_oak','north','top'))
    g.path(oak,[[r*s,-3,z2-2],[r*s,-6,z1-1],[r*s,-6,z1-3]])
    put(x,-4,z2-2,chain)
    put(x,-5,z2-2,lamp)
  }
}
function crown(g,x,y,z,r,autumn,seed){
  const m=autumn?['red_poplar','orange_poplar','yellow_poplar']:['dark_oak','azalea','oak']
  const pick=(u,v,w)=>leaves(m[between(Math.floor(1.2+(v-y)*.57+hash(u>>1,v,w,seed)*.93),0,2)])
  g.bulb(pick,[x,y,z],[r*1.1,r*.58,r],.57,true)
  for(let i=0;i<5;i++){
    const a=hash(i,x,z,seed)*6.28
    const u=x+Math.round(r*.70*Math.cos(a)),w=z+Math.round(r*.70*Math.sin(a))
    g.bulb(pick,[u,y-.3,w],[1.75,1.5,1.65],.4,true)
    if(!autumn&&i===2&&!g.get(u,y-2,w))g.put(u,y-2,w,leaves('flowering_azalea'))
  }
}
// A wind-shaped silhouette with an asymmetric fork, exposed roots and
// separate crowns. Branch radius tapers along each hand-placed spline.
export function tree(g,autumn=true){
  const {path,bulb,get,box,put}=g
  const bark=(x,y,z)=>choose(['dark_oak_wood','dark_oak_wood','spruce_wood','stripped_dark_oak_wood'],x,y>>1,z,7)
  const trunk=[[0,-2,0],[0,2,0],[-1,4,0],[0,6,-1],[-1,8,-1],[-3,10,-1],[-3,12,-2]]
  for(const [x,z] of [[0,0],[0,1],[1,0],[1,1]]){
    path(bark,trunk.slice(0,x+z===2?3:x+z===1?4:7).map(([a,b,c])=>[x+a,b,z+c]))
  }
  for(const [x,z] of [[3,1],[2,3],[-3,2],[-2,-2],[1,-3]]){
    path(bark,[[0,2,0],[Math.trunc(x/2),1,Math.trunc(z/2)],[x,0,z],[x,-1,z]])
  }
  const arms=[
    [[-1,4,0],[-3,5,0],[-5,5,1],[-6,7,1]],
    [[-3,5,0],[-4,6,-1],[-5,7,-2]],
    [[0,5,0],[2,6,0],[3,8,2],[4,9,2]],
    [[1,6,0],[2,7,-1],[3,7,-3],[3,8,-4]],
    [[-1,8,-1],[-2,9,1],[-3,10,3]],
    [[-2,9,-1],[0,10,-2],[1,11,-2]],
    [[-3,12,-2],[-4,13,-2],[-5,13,-1]]
  ]
  for(const b of arms)path(bark,b)
  for(const [i,b] of arms.entries())crown(g,...b.at(-1),[3.32,2.7,3.52,2.7,3.45,3.34,3.86][i],autumn,i)
  put(-3,13,2,leaves(autumn?'orange_poplar':'azalea'))
  for(const [x,y,z] of [[-5,5,1],[3,8,2]]){
    box(chain,x,y-1,z,x,y-2,z)
    put(x,y-3,z,lamp)
  }
}

export function shrub(g,x,z,size=2){
  const {bulb,put,get}=g
  bulb((u,v,w)=>leaves(choose(['oak','azalea','flowering_azalea','azalea'],u,v,w)),[x,0,z],[size,1.43,size],.38,true)
  for(const [dx,dz] of [[-size,1],[size,0],[0,size]]){
    if(get(x+dx,-1,z+dz)&&!get(x+dx,0,z+dz))put(x+dx,0,z+dz,choose(blossoms,x,dx,dz))
  }
}

export function finial(g,x,y,z,accent){
  const {put,box}=g
  put(x,y,z,'chiseled_sandstone')
  put(x,y+1,z,copper)
  put(x,y+2,z,accent)
  put(x,y+3,z,'gold_block')
  put(x,y+4,z,'lightning_rod')
}

export function sail(g,team){
  // The fabric curves vertically and across the wind. A dark inner stripe,
  // ivory edge and one gold star give direction even at a distance.
  const {put,path,box}=g
  box('dark_oak_log',0,-2,0,0,19,0)
  box('stripped_spruce_log[axis=x]',-1,17,0,9,17,0)
  box('stripped_spruce_log[axis=x]',-1,4,0,7,4,0)
  for(const y of [5,13,16,18])put(0,y,0,copper)
  put(0,20,0,'gold_block')
  put(0,21,0,'lightning_rod')
  for(let y=5;y<=16;y++){
    const t=(y-5)/11,cap=Math.round(7+2*t)
    const lift=Math.round(2.6*Math.sin(t*Math.PI))
    for(let x=1;x<=cap;x++){
      const z=1+Math.round(lift*Math.sin(.28+2.35*x/cap))
      const hem=x===1||x===cap||y===5||y===16
      const mark=Math.abs(x-5)+Math.abs(y-11)
      let block=team+'_wool'
      if(hem)block='white_wool'
      else if(mark===0||mark===2)block='yellow_wool'
      else if(mark===1||x===2)block='white_wool'
      else if(x===cap-1)block=team+'_concrete'
      put(x,y,z,block)
      if(y>5){
        const prevT=(y-6)/11,cap0=Math.round(7+2*prevT)
        const z0=1+Math.round(Math.round(2.6*Math.sin(prevT*Math.PI))*Math.sin(.28+2.35*x/cap0))
        if(z0!==z&&x<=cap0)put(x,y,z0,block)
      }
      if(x>1){
        const prev=1+Math.round(lift*Math.sin(.28+2.35*(x-1)/cap))
        if(z!==prev)put(x,y,prev,block)
      }
    }
  }
  path('spruce_fence',[[9,17,0],[8,12,0],[7,4,0]])
  put(-3,19,-1,team+'_wool')
  for(let x=1;x<=6;x++){
    const z=x>3?-1:0
    put(-x,19,z,team+'_wool')
    if(x<5)put(-x,18,z,team+'_wool')
  }
}
