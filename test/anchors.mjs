// Compare every suspect coordinate, not just totals. Each packet includes a
// deliberately unsupported lantern. Paper checks the installed states in its
// server tick, then the strict mode restores the packet before ticks can run.
import assert from 'node:assert/strict'
export async function anchors({call,player,model,edit,confirm,block,profile},[x,y,z]){
  const up=[0,1,0],down=[0,-1,0],back=[-1,0,0],right=[1,0,0]
  const cases=[]
  const row=(name,providers=[],valid=true)=>cases.push({name,providers,valid})
  const pair=(name,delta,material='stone')=>{
    row(name,[[delta,material]])
    row(name,[],false)
  }
  for(const name of ['leaf_litter','dead_brain_coral[waterlogged=false]','tube_coral_fan[waterlogged=false]',
    'sea_pickle[waterlogged=false]','amethyst_cluster[facing=up]','bell[attachment=floor]','twisting_vines'])
    pair(name,down)
  for(const name of ['hanging_roots','spore_blossom','pointed_dripstone[vertical_direction=down]','cave_vines',
    'weeping_vines','amethyst_cluster[facing=down]','bell[attachment=ceiling]'])pair(name,up)
  pair('bell[attachment=single_wall,facing=east]',right)
  pair('large_amethyst_bud[facing=east]',back)
  pair('dead_tube_coral_wall_fan[waterlogged=false,facing=east]',back)
  for(const name of ['glow_lichen','resin_clump','sculk_vein']){
    const attached=name+'[east=true,up=true]'
    row(attached,[[up],[right]])
    row(attached,[[up]],false)
    row(name,[],false)
  }
  for(const name of ['dirt_path','farmland']){
    row(name)
    row(name,[[up]],false)
    row(name,[[up,'oak_fence_gate']])
  }
  for(const name of ['melon_stem','pumpkin_stem'])pair(name,down,'farmland')
  for(const name of ['crimson_roots','nether_sprouts','warped_roots','big_dripleaf'])pair(name,down,'dirt')
  row('big_dripleaf_stem',[[down,'dirt'],[up,'big_dripleaf']])
  row('big_dripleaf_stem',[[down,'dirt']],false)
  row('cave_vines',[[up,'cave_vines_plant'],[[0,2,0]]])
  row('pointed_dripstone[vertical_direction=up]',[[down,'pointed_dripstone[vertical_direction=up]'],[[0,-2,0]]])
  row('cactus',[[down,'sand'],[[0,-2,0]]])
  row('cactus',[[down,'sand'],[[0,-2,0]],[back]],false)
  row('cactus_flower',[[down,'farmland']])
  row('cactus_flower',[],false)
  pair('vine[east=true]',right)
  row('vine[east=true]',[[up,'vine[east=true]'],[[1,1,0]]])
  row('vine[east=true,west=true]',[[back]])
  row('vine',[],false)
  pair('scaffolding[distance=0]',down)
  row('scaffolding[distance=1,bottom=true]',[[right,'scaffolding[distance=0]'],[[1,-1,0]]])
  row('sugar_cane',[[down,'dirt']],false)
  for(const name of ['chorus_flower','chorus_plant']){
    pair(name,down,'end_stone')
    row(name,[[right,'chorus_plant'],[[1,-1,0],'end_stone']])
  }
  row('chorus_flower',[[right,'chorus_plant'],[[1,-1,0],'end_stone'],[back]],false)
  pair('red_mushroom',down,'mycelium')
  pair('brown_mushroom',down,'podzol')
  pair('lily_pad',down,'ice')
  if(profile!=='261'){
    pair('shelf_mushroom[facing=east]',back)
    pair('sulfur_spike[vertical_direction=down]',up)
    pair('red_shrub',down,'dirt')
  }
  const origin=[x-20,y+4,z-2],size=[40,7,5],region={origin,size,waitMs:4500}
  for(let i=0;i<cases.length;i+=7){
    const baseline=await call('survey',{player,...region})
    assert.deepEqual(baseline.palette,[['air',1400]])
    const group=cases.slice(i,i+7)
    const pieces=[block('lantern',[1,3,2])]
    const expected=[[1,3,2]]
    for(const [k,{name,providers,valid}] of group.entries()){
      const at=[6+5*k,3,2]
      pieces.push(block(name,at))
      if(!valid)expected.push(at)
      for(const [offset,material='stone']of providers)
        pieces.push(block(material,at.map((a,j)=>a+offset[j])))
    }
    const plan=await model(pieces,region)
    assert.equal(plan.plan.outsideStudioPalette,0,JSON.stringify(group))
    const {support,risks}=await call('survey',{player,ref:plan.ref,format:'support',limit:32})
    const response=await edit('apply',plan,{strict:true},'UNSUPPORTED_STRUCTURE')
    const details=JSON.stringify({group,support,risks,response})
    assert(response.rollback,details)
    assert.equal(response.unknown+response.newlyUnsupported,0,details)
    assert.equal(support.unresolved+support.noRule,0,details)
    const actual=expected.map(point=>point.map((n,j)=>origin[j]+n))
    const order=ps=>ps.sort((a,b)=>a[0]-b[0])
    assert.equal(support.unstable,actual.length,details)
    assert.equal(response.unsupported,actual.length,details)
    assert.deepEqual(order(risks.map(([at])=>at)),actual,details)
    assert.deepEqual(order(response.samples.map(({x,y,z})=>[x,y,z])),actual,details)
    await confirm(baseline)
  }
  // Both of these plants rely on the same base. One is diagonal.
  const cleared=await call('survey',{player,...region})
  const fork=await model([block('end_stone',[2,1,1]),block('chorus_plant',[2,2,1],[3,2,1])],region)
  await edit('apply',fork,{strict:true})
  await confirm(fork)
  const detached=await model([block('air',[2,1,1])],region)
  const risks=await call('survey',{player,ref:detached.ref,format:'support'})
  assert.equal(risks.support.newlyUnsupportedNeighbours,2)
  const lost=await edit('revise',detached,{strict:true},'UNSUPPORTED_STRUCTURE')
  assert(lost.rollback&&lost.newlyUnsupported===2)
  await confirm(fork)
  await edit('undo',fork,{strict:true})
  await confirm(cleared)

  // Tile 1 holds the old post, tile 2 the new one. The scaffold over
  // the gap is unchanged. Losing its only support must fail, so success
  // requires the reverse of the normal packet order.
  const span={origin:[x-32,y+4,z],size:[67,4,3],waitMs:5000}
  const empty=await call('survey',{player,...span})
  const post=i=>block('scaffolding[distance=0]',[i,2,1])
  const strict={batch:true,strict:true}
  const base=await model([block('stone',[62,1,1]),block('stone',[64,1,1]),
    post(62),block('scaffolding[distance=1,bottom=true]',[63,2,1])],span)
  await edit('apply',base,strict)
  await confirm(base)
  const remove=block('air',[62,2,1])
  const early=await edit('revise',await model([remove],span),strict,'UNSUPPORTED_STRUCTURE')
  assert(early.rollback&&early.newlyUnsupported===1)
  await confirm(base)
  const shift=await model([remove,post(64)],span)
  const moved=await edit('revise',shift,strict)
  assert.deepEqual([moved.parts,moved.changed],[2,2])
  await confirm(shift)
  assert.equal((await edit('undo',shift,strict)).changed,2)
  await confirm(base)
  await edit('undo',base,strict)
  await confirm(empty)
  return cases.length
}
