// Compare the native tools with the historical server audit, the independent
// route solver and the three complete captures. No game connection required.
import assert from 'node:assert/strict'
import {basename,join} from 'node:path'
import {offline,player,sha,totals,write} from '../asterfall/mcp.mjs'
import {teams,rotate,Y,D,side,state} from '../asterfall/canvas.mjs'
import {outline} from './silhouette.mjs'
import {rgb} from '../../test/rgb.mjs'
import {generate} from '../asterfall/tiles.mjs'
import {study,origin,inputs} from './input.mjs'

const {out,files,parts,cells}=await inputs('analysis',['first','review','play'])
const layers=generate(join(out,'layers'),parts.review)
const m=await offline(basename(out),{read:{...files,...layers.read}})
const {call,phase}=m
const report={images:[]}
const survey=args=>call('survey',{player,...args})
const compare=(ref,against,args)=>call('compare',{player,ref,against,limit:1,...args})
async function verifySupport(label,args){
  const data=await survey({...args,format:'support',limit:128})
  const expected=study.play.support[label]
  assert.equal(data.support.blocks,expected.checked)
  assert.equal(data.support.unresolved,0)
  assert.equal(data.support.unstable,expected.unsupported)
  const points=(data.risks??[]).filter(r=>r[5]==='unstable').map(r=>r[0].join())
  assert.deepEqual(points.sort(),expected.points.map(p=>p.join()).sort())
  return data
}

async function routes(ref){
  phase('routes')
  for(const [i,t] of teams.entries()){
    const team=(x,z)=>rotate([x,Y,z],i)
    const targets={forge:team(0,-D-7),shop:team(-3,-D-4),upgrades:team(3,-D-4),bed:team(0,-D+7),
      dock:team(0,-D+20),left:team(18,-D+7),right:team(-18,-D+7),centre:[0,Y,0],
      clockwise:team(side,-side),counter:team(-side,-side)}
    const goals=study.arena.playable.routes.filter(row=>row.team===t)
    const at=goals.map(row=>targets[row.name])
    const {paths}=await call('path',{player,ref,from:team(0,-D-4),at,bridge:true})
    assert.equal(paths.length,10)
    assert.deepEqual(paths.map(p=>[p.missing,p.steps]),goals.map(g=>[g.blocks,g.steps]))
  }
}

