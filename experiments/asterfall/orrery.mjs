import {choose,hash,between,mat,leaves,log,slab,stairs,chain,lamp,jade,teal,copper,dark,oak,cream,wax,state} from './canvas.mjs'
import {cliff,pier,tree,shrub,finial} from './islands.mjs'

const limestone=(x,y,z)=>choose([cream,cream,'calcite',cream,'cut_sandstone'],x>>1,y>>1,z,91)
const paving=(x,y,z)=>choose(['polished_andesite','stone','stone','smooth_stone','polished_andesite'],Math.abs(x),Math.abs(z),13)
const roof=(x,y,z)=>choose([jade,jade,jade,teal],x>>1,z>>1,y)
const ivory='quartz_block'
const gold='gold_block'
const cyan='light_blue_stained_glass'
const light='sea_lantern'

// Each quarter has a clear ground route, one ascent and a crossing on
// the upper gallery. Stone surrounds the fight; foliage is off the lane.
function floor(g){
  const {put,box}=g
  for(let x=-21;x<=21;x++)for(let z=-21;z<=21;z++){
    const u=Math.max(Math.abs(x),Math.abs(z)),v=Math.min(Math.abs(x),Math.abs(z))
    const r=Math.hypot(u,v)
    if(r>19&&v>3&&u-v>3)continue
    if(r>22&&v>3)continue
    if(r>17&&v>4&&u-v>4)continue
    box('air',x,0,z,x,3,z)
    let m
    if(r<1.6)m='dark_prismarine'
    else if(r<2.1)m='waxed_oxidized_copper'
    else if(r<2.9)m=gold
    else if(u+v<=5)m=cream
    else if(v===0&&u<=7||u===v&&u<=5)m=gold
    else if(r<6.45)m=limestone(v,0,u)
    else if(r<7.2)m=dark
    else if(r<8.05)m=copper
    else if(r<10&&v>3)m='stone_bricks'
    else if(v<3)m=v===0&&u%4===0?'chiseled_sandstone':cream
    else if(v===3)m='cut_sandstone'
    else if(r>=15&&r<16)m=copper
    else if(u===v&&u>=11)m=jade
    else m=paving(v,0,u)
    put(x,-1,z,m)
  }
  put(0,-1,0,'emerald_block')
  for(let i=0;i<4;i++){
    const q=g.sub(0,0,0,i)
    pier(q,20,27,5,jade)
    q.box('tuff_bricks',13,-3,13,17,-2,17)
    q.box('air',12,0,12,17,3,17)
    q.box('spruce_planks',13,-1,13,17,-1,17)
    for(let d=13;d<=17;d++)q.put(d,-1,d,d===16?'diamond_block':jade)
    for(const [a,b] of [[13,17],[17,13]]){
      q.box(oak,a,-5,b,a,0,b)
      q.put(a,0,b,copper)
      q.put(a,1,b,'lantern')
      q.path(oak,[[a,-5,b],[a-4,-9,b-4]])
    }
    for(const x of [-4,4]){
      q.box('stone_bricks',x,-3,18,x,0,18)
      q.put(x,1,18,'chiseled_sandstone')
      q.put(x,2,18,'lantern')
    }
    // Spawn a route marker into the floor, leave the central axis open.
    for(const x of [-1,0,1])q.put(x,-1,14-Math.abs(x),jade)
    for(const x of [-2,2])q.put(x,-1,12,copper)
    q.put(0,-1,12,light)
    shrub(q,8,18,2)
    shrub(q,-9,18,2)
    q.path('dark_oak_log',[[0,-4,23],[0,-9,20],[0,-16,11]])
    for(const s of [-1,1]){
      q.path('dark_oak_log',[[2*s,-2,23],[2*s,-6,20],[2*s,-12,14]])
      q.path(copper,[[2*s,-2,22],[2*s,-6,19],[2*s,-11,14]])
      q.box(chain,3*s,-4,22,3*s,-9,22)
      q.put(3*s,-10,22,lamp)
    }
  }
}

