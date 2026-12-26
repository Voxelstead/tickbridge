import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { driver,loadConfig,parseArgs,root } from '../src/config.mjs'
import { parseState,stateOf,orient,roles,styles,palette } from '../src/materials.mjs'
import { compile,design } from '../src/model.mjs'
import { capture,section,modelGrid,voxels,Library } from '../src/terrain.mjs'
import { schematic,readSchematic } from '../src/schematic.mjs'
import { render } from '../src/render.mjs'
import { connect } from './client.mjs'
import lodge from '../examples/lodge.json' with {type:'json'}
import nbt from 'prismarine-nbt'

const at=[0,0,0]
const point=(paint,at=[0,0,0])=>({op:'point',at,paint})
const line=(paint,from,to)=>({op:'line',from,to,paint})
const versions={}
for(const id of ['263','261']){
  const {data}=versions[id]=driver(loadConfig(id))
  test(id+' round-trips every state and decodes each default like Prismarine Block',()=>{
    const load=createRequire(join(root,id==='263'?'':'drivers/261','package.json'))
    const Block=load('prismarine-block')(data.version.minecraftVersion)
    for(const block of data.blocksArray){
      const def=parseState(data,block.name)
      assert.equal(def.id,block.defaultState)
      const actual=Block.fromStateId(def.id).getProperties()
      assert.deepEqual(def.props,Object.fromEntries(Object.entries(actual).map(([k,v])=>[k,String(v)])))
      for(let i=block.minStateId;i<=block.maxStateId;i++)assert.equal(parseState(data,stateOf(data,i).key).id,i)
    }
  })
  test(id+' contains all registry entries, measured colors and buildable style roles',()=>{
    const c=palette(data,{style:'alpine',limit:2000})
    assert.equal(c.total,data.blocksArray.length)
    assert.equal(c.studioCount,id==='263'?1197:1080)
    assert.equal(c.results.filter(r=>r.source==='measured').length,168)
    for(const stage of ['','exposed_','weathered_','oxidized_']){
      const waxed=parseState(data,'waxed_'+stage+'cut_copper').swatch
      for(const form of ['','_stairs','_slab']){
        const inherited=parseState(data,stage+'cut_copper'+form).swatch
        assert.equal(inherited.source,'family')
        assert.deepEqual([inherited.top,inherited.side],[waxed.top,waxed.side])
      }
    }
    assert.equal(c.results.find(v=>v.name==='command_block').studio,false)
    for(const style of styles)for(const {blocks} of Object.values(roles(data,style)))
      for(const b of blocks)assert.ok(parseState(data,b).allowed,b)
    assert.equal(c.roles.floor.blocks[0],id==='263'?'poplar_planks':'oak_planks')
    const gradient=palette(data,{style:'grove',color:'#101010',toColor:'#ffffff',shape:'stairs',steps:12,limit:10})
    assert.ok(gradient.gradient.blocks.every(b=>b.endsWith('_stairs')))
    const cells=compile(data,{at,spec:design.parse({palette:{shade:gradient.gradient},steps:[line('@shade',at,[0,11,0])]})})
    assert.deepEqual(cells.map(c=>c.state.name),gradient.gradient.blocks)
  })
  test(id+' exports a lossless Sponge v3 model, including signed byte VarInts and offsets',()=>{
    const cells=compile(data,{at,spec:design.parse(lodge)})
    assert.equal(cells.length,1596)
    const grid=modelGrid(cells)
    const bytes=schematic(data,grid,at)
    const outer=nbt.simplify(nbt.parseUncompressed(gunzipSync(bytes)))
    assert.equal(outer.Schematic.Version,3)
    assert.equal(outer.Schematic.DataVersion,id==='263'?5023:4790)
    assert.deepEqual(outer.Schematic.Offset,[-13,0,-9])
    const plain=g=>[...voxels(data,g)].map(c=>c.at.join()+':'+c.state.key)
    assert.deepEqual(plain(readSchematic(data,bytes)),plain(grid))
    const many=modelGrid(data.blocksArray.slice(1,201).map((b,i)=>({at:[i%20,Math.floor(i/20),-3],state:parseState(data,b.name)})))
    assert.deepEqual(plain(readSchematic(data,schematic(data,many,at))),plain(many))
  })
}
const {data,Vec3}=versions['263']
const build=(steps,props={},extra={})=>compile(data,{at,spec:design.parse({steps,...props}),...extra})
test('detached copies use the original pivot, independent of the sparse bounds and the live site',()=>{
  const p={live:{registry:data,game:{dimension:'overworld'}},cfg:{id:'263'},journal:{session:'a'},epoch:1}
  const library=new Library()
  const at=[-32,156,102]
  const spec=design.parse({steps:[point('oak_log[axis=x]',[-6,0,-2]),point('stone',[0,9,2])]})
  const src=library.model(p,{at,spec,detached:true})
  const copy=library.model(p,{at,spec:design.parse({}),source:src.ref,detached:true})
  assert.equal(src.digest,copy.digest)
  assert.equal(copy.diff.ready,false)
  const g=library.get(p,copy.ref)
  assert.deepEqual([...voxels(data,g,'anchor')].map(c=>c.at),[[-6,0,-2],[0,9,2]])
  assert.deepEqual([...voxels(data,g,true)].map(c=>c.at),[[0,0,0],[6,9,4]])
  const turn=library.model(p,{at,spec:design.parse({}),source:copy.ref,mirror:true,rotate:90,detached:true})
  const cells=[...voxels(data,library.get(p,turn.ref),'anchor')]
  assert.deepEqual(cells.map(c=>c.at),[[2,0,6],[-2,9,0]])
  assert.equal(cells[0].state.props.axis,'z')
  assert.throws(()=>library.model(p,{at,spec,detached:true,foundation:{}}),{code:'FOUNDATION_REQUIRES_SITE'})
})
test('mixed-radix state properties fail closed and transformations are reversible',()=>{
  for(const name of ['no_such_block','stone[axis=x]','spruce_stairs[facing=up]','oak_log[axis=x,axis=x]',
    'iron_bars[west=maybe]','snow[layers=0]','constructor'])assert.throws(()=>parseState(data,name))
  const s=parseState(data,'spruce_stairs[facing=west,half=top,shape=outer_left]')
  assert.equal(orient(data,s,1,true).props.facing,'south')
  assert.equal(orient(data,s,1,true).props.shape,'outer_right')
  assert.equal(orient(data,orient(data,s,1,true),1,true).id,s.id)
  assert.equal(orient(data,parseState(data,'oak_log[axis=x]'),1,false).props.axis,'z')
  assert.equal(orient(data,parseState(data,'oak_sign[rotation=4]'),1,true).props.rotation,'0')
  assert.equal(orient(data,parseState(data,'glass_pane[east=true]'),1,false).props.south,'true')
  assert.equal(orient(data,parseState(data,'rail'),1,false).props.shape,'east_west')
  assert.equal(orient(data,parseState(data,'rail[shape=north_west]'),0,true).props.shape,'north_east')
  assert.equal(orient(data,parseState(data,'oak_shelf[side_chain=left]'),0,true).props.side_chain,'right')
  for(const name of ['pink_petals','wildflowers','leaf_litter']){
    const count=name==='leaf_litter'?'segment_amount':'flower_amount'
    const expected=['east','south','west','north']
    for(let n=1;n<=4;n++){
      const state=parseState(data,name+'[facing=north,'+count+'='+n+']')
      const reflected=orient(data,state,0,true)
      assert.equal(reflected.props.facing,expected[n-1])
      assert.equal(orient(data,reflected,0,true).id,state.id)
    }
  }
})
test('all solid brushes obey physical bounds and later steps cut only the plan',()=>{
  for(const op of ['box','cylinder','ellipsoid','arch','roof']){
    const shape=build([{op,from:[-4,-2,-4],to:[4,3,4],paint:op==='roof'?'oak_stairs':'stone'}])
    assert.ok(shape.length>12)
    assert.ok(shape.every(c=>c.at.every((v,i)=>v>=(i===1?-2:-4)&&v<=(i===1?3:4))))
    if(op==='roof'){
      assert.equal(shape.find(c=>c.at[0]===-4).state.props.facing,'east')
      assert.equal(shape.find(c=>c.at[0]===4).state.props.facing,'west')
    }
  }
  const shape={op:'box',paint:'stone',from:at,to:[2,2,2]}
  for(const [fill,n] of Object.entries({solid:27,shell:26,walls:24,edges:20}))assert.equal(build([{...shape,fill}]).length,n)
  assert.equal(build([shape,point('air',[1,1,1])]).length,26)
  assert.throws(()=>build([{...shape,from:[-64,-64,-64],to:[64,64,64]}]),{code:'COMPLEXITY_LIMIT'})
  assert.throws(()=>build([point('@missing')]),{code:'UNKNOWN_ROLE'})
  assert.throws(()=>build([point('@x')],{palette:{x:{blocks:['stone'],weights:[1,2]}}}),{code:'WEIGHT_COUNT'})
  assert.throws(()=>build([point('air')]),{code:'EMPTY_MODEL'})
})
test('seeded palettes respect transforms, repetition, explicit properties and connected details',()=>{
  const steps=[{...line('@wall',at,[0,8,0]),repeat:{step:[2,0,0],count:6}}]
  const ids=g=>g.map(c=>c.state.id)
  assert.deepEqual(ids(build(steps)),ids(build(steps)))
  assert.notDeepEqual(ids(build(steps)),ids(build(steps,{seed:77})))
  const cells=build([line('iron_bars',at,[2,0,0]),point('glass_pane[north=true]',[3,0,0]),point('oak_door',[5,0,0]),
    point('red_bed',[7,0,0]),point('spruce_leaves',[9,0,0])])
  assert.equal(cells.length,9)
  const props=pos=>cells.find(c=>c.at.join()===pos).state.props
  assert.equal(props('1,0,0').west,'true')
  assert.equal(props('3,0,0').west,'false')
  assert.equal(props('5,1,0').half,'upper')
  assert.equal(props('7,0,-1').part,'head')
  assert.equal(props('9,0,0').persistent,'true')
  assert.throws(()=>build([point('oak_door'),point('stone',[0,1,0])]),{code:'DETAIL_OVERLAP'})
})
test('negative chunk positions, unknown cells and cross sections survive a compact snapshot',()=>{
  const p={driver:{Vec3},live:{registry:data,entity:{position:new Vec3(0,0,0)},game:{minY:-64,height:384},
    world:{getColumnAt:pos=>pos.x<0?undefined:{getBlockStateId:q=>q.y===0?data.blocksByName.stone.defaultState:0}}}}
  const g=capture(p,{origin:[-1,-1,0],size:[4,3,1]})
  assert.deepEqual(section(data,g,{axis:'z',level:0}).rows,['? .*3','? 0*3','? .*3'])
  assert.throws(()=>schematic(data,g),{code:'INCOMPLETE_SOURCE'})
})
test('image preview honors clipping and camera direction without hidden textures',()=>{
  const g=modelGrid(build([point('stone'),point('brick_slab',[0,1,0]),point('oak_log',[2,0,1])]))
  const a=render(data,g,{width:320}),b=render(data,g,{width:320,view:'ne',ceiling:0})
  assert.equal(a.image.readUInt32BE(16),320)
  assert.equal(b.blocks,2)
  assert.notDeepEqual(a.image,b.image)
  assert.throws(()=>render(data,g,{ceiling:-1}),{code:'EMPTY_VIEW'})
})
test('Studio is opt-in and cannot be attached to a target',async()=>{
  assert.throws(()=>parseArgs(['--studio','--target',join(root,'examples/target.json')]),{code:'NOT_MANAGED'})
  assert.throws(()=>parseArgs(['--static-plot']),{code:'STUDIO_REQUIRED'})
  const {client,call}=await connect('--compact')
  try{
    assert.ok(!(await client.listTools()).tools.some(t=>t.name==='mc_construct'))
    await call('model',{player:'LabAlice',at,spec:{steps:[{...point('stone'),command:'x'}]}},'INVALID_ARGUMENTS')
  }finally{await client.close()}
})
test('perspective probes select the visible cell and ignore an occluded block',()=>{
  const g=modelGrid(build([point('oak_planks'),point('iron_block',[0,0,1])]))
  const view=render(data,g,{view:'eye',width:320,eye:[.5,.5,4],focus:[.5,.5,0]})
  assert.equal(view.probes[4].state,'iron_block')
  assert.equal(view.probes[4].depth,2)
  assert.equal(view.visiblePixels.oak_planks,undefined)
  const reverse=render(data,g,{view:'eye',width:320,eye:[.5,.5,-2],focus:[.5,.5,0]})
  assert.equal(reverse.probes[4].state,'oak_planks')
})