// Reuse the observed cameras with absolute world coordinates. Compare
// per-state coverage against the surveyed cell and all its neighbours.
async function sight(ref){
  phase('focus')
  const history=study.scene.sight
  assert.equal(history.source,study.readback.atlas2.digest)
  const camera=({eye,focus,fov})=>{
    const point=([x,y,z])=>[x,y+Y,z]
    return {eye:point(eye),focus:point(focus),fov}
  }
  const lens={player,ref,mode:'camera',width:512}
  const gate={...lens,...camera(history.frames[0])}
  const uv=([x,y])=>[(x+.5)/512,(y+.5)/288]
  const picks=[[.5,.5],...study.scene.before.differences.map(uv)]
  const {render:r}=await call('view',{...gate,picks,cutouts:true,glass:true})
  const [p,...edges]=r.picks
  assert.deepEqual(p.hit.at,[0,97,80])
  assert.equal(p.hit.state,study.scene.after.probe.state)
  assert.deepEqual(edges.map(e=>e.hit),[null,null])
  // Verify the original crop and the entire volume at exactly the same
  // eye and resolution. A clear ray in the crop is not proof of empty sky.
  const {origin,size}=study.scene.start
  const clipped=await call('model',{player,summary:true,origin,size,extract:{ref,includeAir:true}})
  const inspect=async(source,label)=>{
    let pixels,checksum
    const {render}=await call('view',{...gate,ref:source,pick:[.5,.5],image:true},
      {image:process.argv.includes('--portfolio')?label:undefined,
        consume:b=>{pixels=rgb(b,512,288);checksum=sha(b)}})
    const {surface,unknown,exited,outside}=render.coverage
    assert.equal(unknown+outside,0)
    assert.equal(surface+exited,512*288)
    return {pixels,checksum,hit:render.probe.hit,ray:render.ray,surface,exited}
  }
  const near=await inspect(clipped.ref,'north-crop')
  const far=await inspect(ref,'north-scene')
  assert.equal(near.hit,null)
  assert.equal(near.ray.stop,'boundary')
  assert.equal(near.ray.point[2],origin[2]+size[2])
  assert.equal(far.ray.stop,'surface')
  assert.deepEqual(far.hit,study.scene.join.centre)
  let added=0
  for(let i=0;i<near.pixels.length;i+=3){
    const c=near.pixels.readUIntBE(i,3)
    if(c!==far.pixels.readUIntBE(i,3)){
      assert.equal(c,0xe2eaf0,'known foreground changed')
      added++
    }
  }
  const extent={retained:near.surface,added,empty:far.exited,crop:near.checksum,scene:far.checksum}
  assert.equal(near.surface+added,far.surface)
  const shapes=outline(cells.review,far.pixels)
  const removed=shapes.iron+shapes.copper
  assert.equal(near.surface,study.scene.join.retained)
  assert.equal(added+removed,study.scene.join.added)
  assert.equal(far.exited,study.scene.join.empty+removed)
  Object.assign(extent,shapes)
  const forks=history.frames.filter(row=>row.view==='fork')
  const spots=[]
  const air=await call('model',{player,summary:true,size:[1,1,1],pieces:[{from:[0,0,0],block:'air'}]})
  const slab=await call('model',{player,summary:true,size:[1,1,1],pieces:[{from:[0,0,0],block:'dark_prismarine_slab[type=bottom]'}]})
  for(const row of forks){
    const at=rotate([42,Y-1,-42],row.i)
    const area=[-6,6].map(n=>at.map((v,k)=>v+(k===1?(n<0?-1:25):n)))
    const coverage=[area,{area,only:['diamond_block']},[at,at]]
    const {render:{coverage:v}}=await call('view',{...lens,...camera(row),coverage,blockers:4,contrast:true})
    const [scene,resource,cell]=v.areas
    assert.deepEqual(resource,cell)
    assert.equal(resource.pixels,row.counters.diamond)
    assert(resource.isolatedPixels>resource.pixels)
    assert(scene.pixels>1000*resource.pixels)
    // Inspect the four largest blockers independently. Some are in
    // front of a second obstacle and hide far more than they can reveal.
    const preview=async blocks=>{
      const layers=[{ref},...blocks.map(([origin])=>({ref:air.ref,origin,overlay:true}))]
      const {render:{coverage:v}}=await call('view',{...lens,ref:undefined,before:ref,
        ...camera(row),scene:layers,coverage:[coverage[1]]})
      const {pixels,delta}=v.areas[0]
      assert.equal(delta.uncertain+delta.lost+delta.replaced,0)
      assert.equal(delta.gained,pixels-resource.pixels)
      return delta.gained
    }
    const gains=[]
    for(const entry of resource.blockers){
      const gain=await preview([entry])
      assert.equal(entry[3],gain)
      assert.equal(entry[4],0)
      gains.push(gain)
    }
    const joint=await preview(resource.blockers)
    assert(joint>=gains.reduce((a,b)=>a+b,0))
    // Find joint obstructions and test whether a less invasive shape
    // change retains the projected gain and traversable footing.
    const upper=[area[0].map((v,i)=>i===1?Y:v),area[1]]
    const floor=area.map(p=>[p[0],Y-1,p[2]])
    const inspect=(ref,opts)=>call('view',{...lens,...camera(row),ref,coverage:[coverage[1],upper],...opts})
    const variant='dark_prismarine_slab[type=bottom]'
    const {render:{uncover}}=await inspect(ref,{uncover:{max:4,variants:[variant,'dark_prismarine_slab[type=top]']}})
    assert.deepEqual(uncover.variants[0].gain,uncover.gain)
    assert(uncover.variants[0].sameCells)
    assert(uncover.variants[1].gain[0]<uncover.gain[0])
    assert.deepEqual(uncover.gain,[17])
    assert.equal(uncover.unknown+uncover.omittedPixels,0)
    const guard=await inspect(ref,{coverage:[coverage[1],floor],uncover:{max:8}})
    assert.deepEqual(guard.render.uncover.cells,[])
    const cells=uncover.cells
    assert(cells.length===4&&cells.every(([[,y]])=>y===Y-1))
    const path=async(ref,dy)=>(await call('path',{player,ref,from:[at[0],Y,at[2]],at:cells.map(([[x,y,z]])=>[x,y+dy,z])})).paths
    const old=await path(ref,1)
    assert(old.every(p=>p.ok))
    const alternatives=[]
    for(const part of [air,slab]){
      const layers=[{ref},...cells.map(([origin])=>({ref:part.ref,origin,overlay:true}))]
      const candidate=await inspect(undefined,{scene:layers,before:ref})
      const [goal,crest]=candidate.render.coverage.areas
      assert.equal(goal.delta.gained,uncover.gain[0])
      assert.equal(goal.delta.lost+goal.delta.uncertain+goal.delta.replaced,0)
      assert.equal(crest.delta.lost+crest.delta.uncertain+crest.delta.replaced,0)
      const route=await path(candidate.ref,part===air?1:.5)
      assert(route.every(p=>part===air?!p.ok&&p.reason==='support':p.ok))
      alternatives.push({pixels:goal.pixels,visibleCrest:crest.pixels,paths:route.filter(p=>p.ok).length})
    }
    spots.push({at,area,pixels:scene.pixels,resource,gains,joint,uncover,alternatives})
  }
  assert.equal(spots.length,4)
  const {render:{shots}}=await call('view',{...lens,shots:history.frames.slice(0,7).map(camera),
    coverage:[[[0,Y,-64],[0,Y,-63]],[[42,Y-1,-42],[42,Y-1,-42]]],occlusion:true})
  assert.equal(m.rows.at(-1).mediaB??0,0)
  assert.equal(shots[0].areas[0].pixels,history.frames[0].counters.bed)
  assert.equal(shots[5].areas[1].pixels,2)
  report.sight={p,edges,extent,spots,shots}
  if(!process.argv.includes('--portfolio'))return
  phase('portfolio')
  const studio={...lens,studioLight:true,width:1024,samples:4,cutouts:true,glass:true}
  await call('view',{...studio,...camera(history.frames[0])},{image:'approach'})
  await call('view',{...studio,...camera(forks[0])},{image:'fork'})
  await call('view',{...lens,...camera(forks[0]),image:'visibility',coverage:[{area:spots[0].area,only:['diamond_block']}]},{image:'blockers'})
  await call('view',{...studio,mode:'iso',angle:[22.5,36],fit:true},{image:'layout'})
  await call('view',{...studio,width:512,shots:history.frames.slice(0,7).map(camera)},{image:'harbour'})
}

