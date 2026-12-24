// Developer-only generator. Release builds include the reviewed tables.
// Inputs are the reports of SHA-256 pinned server bundles, never client assets.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname,join } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { root, modern, driver,driverVersion } from '../src/config.mjs'
import { artifact, binary, requireEula, java, vanillaBundle } from '../src/fixtures.mjs'
import { stateOf, rgb, studioBlocks } from '../src/materials.mjs'
import { sha } from '../src/core.mjs'
import { formats } from '../src/blockbench.mjs'

const versions=Object.keys(modern)
const dir=join(root,'native','data')
mkdirSync(dir,{recursive:true})
const names=entries=>Object.entries(entries).sort((a,b)=>a[1].protocol_id-b[1].protocol_id).map(([key,row],i)=>{
  assert.equal(row.protocol_id,i)
  assert(key.startsWith('minecraft:'))
  return key.slice(10)
})
const table=new Map()
const index=[]
const studio=new Set(studioBlocks())
// Empty collision alone also describes lava, tripwire and pressure plates.
// Only walk through reviewed, inert vegetation with empty boxes in every state.
const foliage=new Set(('short_grass tall_grass fern large_fern dead_bush dandelion poppy blue_orchid allium azure_bluet '+
  'red_tulip orange_tulip white_tulip pink_tulip oxeye_daisy cornflower lily_of_the_valley sunflower lilac rose_bush peony '+
  'brown_mushroom red_mushroom short_dry_grass tall_dry_grass bush firefly_bush wildflowers pink_petals').split(' '))
const air=new Set(['air','void_air','cave_air'])

// Approximate the silhouettes of architectural details with in-cell boxes.
// Missing, dynamic, crossing or non-integral geometry keeps the cube fallback.
// Movement only trusts reviewed, level surfaces with an exact one-box
// collision shape. Renderer fallbacks and fluid-filled states never qualify.
function floorHeights(data,name,states,collision){
  const slab=name.endsWith('_slab')
  const carpet=name.endsWith('_carpet')&&!name.includes('moss')
  if(!slab&&!carpet)return []
  assert(collision.length===1||collision.length===states.length,name)
  return states.map(({id,properties:p},i)=>{
    const sample=stateOf(data,id)
    assert.equal(sample.name,name)
    assert.deepEqual(sample.props,p??{})
    const shape=data.blockCollisionShapes.shapes[collision[collision.length===1?0:i]]
    const top=carpet?1:p.type==='bottom'?8:16
    const bottom=slab&&p.type==='top'?8:0
    assert.deepEqual(shape,[[0,bottom/16,0,1,top/16,1]],name+' state '+id)
    return slab&&p.waterlogged!=='false'?0:top
  })
}

