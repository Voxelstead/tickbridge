// The same front arch is previewed by mc_model, exported by Tickbridge and
// installed four times. The headroom and the solar badge are part of the build.
export function arch(){
  const pieces=[]
  function b(block,x,y,z,X=x,Y=y,Z=z){
    pieces.push({block,from:[x+7,y,z+3],...(x===X&&y===Y&&z===Z?{}:{to:[X+7,Y,Z+3]})})
  }
  for(const s of [-1,1]){
    const face=s===1?'west':'east'
    const a=4*s
    b('smooth_sandstone',a,0,-1,a+s,6,0)
    b('deepslate_bricks',a,0,-1,a+s,0,1)
    b('cut_sandstone',a,1,1,a,5,1)
    b('stripped_spruce_log',a+s,1,1,a+s,6,1)
    b('dark_oak_log[axis=z]',a+s,2,2)
    b('dark_oak_log[axis=z]',a+s,5,2)
    b('dark_oak_fence',a+s,3,2,a+s,4,2)
    b('gold_block',a,1,1)
    b('chiseled_sandstone',a,5,1)
    b('waxed_cut_copper_stairs[facing=north]',a,0,2)
    b('smooth_sandstone_stairs[facing=north,half=top]',a,4,2)
    b('smooth_sandstone',a,5,2)
    b('dark_prismarine_slab[type=top]',a,6,1,a+s,6,2)
    b('dark_oak_log[axis=z]',a+s,7,-2,a+s,7,3)
    b('iron_chain',a+s,6,3)
    b('lantern[hanging=true]',a+s,5,3)
    b('stripped_dark_oak_log',3*s,0,0,3*s,3,0)
    b('waxed_cut_copper',3*s,0,0)
    b('waxed_cut_copper',3*s,4,0)
    b('spruce_stairs[facing='+face+',half=top]',4*s,5,0)
    b('stripped_spruce_log[axis=x]',2*s,5,0,3*s,5,0)
    b('smooth_sandstone',s,6,-1,3*s,6,0)
    b('smooth_sandstone_stairs[facing='+(s===1?'east':'west')+',half=top]',s,5,0)
    b('chiseled_sandstone',2*s,6,1)
    b('stripped_spruce_log[axis=x]',3*s,7,1,5*s,7,1)
    b('dark_oak_log[axis=z]',6*s,7,-1,6*s,7,2)
    b('spruce_stairs[facing='+face+']',6*s,8,2)
    b('smooth_sandstone',s,8,0,4*s,8,0)
    b('smooth_sandstone',s,9,0,3*s,9,0)
    b('calcite',s,10,0,2*s,10,0)
    b('stripped_spruce_log',s,11,0)
    for(let i=0;i<5;i++){
      const x=(5-i)*s,y=8+i
      b('dark_prismarine',x,y,-1,x,y,1)
      b('waxed_oxidized_cut_copper_stairs[facing='+face+']',x,y+1,-1,x,y+1,1)
      b('waxed_weathered_cut_copper',x,y,2)
      b('waxed_cut_copper_stairs[facing='+face+']',x,y+1,2)
      if(i>0)b('spruce_stairs[facing='+face+',half=top]',x,y-1,2)
    }
  }
  b('smooth_sandstone',0,6,-1,0,11,0)
  b('stripped_dark_oak_log[axis=x]',-5,7,0,5,7,0)
  b('gold_block',0,6,1)
  b('waxed_cut_copper',0,12,0,0,13,2)
  b('gold_block',0,13,2)
  for(let y=-2;y<=2;y++){
    const r=2-Math.abs(y)
    b('blue_wool',-r,9+y,1,r,9+y,1)
  }
  b('gold_block',0,9,1)
  b('sea_lantern',0,9,2)
  return {size:[15,14,7],pieces}
}