async function materials(ref){
  phase('materials')
  // Independently decode all occupied cells. The counts in the MCP
  // report must be global even though only five rows are requested.
  const counted=new Map()
  const bySource={}
  for(const id of cells.play.values()){
    const {name,swatch:{source}}=state(id)
    const group=bySource[source]??={types:0,blocks:0}
    group.blocks++
    if(!counted.has(name))group.types++
    counted.set(name,(counted.get(name)??0)+1)
  }
  const {materials,next}=await survey({ref,format:'materials',limit:5})
  const base=study.design.palette
  assert.equal(next,5)
  assert.equal(materials.total,base.names)
  assert.equal(materials.blocks,base.all)
  assert.deepEqual(materials.bySource.measured,{types:base.eligible,blocks:base.covered})
  assert.deepEqual(materials.bySource,bySource)
  for(const [name,n] of materials.rows)assert.equal(counted.get(name),n)
  const shots=study.scene.sight.frames.slice(0,7).map(({eye,focus,fov})=>{
    const point=([x,y,z])=>[x,y+Y,z]
    return {eye:point(eye),focus:point(focus),fov}
  })
  const {render}=await call('view',{player,ref,mode:'camera',shots,width:512,materials:3})
  assert.equal(m.rows.at(-1).mediaB??0,0)
  for(const frame of render.shots){
    const sample=frame.materials
    assert.equal(sample.firstHitPixels,frame.surface)
    assert.equal(frame.unknown,0)
    assert.equal(Object.values(sample.byFamily).reduce((a,b)=>a+b),frame.surface)
    assert.equal(Object.values(sample.bySource).reduce((v,b)=>v+b.firstHitPixels,0),frame.surface)
    assert(sample.rows.every(([key])=>counted.has(key)))
  }
  const ramps=[]
  const colors=[[[55,70,88],[232,193,138]],[[41,71,81],[102,202,172]],[[94,39,55],[255,190,131]]]
  for(const [i,[color,toColor]] of colors.entries()){
    const {constrained,current,families}=base.ramps[i]
    const q={kind:'palette',limit:1,color,toColor,steps:7,families,familyCost:4}
    const result=await call('registry',q)
    const {gradient,errorOklab100,nearestBeforeFamilyFilter}=result
    assert.deepEqual(gradient,constrained.blocks)
    for(const [t,h] of [[errorOklab100,constrained],[nearestBeforeFamilyFilter,current]]){
      assert.deepEqual(t,{rms:h.rms,max:h.max,familyChanges:h.switches})
    }
    ramps.push({gradient,errorOklab100,nearestBeforeFamilyFilter})
  }
  report.materials={all:materials,frames:render.shots.map(s=>s.materials),ramps}
}