function blockGeometry(data,shapes,lookup,name,states){
  function intern(parts){
    const key=JSON.stringify(parts)
    if(!lookup.has(key))lookup.set(key,shapes.push(parts))
    return lookup.get(key)
  }
  if(name==='snow')return states.map(({properties:p})=>{
    const height=Number(p.layers)*2
    assert(Number.isInteger(height)&&height>=2&&height<=16)
    return height===16?0:intern([[0,0,0,16,height,16]])
  })
  // Fence and wall collision extends above the cell. Draw posts and links
  // from the connected sides instead. Keep both confined to this voxel.
  if(/_(fence|wall)$/.test(name))return states.map(({properties:p})=>{
    const fence=name.endsWith('_fence')
    const list=fence?[[6,0,6,10,16,10]]:p.up==='true'?[[4,0,4,12,16,12]]:[]
    for(const dir of ['north','south','west','east']){
      const side=p[dir]
      if(side==='false'||side==='none')continue
      assert(['true','low','tall'].includes(side))
      const [a,b]=dir==='north'||dir==='west'?[0,8]:[8,16]
      const w=fence?1:3
      for(const [lo,hi] of fence?[[6,9],[12,15]]:[[0,side==='low'?14:16]]){
        list.push(dir==='east'||dir==='west'?[a,lo,8-w,b,hi,8+w]:[8-w,lo,a,8+w,hi,b])
      }
    }
    return list.length?intern(list):0
  })
  if(foliage.has(name))return [intern([[2,0,7,14,12,9],[7,0,2,9,12,14]])]
  const source=data.blockCollisionShapes
  const list=source?.blocks[name]
  const ids=Array.isArray(list)?list:[list]
  const original=data.blocksByName[name]
  if(!original||original.minStateId!==states[0].id||original.maxStateId!==states.at(-1).id||
    (ids.length!==1&&ids.length!==states.length))return []
  const boxes=ids.map(id=>source?.shapes[id])
  if(!boxes.some(b=>b?.length))return []
  const indices=boxes.map(box=>{
    if(!box?.length||box.length>8||box.some(b=>b.length!==6||b.some(v=>!Number.isInteger(16*v)||v<0||v>1)))return 0
    const parts=box.map(row=>row.map(v=>v*16))
    if(JSON.stringify(parts)==='[[0,0,0,16,16,16]]')return 0
    return intern(parts)
  })
  if(!indices.some(Boolean))return []
  if(ids.length>1)for(const state of states){
    const sample=stateOf(data,state.id)
    assert.equal(sample.name,name)
    assert.deepEqual(sample.props,state.properties??{},name+' state '+state.id)
  }
  return indices
}
const reportDir=v=>join(root,'runtime','reports',v)
if(process.argv.includes('--generate')){
  requireEula(process.env.TICKBRIDGE_EULA_FILE)
  for(const version of versions){
    const pin=artifact('vanilla',version),base=reportDir(version)
    const jar=await binary('vanilla-'+version+'.jar',pin)
    mkdirSync(base,{recursive:true})
    const jdk=java(25).path
    const jarTool=join(dirname(jdk),'jar'+(process.platform==='win32'?'.exe':''))
    assert.equal(spawnSync(jarTool,['xf',jar,'version.json'],{cwd:base,windowsHide:true,timeout:10000}).status,0)
    const result=spawnSync(jdk,['-XX:ActiveProcessorCount=3','-Xmx1G',...await vanillaBundle(jdk,jar,pin),
      '-DbundlerMainClass=net.minecraft.data.Main','-jar',jar,'--reports'],
      {cwd:base,windowsHide:true,stdio:'inherit',timeout:180000})
    assert.equal(result.status,0)
  }
}

// 1.20.5/6 predate Mojang's packets.json. Verify every ID and direction
// against the matching 1.21 prefix before adopting its official names.
function olderPackets(data){
  const {data:next}=driver({server:'1.21',client:'1.21.1',protocol:767,id:'261'})
  const result=JSON.parse(readFileSync(join(reportDir('1.21'),'generated','reports','packets.json')))
  for(const phase of ['configuration','play']){
    for(const [side,key] of [['toClient','clientbound'],['toServer','serverbound']]){
      const map=d=>d.protocol[phase][side].types.packet[1][0].type[1].mappings
      const rows=map(data),reference=map(next)
      const wire=result[phase][key]
      const count=Object.keys(rows).length
      for(const [id,name] of Object.entries(rows)){
        assert(+id<count)
        assert.equal(reference[id],name,phase+' '+key+' '+id)
      }
      for(const [name,row] of Object.entries(wire))if(row.protocol_id>=count){
        assert(['minecraft:custom_report_details','minecraft:server_links'].includes(name))
        delete wire[name]
      }
      assert.equal(Object.keys(wire).length,count)
    }
  }
  return result
}

