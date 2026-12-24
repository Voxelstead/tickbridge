import delta from './delta.json' with {type:'json'}
import { requireThat } from '../../src/core.mjs'

// A process-local adapter for the pinned 26.3 Prismarine fork. No edits to
// node_modules or another driver's protocol tables. Use only in a dedicated
// stdio process. Registry insertions come from Mojang's --reports generator.
// Both pinned bundles emit byte-identical block, registry and packet reports.
export const releases={'26.4':[778,5136],'26.4.1':[779,5141]}
const label=name=>name.split('_').map(s=>s[0].toUpperCase()+s.slice(1)).join(' ')
function extend(rows,key,make=()=>({})){
  const copy=rows.filter(v=>!delta[key].remove.includes(v.name))
  for(const {id,name} of delta[key].insert)copy.splice(id,0,{name,displayName:label(name),...make(name)})
  return copy.map((v,id)=>({...v,id}))
}
function remap(map,key){
  const rows=extend(Object.values(map).map(name=>({name})),key)
  return Object.fromEntries(rows.map(({id,name})=>[id,name]))
}
function protocol264(base){
  const p=structuredClone(base)
  const play=p.play.toClient.types
  play.SpawnInfo[1]=play.SpawnInfo[1].filter(f=>!['hashedSeed','isDebug'].includes(f.name))
  const login=p.login.toClient.types
  // 778 negotiates compression before login success, then enables it only
  // after the uncompressed acknowledgement.
  login.packet[1][0].type[1].mappings['0x03']='setup_compression'
  login.packet[1][1].type[1].fields.setup_compression='packet_compress'
  login.packet_success[1].push({name:'options',type:'u8'})
  for(const {state,side,name,id} of delta.packets){
    const t=p[state][side].types
    const names=Object.values(t.packet[1][0].type[1].mappings)
    names.splice(id,0,name)
    t.packet[1][0].type[1].mappings=Object.fromEntries(names.map((s,i)=>['0x'+i.toString(16).padStart(2,'0'),s]))
    t.packet[1][1].type[1].fields[name]='packet_'+name
    // Command trees and additive motion are not used by the conformance driver.
    t['packet_'+name]=name==='apply_options'?['container',[{name:'options',type:'u8'}]]:
      name==='options_applied'?['container',[]]:'restBuffer'
  }
  const slots=p.types.SlotComponentType[1],particles=p.types.Particle[1][0].type[1]
  slots.mappings=remap(slots.mappings,'data_component_type')
  particles.mappings=remap(particles.mappings,'particle_type')
  return p
}

export function register264(load,client='26.4'){
  requireThat(Object.hasOwn(releases,client),'DRIVER_MISMATCH')
  const [protocol,dataVersion]=releases[client]
  const version={minecraftVersion:client,majorVersion:client,version:protocol,dataVersion,usesNetty:true,releaseType:'release'}
  const tables=load('minecraft-data/data.js').pc
  if(tables[client])return
  const mc=load('minecraft-data')
  const base=tables['26.3']
  requireThat(base.version.version===777,'DRIVER_MISMATCH')
  const items=extend(base.items,'item',()=>({stackSize:64}))
  const itemIndex=new Map(items.map(item=>[item.name,item.id]))
  const itemId=old=>itemIndex.get(base.items[old]?.name)
  let state=0
  const blocks=extend(base.blocks,'block',()=>({diggable:false,boundingBox:'block',transparent:false,
    hardness:-1,material:'default',drops:[],filterLight:15,emitLight:0})).map(block=>{
    const change=delta[block.name]
    const count=change?.count??block.maxStateId-block.minStateId+1
    const min=state
    state+=count
    return {...block,states:change?.states??block.states,minStateId:min,maxStateId:state-1,
      defaultState:min+(change?.offset??block.defaultState-block.minStateId),
      drops:block.drops.map(itemId).filter(Number.isInteger),harvestTools:undefined}
  })
  const entities=extend(base.entities,'entity_type',()=>({type:'other',metadataKeys:[]})).map(e=>({...e,internalId:e.id}))
  const blockCollisionShapes=structuredClone(base.blockCollisionShapes)
  const shapes=blockCollisionShapes.blocks
  for(const {name} of delta.block.insert){
    const form=name.split('_').at(-1)
    // Keep unmodelled ice hazards impassable to path planning.
    shapes[name]=shapes[['slab','stairs','wall'].includes(form)?'stone_brick_'+form:'stone']
  }
  const data={...base,blocks,blockCollisionShapes,entities,items,particles:extend(base.particles,'particle_type'),
    foods:base.foods.map(f=>({...f,id:itemId(f.id)})),recipes:{},sounds:[],protocol:protocol264(base.protocol),
    effects:extend(base.effects,'mob_effect'),version:{...version,majorVersion:'26.3'}}
  // The chunk format is still the 26.3 implementation. The actual wire
  // version, item IDs and state IDs above are all 26.4.
  tables[client]=data
  mc.versions.pc.unshift(version)
  mc.versionsByMinecraftVersion.pc[client]=version
  mc.postNettyVersionsByProtocolVersion.pc[protocol]=[version]
  load('mineflayer/lib/version.js').latestSupportedVersion=client
}

export function negotiate264(client){
  // The upstream fork guards this rule only for 26.3. After the acknowledgement
  // a second position in the same tick is rejected by protocol 778 as well.
  const send=client.write
  let positioned=false
  client.write=function(name,data){
    if(name==='tick_end')positioned=false
    if(name==='position'||name==='position_look'){
      if(positioned)return
      positioned=true
    }
    return send.call(this,name,data)
  }
  let threshold
  client.once('setup_compression',p=>{threshold=p.threshold})
  client.on('apply_options',()=>client.end('Online authentication is unsupported by this adapter'))
  client.prependOnceListener('success',packet=>{
    if(!(packet.options&2)||!Number.isInteger(threshold))return
    const write=client.write
    client.write=function(name,data){
      const result=write.call(this,name,data)
      if(name==='login_acknowledged'){
        this.write=write
        this.compressionThreshold=threshold
      }
      return result
    }
  })
}