async function frames(ref){
  phase('camera')
  const {components,connectivity}=await survey({ref,format:'components'})
  assert.equal(connectivity.count,9)
  const coverage=components.map(c=>[c[1],c[2]])
  assert.equal(coverage.length,9)
  const params={player,ref,mode:'iso',occlusion:true,coverage,width:512}
  async function view(fit,angle,name){
    const {render:r}=await call('view',{...params,angle,fit,image:!!name,studioLight:!!name},{image:name})
    const {areas,surface}=r.coverage
    const fractions=areas.map(v=>v.pixels/v.isolatedPixels)
    const row={angle:r.angle,fit,candidates:r.selection?.candidates,size:[r.width,r.height],
      surface,smallest:Math.min(...areas.map(v=>v.pixels)),mean:fractions.reduce((x,y)=>x+y)/fractions.length,
      min:Math.min(...fractions)}
    report.images.push(row)
    return row
  }
  for(const fit of [false,true]){
    const pick=await view(fit,'auto',fit?'fit':'box')
    const frozen=await view(fit,pick.angle)
    assert.deepEqual({...pick,candidates:undefined},frozen)
    assert(pick.min>.8)
  }
  if(process.argv.includes('--sweep')){
    phase('comparison')
    for(const j of [15,25,32,40,47,55,66]){
      for(let i=0;i<45;i+=2.5)await view(true,[i,j])
    }
  }
}

try{
  phase('audit')
  const first=await survey({scene:'first',origin,format:'brief'})
  const review=await verifySupport('review',{scene:'review',origin})
  const plan=await compare(first.ref,review.ref,{visits:true})
  assert.equal(plan.changed,3051)
  assert.equal(plan.regions.reduce((n,r)=>n+r.changes,0),3051)
  assert.equal(plan.regions.reduce((n,r)=>n+r.adds,0),140)
  assert(plan.visits.minimum)
  assert(plan.visits.route.length<=4)
  report.revision=plan
  const stack=await verifySupport('review',{scene:layers.tiles.map(({name})=>({name})),assumeAir:true})
  const proof=await compare(review.ref,stack.ref)
  assert(proof.equal)
  assert.equal(proof.compared,2588119)
  assert.equal(stack.layers.dependencies,270)
  assert.equal(stack.layers.outOfOrder,270)
  report.layers=stack.layers
  report.review=review.support
  // Work from the frozen review before the final scene takes its place.
  await sight(review.ref)
  const play=await verifySupport('play',{scene:'play',origin})
  report.play=play.support
  await routes(play.ref)
  await materials(play.ref)
  await frames(play.ref)
  report.ok=true
}finally{
  await m.close()
  report.routes=totals(m.rows.filter(r=>r.phase==='routes'))
  write(join(out,'audit.json'),report)
}
console.log('PASS 3 maps, 40 unsupported -> 0, 40 routes,',report.revision.regions.length,
  'regions,',report.revision.visits.route.length,'visits,',report.images.length,'views')
console.log(JSON.stringify(report.images.slice(0,4)))