function guardian(g){
  const {box,put,sub}=g
  // Projecting buttress, ribbed shaft, recessed turquoise glazing.
  for(let x=-2;x<=2;x++)for(let z=-2;z<=2;z++){
    const r=Math.abs(x)+Math.abs(z)
    if(r>3)continue
    box('tuff_bricks',x,-6,z,x,0,z)
    box(cream,x,0,z,x,1,z)
    if(r<=2){
      box(cream,x,2,z,x,14,z)
      for(const y of [2,6,12,14])put(x,y,z,y===12?copper:'cut_sandstone')
    }
    if(r===2&&x*z!==0){
      box('quartz_pillar',x,2,z,x,11,z)
      put(x,11,z,gold)
    }
    if(r===2&&x*z===0)box('cyan_stained_glass',x,7,z,x,10,z)
    put(x,13,z,r===3?dark:'smooth_sandstone')
    put(x,14,z,r===3?slab(jade):jade)
    if(r<=2)put(x,15,z,teal)
    if(r<=1)put(x,16,z,copper)
  }
  for(let i=0;i<4;i++){
    const q=sub(0,0,0,i)
    q.put(0,1,3,stairs('sandstone','north'))
    q.box('chiseled_sandstone',0,2,2,0,4,2)
    q.put(0,3,3,'lantern')
    q.box('stripped_spruce_log[axis=x]',-1,5,2,1,5,2)
    q.put(0,6,2,gold)
    q.put(0,11,3,stairs(copper,'north','top'))
    q.put(0,12,3,slab(dark))
    q.put(0,14,2,'gold_block')
  }
  finial(g,0,17,0,dark)
}

function face(g){
  const {box,put,path,sub}=g
  guardian(sub(9,0,9))
  box('stripped_spruce_log[axis=x]',-7,4,7,7,4,7)
  box(limestone,-7,5,6,7,5,9)
  box(dark,-7,5,9,7,5,9)
  box('cut_sandstone',-7,5,6,7,5,6)
  // Stairs on just one side of each arm create a rotationally fair pinwheel.
  for(let i=0;i<=5;i++){
    const z=15-i
    box(i%2?'cut_sandstone':'sandstone',3,-1,z,5,i-1,z)
    box(stairs('smooth_sandstone','north'),3,i,z,5,i,z)
    put(6,i,z,slab('dark_prismarine','top'))
    put(6,i+1,z,slab(jade))
    put(2,i,z,slab('cut_sandstone','top'))
    if(i===2||i===5)put(6,i,z,copper)
  }
  for(const s of [-1,1]){
    for(let u=0;u<=7;u++){
      const x=u*s,h=[4,4,4,3,3,2,1,0][u]
      if(x!==0)box('smooth_sandstone',x,h,8,x,4,8)
      if(u>=2)put(x,h,9,stairs('smooth_sandstone',s===1?'east':'west','top'))
      if(u>=3)put(x,h,7,stairs('spruce',s===1?'east':'west','top'))
      put(x,5,8,Math.abs(x)===3?gold:'cut_sandstone')
      if(u<6)put(x,6,9,slab('sandstone'))
    }
    // The high arcade curves towards the drum without closing the central sight line.
    for(let u=0;u<=7;u++){
      const x=u*s,h=[14,14,13,13,12,11,10,9][u]
      box(cream,x,h,8,x,14,8)
      put(x,h,9,copper)
      put(x,h+1,9,ivory)
      put(x,h,7,stairs('smooth_sandstone',s===1?'east':'west','top'))
      put(x,15,8,slab(dark))
    }
    for(const y of [0,1])put(6*s,y,8,cream)
    put(6*s,6,9,'chiseled_sandstone')
    put(6*s,7,9,'lantern')
    box(chain,4*s,10,9,4*s,11,9)
    put(4*s,9,9,lamp)
    // Projected keystone at the crest.
    put(s,14,10,gold)
    put(s,4,9,copper)
  }
  box('chiseled_sandstone',0,4,8,0,5,9)
  put(0,4,10,gold)
  put(0,5,10,light)
  put(0,14,10,light)
  put(0,15,10,gold)
  put(0,13,10,gold)
  // Opening between the high arches: the Sun witness.
  box(chain,0,11,8,0,13,8)
  put(0,10,8,gold)
  put(0,9,8,light)
  put(0,8,8,'end_rod[facing=down]')
  // Keep the gallery stairs open.
  box('air',3,6,9,5,8,10)
}

