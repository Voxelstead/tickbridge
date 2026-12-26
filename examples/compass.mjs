// Inlay a two-tone compass rose on a convex shield. Only the pixels come
// from the drawing. mc_view finds the corresponding 3D cells and mc_model
// carries their sparse mask back to the original coordinates.
const origin=[-21,10,-11]
const dome=(r,depth,block,patch)=>{
  const rows=[0,1,3,7,r-4,r,r+4,2*r-7,2*r-3,2*r-1,2*r]
  const rings=rows.map(i=>{
    const f=Math.sqrt(1-((i-r)/(r+.4))**2)
    return [21,21-r+i,11,Math.round((r+.25)*f*100)/100,Math.round(depth*f*100)/100]
  })
  return {block,shape:'loft',rings,patch}
}
export const blue=['blue_concrete','blue_terracotta','blue_wool']
export const shield={origin,size:[43,43,23],summary:true,pieces:[
  dome(20,5,'dark_prismarine'),dome(19,5.6,'yellow_terracotta'),
  dome(18,6.1,'gold_block'),dome(17,7.2,'oxidized_cut_copper'),
  dome(16,9,blue,{seed:71,size:4}),
  ...Array.from({length:16},(_,i)=>{
    const a=i*Math.PI/8,x=Math.round(21+18.55*Math.cos(a)),y=Math.round(21+18.55*Math.sin(a))
    return {block:i%4?'cut_copper':'sea_lantern',from:[x,y,9],to:[x,y,13]}
  })
]}
export const front={eye:[.5,31.5,-54.5],focus:[.5,31.5,.5],fov:74}
export const showcase={mode:'camera',shots:[front,{...front,eye:[-38,33,-39]}],width:512}
export const rose=[[0,-17],[3,-7],[12,-12],[7,-3],[17,0],[7,3],[12,12],[3,7],
  [0,17],[-3,7],[-12,12],[-7,3],[-17,0],[-7,-3],[-12,-12],[-3,-7]]
  .map(([x,y])=>[+(.5+x/96).toFixed(4),+(.5+y/54).toFixed(4)])

// No stamp is sent unless the selection produced a real template.
export async function inlay(call,player,ref,{width=384,polygon=rose,only=blue,block='gold_block',minFill,pieces}={}){
  const view=await call('view',{player,mode:'camera',width,ref,shots:[front],
    coverage:[{only}],extract:{polygon,minFill}})
  const mask=view.render.extract
  if(!mask.ref)throw Error(mask.reason??'No visible inlay cells')
  const stamp={ref:mask.ref,at:mask.origin.map((v,k)=>v-origin[k]),replace:only.map(b=>[b,block])}
  const plan=await call('model',{player,summary:true,template:{ref,at:origin},stamps:[stamp],pieces})
  return {plan,cells:mask.cells,pixels:mask.pixels}
}

export async function compass(call,player){
  const base=await call('model',{player,...shield})
  const first=await inlay(call,player,base.ref,{minFill:50})
  // Eight triangles meet in the centre. Retint only the gold in their path.
  const polygon=Array.from({length:8},(_,i)=>[[.5,.5],rose[2*i],rose[2*i+1]]).flat()
  const second=await inlay(call,player,first.plan.ref,{polygon,only:['gold_block'],
    block:'smooth_sandstone',minFill:50,pieces:[
      {block:'yellow_terracotta',from:[19,20,1],to:[23,22,2]},
      {block:'yellow_terracotta',from:[20,19,1],to:[22,23,2]},
      {block:'light_blue_terracotta',from:[20,20,1],to:[22,22,1]},
      {block:'oxidized_copper',from:[20,21,0],to:[22,21,1]},
      {block:'oxidized_copper',from:[21,20,0],to:[21,22,1]},
      {block:'diamond_block',from:[21,21,0]}
    ]})
  return {base,plan:second.plan,painted:[first.cells,second.cells]}
}
