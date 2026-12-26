// Second pass after the first measured build. Directional landmarks must be
// recognizable by silhouette/insignia as well as tint, with equal hitboxes.
import {teams,mat,leaves,xyz,state,hash,rotate,stairs,slab,copper,dark,teal,jade,chain,lamp} from './canvas.mjs'

const canopies=[
  ['red_poplar','orange_poplar','yellow_poplar'],
  ['spruce','pale_oak','pale_oak'],
  ['orange_poplar','yellow_poplar','yellow_poplar'],
  ['oak','azalea','cherry']
]
// Grid marks hang at full scale on the sails. Read from top down.
export const crests=[
  ['..#..','.###.','#.#.#','##.##','.###.','..#..','.....'], // ember
  ['..##.','.##..','##...','##...','##..#','.###.','.....'], // crescent
  ['..#..','#.#.#','.###.','##.##','.###.','#.#.#','..#..'], // sun
  ['...##','.####','###.#','##.#.','#.#..','##...','#....']  // leaf
]
const ink=['yellow_wool','white_wool','brown_wool','green_wool']
const silk=['red_wool','blue_wool','yellow_wool','lime_wool']
const fishPaint=[
  ['red_concrete','red_terracotta','orange_concrete','orange_wool'],
  ['blue_concrete','blue_terracotta','light_blue_concrete','light_blue_wool'],
  ['orange_concrete','orange_terracotta','yellow_concrete','yellow_wool'],
  ['black_concrete','gray_terracotta','gray_concrete','orange_wool']
]
const fishDye=fishPaint[0]

export function livery(g,name,turn,origin){
  if(name==='sol')return
  const harbour=teams.includes(name)
  for(const [k,id] of g.cells){
    const type=state(id).name
    const [x,y,z]=rotate(xyz(k).map((v,i)=>v-origin[i]),-turn)
    if(!harbour){
      if(y<8)continue
      const shade=fishDye.indexOf(type)
      if(shade<0)continue
      let tint=fishPaint[turn][shade]
      // A vermilion crown and saddle on the otherwise sumi-patterned carp.
      if(turn===3&&(x+z< -6||x+z>2&&x+z<6)&&y>=15)tint=shade<2?'red_concrete':'orange_concrete'
      g.cells.set(k,mat(tint))
      continue
    }
    const tone=['red_poplar_leaves','orange_poplar_leaves','yellow_poplar_leaves'].indexOf(type)
    if(tone>=0){
      const cover=turn===1&&tone===2&&y>9&&hash(x,y,z,8)>.55
      g.cells.set(k,mat(cover?'white_wool':leaves(canopies[turn][tone])))
    }
    // Two-sided pattern over the folds, without punching holes in the cloth.
    if(x>=13&&x<=17&&y>=22&&y<=28&&z>=-6&&/_(wool|concrete)$/.test(type)){
      const motif=crests[turn][28-y][x-13]==='#'
      g.cells.set(k,mat(motif?ink[turn]:silk[turn]))
    }
    // Warm stained-glass fanlight, cut stone below and a readable forge.
    if(z===-9&&Math.abs(x)<=2&&y>=2&&y<=5&&type.endsWith('glass')){
      g.cells.set(k,mat(y===5-Math.abs(x)?teams[turn]+'_stained_glass':'orange_stained_glass'))
    }
  }
  if(!harbour)return
  const {put,box}=g
  // Backlit forge and bronze jambs. Keep both travel lines and the standing
  // height under the fabric clear for a player in armour.
  for(const s of [-1,1]){
    put(s*3,0,-9,'chiseled_tuff_bricks')
    put(s*3,1,-9,copper)
    put(s*3,4,-9,copper)
    put(s*3,5,-9,stairs('dark_oak',s>0?'west':'east','top'))
    box('polished_tuff',s*2,0,-9,s*2,1,-9)
    put(s*2,1,-9,'chiseled_tuff_bricks')
    put(s*2,1,-8,stairs('polished_blackstone','north'))
    put(s*2,0,-8,'polished_blackstone_bricks')
    for(let z=-5;z<=-3;z++){
      const colour=z===-4?'white':(s<0?'cyan':'orange')
      put(s*3,3,z,colour+'_wool')
      put(s*4,3,z,colour+'_wool')
      put(s*3,4,z,slab('spruce'))
      if(z!==-4){
        put(s*4,0,z,s<0?'bookshelf':'chiseled_tuff_bricks')
        put(s*4,1,z,'dark_oak_fence')
        put(s*4,2,z,'dark_oak_fence')
        put(s*3,2,z,slab(s<0?jade:copper,'top'))
      }
    }
    // An inset navigational stripe leads each arriving player to a counter.
    for(let x=2;x<=4;x++)put(s*x,-1,-4,x===3?'gold_block':s<0?'cyan_wool':'orange_wool')
    put(s*3,-1,-6,'spruce_log')
    put(s*3,-1,-2,'spruce_log')
  }
  for(let x=-1;x<=1;x++){
    put(x,0,-9,'polished_blackstone_bricks')
    put(x,1,-9,x===0?'shroomlight':'ochre_froglight')
    put(x,1,-8,'waxed_copper_grate')
    put(x,0,-8,'polished_blackstone_bricks')
    put(x,2,-8,slab(copper))
  }
  // Dedicated deposit box on the forge's upgraded-tools side.
  put(2,0,-8,'gold_block')
  for(const x of [-2,2]){
    put(x,3,-8,chain)
    put(x,2,-8,lamp)
    put(x,4,-8,stairs('dark_oak','south','top'))
  }
}
