// Tiny offline scheduler. Four harbours, four layers each, two fixed
// prerequisites. Minimize file loads + trips. The placement step touches
// the template and leaves a plan and one comparison snapshot in the LRU.
export function schedule(capacity=8){
  const cache=new Map()
  function solve(done,at,lru){
    if(done===65535)return {loads:0,trips:0,path:[]}
    const k=done+'|'+at+'|'+lru
    if(cache.has(k))return cache.get(k)
    let best
    for(let i=0;i<16;i++){
      const team=i>>2,layer=i&3
      if(done&(1<<i))continue
      if((layer===1||layer===2)&&!(done&(1<<(i-1))))continue
      const next=[...lru.filter(t=>t!==layer),layer,-1,-1].slice(-capacity)
      const rest=solve(done|(1<<i),team,next)
      const loads=rest.loads+Number(!lru.includes(layer))
      const trips=rest.trips+Number(at!==team)
      if(!best||loads+trips<best.loads+best.trips||
        (loads+trips===best.loads+best.trips&&loads<best.loads)){
        best={loads,trips,path:[i,...rest.path]}
      }
    }
    cache.set(k,best)
    return best
  }
  const plan=solve(0,-1,[])
  return {...plan,searched:cache.size}
}
