// Compare mc_view.uncover with fresh renders of every permitted edit.
// Two perspectives with different projected sizes. No game or build grant.
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync} from 'node:fs'
import {basename,join} from 'node:path'
import {offline,player,work,write} from '../asterfall/mcp.mjs'

mkdirSync(work,{recursive:true})
const name=basename(mkdtempSync(join(work,'aperture-')))
console.log(name)
const m=await offline(name)
const variants=['oak_slab[type=top]','oak_slab[type=bottom]']
const rows=[]

async function inspect(seed){
  const origin=[seed%2===0?-37:196,18,-100]
  const world=p=>p.map((v,i)=>v+origin[i])
  const cells=[[3,3,7],[4,3,7],[5,3,7],[5,3,8],[4,4,8],[3,4,7]]
  const seen=new Set()
  for(const [i,p] of cells.entries()){
    if((seed+i)%3===0)p[1]++
    if((seed*5+i)%7<3)p[2]++
    while(seen.has(p.join()))p[2]--
    seen.add(p.join())
  }
  const ids=cells.map(p=>world(p).join())
  const height=seed%5*.38
  const shots=[[.5,4.7+height,1],[7.5,2.1+height,1+seed%4]]
    .map(eye=>({eye:world(eye),focus:world([4.5,4.5,10.5]),fov:64}))
  const render=async(indices=[],block='air')=>{
    const {ref}=await m.call('model',{player,summary:true,origin,size:[9,10,14],pieces:[
      {block:'gold_block',from:[3,3,10],to:[5,5,10]},
      ...cells.map((from,i)=>({from,block:indices.includes(i)?block:'stone'}))
    ]})
    const {render:r}=await m.call('view',{player,ref,mode:'camera',width:96,shots,occlusion:true,
      coverage:[{only:['gold_block']}],...(indices.length?{}:{uncover:{max:2,variants}})})
    return {uncover:r.uncover,pixels:r.shots.map(s=>s.areas[0].pixels),
      projected:r.shots.map(s=>s.areas[0].isolatedPixels)}
  }
  const {pixels,projected,uncover}=await render()
  assert(projected.every(n=>n>0))
  assert.equal(uncover.unknown,0)
  assert.equal(uncover.variants.length,variants.length)
  // g0/p0 + g1/p1 has the same positive denominator for every edit.
  // Compare integer numerators so a tie never depends on floating point.
  const value=([a,b])=>a*projected[1]+b*projected[0]
  const key=s=>(s.cells??uncover.cells).map(([v])=>ids.indexOf(v.join())).sort()
  const removal=key(uncover)
  const checks=[]
  for(const proposal of [uncover,...uncover.variants]){
    assert.equal(proposal.omittedPixels,0)
    if(proposal!==uncover)assert.equal(typeof proposal.block,'string')
    const pick=key(proposal)
    assert(pick.length<=2&&pick.every(i=>i>=0))
    let best=0,count=0,chosen,reuseGain
    for(let i=0;i<6;i++)for(let j=i;j<6;j++){
      const move=i===j?[i]:[i,j]
      const actual=await render(move,proposal.block)
      assert.deepEqual(actual.projected,projected)
      const gain=actual.pixels.map((n,k)=>n-pixels[k])
      const score=value(gain)
      if(score>best||score===best&&move.length<count){
        best=score
        count=move.length
      }
      if(move.join()===pick.join())chosen=gain
      if(move.join()===removal.join())reuseGain=gain
    }
    assert.deepEqual(proposal.gain,pick.length?chosen:[0,0])
    assert.equal(value(proposal.gain),best)
    assert.equal(pick.length,count)
    checks.push({pick,gain:proposal.gain,reuseGain:removal.length?reuseGain:[0,0],best})
  }
  return {seed,pixels,projected,deeper:uncover.deeper,checks}
}

try{
  for(let seed=0;seed<18;seed++){
    m.phase('scene-'+seed)
    rows.push(await inspect(seed))
  }
}finally{await m.close()}
const renders=m.rows.filter(r=>r.tool==='view').length
assert.equal(renders,18*(1+3*(6+15)))
write(join(m.out,'audit.json'),{ok:true,rows,renders})
console.log('PASS',rows.length,'layouts,',renders-rows.length,'individually rendered edits')
