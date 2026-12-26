// The four direct and four staggered runs used in play and in the map overlay.
export const rotate=(i,[x,z])=>[[x,z],[-z,x],[-x,-z],[z,-x]][i%4]
export const wool=i=>['red','blue','yellow','lime'][i%4]+'_wool'
export const lane=(i,step)=>{
  if(i<4)return [0,-52+step]
  const x=Math.floor(step*12/27)
  return [18+x,-63+step-x]
}