function dome(g){
  const {put,box,ring,path,bulb,sub}=g
  // Stepped drum with an open oculus. Eight cardinal ribs meet the brass crown.
  const profile=[[14,9.3,dark],[15,9.9,jade],[16,9.25,teal],[17,8.35,jade],
    [18,7.3,cream],[19,7.3,cream],[20,7.3,cream],[21,7.5,copper],[22,8.0,dark],
    [23,7.4,jade],[24,6.35,jade],[25,5.25,teal],[26,3.8,copper],[27,2.4,gold]]
  for(const [y,r,m] of profile){
    for(let x=-10;x<=10;x++)for(let z=-10;z<=10;z++){
      const d=Math.hypot(x,z)
      if(d>r+.28||d<r-1.6)continue
      const seam=Math.abs(x)===Math.abs(z)||x*z===0
      const window=y>=18&&y<=20&&!seam
      const mat=window?(d>r-.8?'cyan_stained_glass':'sea_lantern'):seam&&y>21?copper:m===jade?roof(x,y,z):m
      put(x,y,z,mat)
    }
  }
  for(let i=0;i<4;i++){
    const q=sub(0,0,0,i)
    for(const s of [-1,1]){
      q.path(gold,[[s*6,22,6],[s*5,23,5],[s*3,25,3],[s*2,27,2]])
      q.box('quartz_pillar',s*3,17,7,s*3,20,7)
      q.put(s*3,21,7,'chiseled_quartz_block')
      q.put(s*3,16,8,gold)
    }
    q.path(copper,[[0,22,8],[0,23,7],[0,25,5],[0,27,2]])
    q.box('quartz_pillar',0,17,7,0,20,7)
    q.put(0,19,8,light)
    q.put(0,20,8,gold)
    q.box(chain,4,10,4,4,15,4)
    q.put(4,9,4,lamp)
    q.path('dark_oak_log',[[4,15,4],[5,15,5],[7,15,7]])
  }
  // An inverted star under the vault, clear of the upper crossing.
  for(const s of [-1,1]){
    path('waxed_copper_chain',[[0,14,6*s],[0,11,0],[6*s,14,0]])
  }
  bulb('light_blue_stained_glass',[0,10,0],[1.8,2.6,1.8])
  bulb('sea_lantern',[0,10,0],[1.15,1.6,1.15])
  put(0,7,0,gold)
  put(0,6,0,'end_rod[facing=down]')
  // Armillary sphere: opposing ellipses, equinoctial belt, star at their focus.
  box(copper,-1,27,-1,1,30,1)
  const center=[0,37,0],v=[0,1,0]
  for(const s of [-1,1]){
    const u=[.707,0,.707*s],tilt=[-.305*s,.903,.305]
    ring(copper,center,[10.4,10.4],u,tilt)
    ring(gold,center,[9.6,9.6],u,tilt)
    path(jade,[[s*2,27,0],[s*4,28,0],[s*6,31,0],[s*7,34,0],[s*10,37,0]])
    path(jade,[[0,27,s*2],[0,28,s*4],[0,31,s*6],[0,34,s*7],[0,37,s*10]])
  }
  ring(dark,center,[10.4,10.4],[1,0,0],[0,0,1])
  ring(gold,center,[10.4,10.4],[.97,.25,0],[0,0,1])
  for(let i=0;i<8;i++){
    const x=Math.round(10*Math.cos(i*Math.PI/4)),z=Math.round(10*Math.sin(i*Math.PI/4))
    box(gold,x,36,z,x,38,z)
    put(x,37,z,light)
  }
  for(let x=-6;x<=6;x++)for(let y=-7;y<=7;y++)for(let z=-6;z<=6;z++){
    const d=Math.abs(x)+Math.abs(y)*.78+Math.abs(z)
    if(d<=3.8||[x,y,z].filter(a=>a===0).length>=2){
      put(x,37+y,z,d<2.6?'shroomlight':d<3.7?'yellow_stained_glass':gold)
    }
  }
  for(const s of [-1,1]){
    put(s*6,37,0,light);put(0,37,s*6,light);put(0,37+s*7,0,light)
  }
  box(gold,0,44,0,0,48,0)
  put(0,49,0,'lightning_rod')
}

export function observatory(g){
  cliff(g,23,23,32,31,true)
  floor(g)
  for(let i=0;i<4;i++)face(g.sub(0,0,0,i))
  dome(g)
}