for(const version of versions){
  const protocol=modern[version],base=reportDir(version)
  const info=JSON.parse(readFileSync(join(base,'version.json')))
  assert.equal(info.id,version)
  assert.equal(info.protocol_version,protocol)
  if(formats[version])assert.deepEqual(formats[version],[info.pack_version.resource_major,info.pack_version.resource_minor])
  assert(Number.isSafeInteger(info.world_version)&&info.world_version>0)
  const read=k=>JSON.parse(readFileSync(join(base,'generated','reports',k+'.json')))
  const registry=read('registries')
  const ids=k=>names(registry['minecraft:'+k].entries)
  const client=driverVersion(version)
  const {data}=driver({server:version,client,protocol,id:protocol>=778?'264':protocol>775?'263':'261'})
  const packets=protocol===766?olderPackets(data):read('packets')
  assert.equal(data.version.dataVersion,info.world_version)
  const shapes=[],lookup=new Map()
  let next=0
  const blocks=Object.entries(read('blocks')).sort((a,b)=>a[1].states[0].id-b[1].states[0].id).map(([key,b])=>{
    const name=key.slice(10),start=next
    // Report key order and value order vary across generators. Derive both
    // from the actual wire sequence, then verify every mixed-radix state.
    const props=Object.keys(b.properties??{}).map(k=>{
      const values=[...new Set(b.states.map(s=>s.properties[k]))]
      assert.deepEqual(new Set(values),new Set(b.properties[k]))
      return [k,values,b.states.findIndex(s=>s.properties[k]!==values[0])]
    }).sort((a,b)=>b[2]-a[2]).map(([k,v])=>[k,v])
    for(const state of b.states){
      assert.equal(state.id,next++)
      let sum=0
      for(const [k,values] of props)sum=sum*values.length+values.indexOf(state.properties[k])
      assert.equal(start+sum,state.id,'property order '+name)
    }
    const original=data.blocksByName[name]
    const swatch=original&&stateOf(data,original.defaultState)
    // Only trust an exact, constant full-cube collision box for walking.
    const shape=data.blockCollisionShapes?.blocks[name]
    const full=typeof shape==='number'&&JSON.stringify(data.blockCollisionShapes.shapes[shape])==='[[0,0,0,1,1,1]]'
    const safe=full&&!/magma|ice|cactus|leaves|campfire|powder_snow|slime_block|honey_block|soul_sand/.test(name)
    const collision=Array.isArray(shape)?shape:[shape]
    const through=air.has(name)||(foliage.has(name)&&original?.minStateId===start&&
      (collision.length===1||collision.length===b.states.length)&&collision.every(n=>data.blockCollisionShapes.shapes[n]?.length===0))
    const geometry=blockGeometry(data,shapes,lookup,name,b.states)
    const defaults=b.states.filter(s=>s.default)
    assert.equal(defaults.length,1,name+' default state')
    const palette=studio.has(name)&&full&&swatch?.swatch.source==='measured'
    return [name,start,safe,rgb(swatch?.swatch.top??swatch?.color??'#99918a'),props,defaults[0].id,studio.has(name),palette,through,geometry,
      floorHeights(data,name,b.states,collision)]
  })
  const value={blocks,shapes,items:ids('item'),entities:ids('entity_type'),components:ids('data_component_type'),menus:ids('menu'),
    sounds:ids('sound_event'),particles:ids('particle_type'),displays:protocol<768?[]:ids('slot_display'),
    recipes:ids(protocol<768?'recipe_serializer':'recipe_display'),
    inbound:names(packets.play.clientbound),outbound:names(packets.play.serverbound),
    config_in:names(packets.configuration.clientbound),config_out:names(packets.configuration.serverbound),states:next}
  const text=Buffer.from(JSON.stringify(value))
  // Share only identical decompressed tables. A patch can change state
  // IDs without changing the protocol number.
  const digest=sha(text)
  if(!table.has(digest)){
    const key=index.some(r=>r.protocol===protocol)?protocol+'-'+version:String(protocol)
    table.set(digest,key)
    const path=join(dir,key+'.zlib')
    if(process.argv.includes('--check'))assert.deepEqual(sha(inflateSync(readFileSync(path))),sha(text))
    else writeFileSync(path,deflateSync(text,{level:9}))
  }
  index.push({version,protocol,world:info.world_version,key:table.get(digest)})
  console.log(version,protocol,next,digest)
}
const manifest=join(dir,'releases.rs')
const entries=index.map(({version,protocol,world,key})=>'    ("'+version+'", '+protocol+', '+world+', include_bytes!("'+key+'.zlib")),')
const rust=['// Generated by tools/native-data.mjs. Do not edit by hand.',
  'pub const RELEASES: &[(&str, i32, i32, &[u8])] = &[',...entries,'];',''].join('\n')
if(process.argv.includes('--check'))assert.equal(readFileSync(manifest,'utf8').replaceAll('\r\n','\n'),rust)
else writeFileSync(manifest,rust)
