import {choose,mat,hash,between,leaves,log,slab,stairs,chain,lamp,jade,teal,copper,dark,oak,cream} from './canvas.mjs'
import {cliff,pier,shrub,finial} from './islands.mjs'

const scarlet='red_concrete',rust='red_terracotta',coral='orange_concrete'
const milk='white_concrete',sun='yellow_concrete'
const q=Math.SQRT1_2
// A koi bends up through the meridian, at 45 degrees to the map axes.
// Rasterize the body in its moving cross section to avoid diagonal holes.
export function koi(g){
  const {put,path,box,bulb,ring,get}=g
  const p=(u,v,w=0)=>[Math.round(q*(u-w)+2),Math.round(15+v),Math.round(q*(u+w)-2)]
  const spine=u=>[.018*(u+2)**2-.22*u+.45*Math.sin(.53*u),1.8*Math.sin(.29*u+.5)]
  const controls=[[-10,1,1],[-9,2,2],[-7,2.7,2.65],[-4,3.55,3.27],[-1,3.52,3.0],[3,2.55,2.12],[7,1.31,1.04],[9,1.07,1.03]]
  function radius(u){
    const i=controls.findIndex(a=>a[0]>=u)
    if(i===0)return controls[0].slice(1)
    const [a,b,c]=controls[i-1],[x,y,z]=controls[i]
    return [b+(u-a)*(y-b)/(x-a),c+(u-a)*(z-c)/(x-a)]
  }
  for(let x=-13;x<=13;x++)for(let z=-13;z<=13;z++){
    const u=q*(x+z),w=q*(z-x+4)
    if(u< -10||u>9)continue
    const [v0,w0]=spine(u),[h,b]=radius(u),f=(w-w0)/b
    for(let y=-6;y<=8;y++){
      const v=(y-v0)/h
      if(v*v+f*f>1.12)continue
      const spot=(u+6.6)**2*.14+(f+.16)**2*.73+(v-.75)**2
      const mask=spot<1.10||((u+.3)**2*.11+(Math.abs(f)-.79)**2+(v+.21)**2*1.14)<.84||
        (u>3&&u<7&&v>-.35&&Math.cos(u+v)>-.65)
      let m=v<-.55?'white_terracotta':milk
      if(mask)m=v<-.28?rust:v>.32?coral:scarlet
      if(mask&&v>.44&&hash(x,y,z)<.27)m='orange_wool'
      if(v<-.72)m='bone_block'
      put(x,15+y,z,m)
    }
  }
  const fin=(a,b,c,shade,trim)=>{
    for(let i=0;i<13;i++){
      const t=i/12
      const edge=b.map((x,j)=>Math.round(x+(c[j]-x)*t))
      path(i===0||i===12?trim:shade,[a,edge])
    }
    path(trim,[b,c])
  }
  for(const s of [-1,1]){
    fin(p(-3,0,-.8+s*1.8),p(0,-3,s*6),p(4,-2,s*5),coral,milk)
    path(rust,[p(-3,1,-1+s*2),p(0,-1,s*5),p(3,-2,s*5)])
    const eye=p(-7,1.7,-1.8+s*2.7)
    put(...eye,'black_concrete')
    put(eye[0],eye[1]+1,eye[2],sun)
    path('waxed_copper_chain',[p(-9,2,-1+s),p(-10,1,-1+s*2),p(-10,-1,-1+s*4)])
    const whisker=p(-10,-2,-1+s*4)
    put(...whisker,lamp)
    path(sun,[p(-6,4,-1+s),p(-5,5,-1+s*2),p(-3,5,-1+s*2)])
  }
  path(rust,[p(-10,2,-1),p(-10,2,-2)])
  // Dorsal ridge, forked ribbon tail and a pale edge on each fin.
  fin(p(-2,3,0),p(1,6,1),p(5,2,2),coral,'yellow_wool')
  path(coral,[p(-3,3,0),p(0,4,0),p(3,3,2),p(6,1,2)])
  const root=p(7,0,1)
  fin(root,p(13,5,-3),p(12,1,-1),scarlet,'orange_wool')
  fin(root,p(12,0,-1),p(15,-4,1),coral,milk)
  path(sun,[root,p(10,1,0),p(13,5,-3)])
  path(rust,[root,p(11,-1,1),p(15,-4,1)])
}

export function shoal(g){
  const {put,box,sub,path,ring}=g
  cliff(g,10,10,19,4)
  // Two opposing team docks and the diagonal leading to the observatory.
  pier(sub(0,0,-4,1),5,12,5,'diamond_block')
  pier(sub(4,0,0),5,12,5,'diamond_block')
  for(let x=-10;x<=9;x++)for(let z=-9;z<=10;z++){
    const d=Math.hypot(x,z)
    const ramp=x<=0&&z>=0&&Math.abs(x+z)<=3&&x>=-9&&z<=9
    const road=x<=-4&&x>=-8&&Math.abs(z+4)<=2||z>=4&&z<=8&&Math.abs(x-4)<=2
    if(d>7.05&&!ramp&&!road)continue
    box('air',x,0,z,x,4,z)
    if(d>=7.05)put(x,-2,z,'dark_oak_log')
    let stone=d<1.8?dark:d<2.5?'prismarine_bricks':d<3.2?copper:d<5.7?cream:d<6.45?jade:'cut_sandstone'
    if(d>7)stone=ramp&&x===-z?teal:'spruce_planks'
    put(x,-1,z,stone)
  }
  put(0,-1,0,'diamond_block')
  for(const a of [-1,1]){
    put(a*3,-1,0,'sea_lantern')
    put(0,-1,a*3,'sea_lantern')
  }
  // Twin fluted plinths, salt-glass halo and chains over a dry court.
  for(const [x,z] of [[-2,-7],[7,2]]){
    box('tuff_bricks',x-1,-5,z-1,x+1,-1,z+1)
    box(cream,x-1,0,z-1,x+1,1,z+1)
    box('quartz_pillar',x,2,z,x,8,z)
    for(const y of [2,6]){
      box(y===2?dark:jade,x-1,y,z-1,x+1,y,z+1)
      put(x,y,z+1,copper);put(x-1,y,z,copper)
    }
    box('cyan_stained_glass',x-1,3,z,x-1,5,z)
    box('cyan_stained_glass',x,3,z+1,x,5,z+1)
    put(x-1,1,z+1,'sea_lantern')
    box(copper,x,7,z,x,9,z)
    put(x,10,z,'gold_block')
  }
  const axis=[q,0,q],vertical=[0,1,0]
  ring(dark,[4,13,-4],[10.3,10.3],axis,vertical)
  ring(jade,[4,13,-4],[9.6,9.6],axis,vertical)
  ring('gold_block',[3,13,-3],[9.8,9.8],axis,vertical)
  box('gold_block',3,22,-3,3,23,-3)
  put(3,24,-3,'lightning_rod')
  for(const [x,z] of [[-4,-10],[10,4]]){
    box(copper,x,11,z,x,14,z)
    put(x,13,z,'sea_lantern')
    box(chain,x,8,z,x,10,z)
    put(x,7,z,lamp)
  }
  for(const [x,z] of [[-8,3],[-3,8],[6,-5],[4,-7]])shrub(g,x,z)
  for(const [x,z] of [[-6,9],[-9,6]]){
    box(oak,x,-4,z,x,0,z)
    put(x,0,z,copper);put(x,1,z,'lantern')
    path(oak,[[x,-4,z],[x+3,-8,z-3]])
  }
  koi(g)
}
