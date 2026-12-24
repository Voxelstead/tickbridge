import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { existsSync,mkdirSync,mkdtempSync,readFileSync,rmdirSync,rmSync,statSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { root } from './config.mjs'
import manifest from '../package.json' with {type:'json'}
import { requireThat,sha } from './core.mjs'
import { evidence } from './evidence.mjs'

const dir=join(root,'drivers/blockbench')
const deps=join(dir,'node_modules')
const load=createRequire(join(dir,'package.json'))
export const formats={'26.1':[84,0],'26.1.1':[84,0],'26.1.2':[84,0],'26.2':[88,0],'26.3':[97,1],'26.4':[104,0],'26.4.1':[104,0]}
const itemNames=['stick','feather']
const faces=['north','east','south','west','up','down']
const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(x=>Number.isFinite(x)&&x>=-16&&x<=32)
export const pngCodec=()=>load('pngjs').PNG

function readModel(file){
  const stat=statSync(file)
  requireThat(file.endsWith('.bbmodel')&&stat.isFile()&&stat.size<=2_000_000,'MODEL_LIMIT')
  const bytes=readFileSync(file)
  requireThat(bytes.length===stat.size,'MODEL_CHANGED')
  return bytes
}

export async function inspectModel(file,signal,previous){
  signal?.throwIfAborted()
  const bytes=readModel(file),sourceHash=sha(bytes)
  if(previous?.sourceHash===sourceHash)return previous
  const platform=process.platform==='win32'?'windows':process.platform
  const arch=process.arch==='arm64'?'aarch64':process.arch
  const command=join(deps,'@oven','bun-'+platform+'-'+arch,'bin',platform==='windows'?'bun.exe':'bun')
  requireThat(existsSync(command),'BLOCKBENCH_REQUIRED','Install the optional drivers/blockbench lockfile.')
  const cwd=join(deps,'blockbench-mcp-plugin')
  const home=join(root,'runtime','packs')
  mkdirSync(home,{recursive:true})
  const workspace=mkdtempSync(join(home,'input-'))
  const name='source.bbmodel',source=join(workspace,name)
  const client=new Client({name:'tickbridge',version:manifest.version})
  const transport=new StdioClientTransport({command,cwd,args:['headless/index.ts','--root',workspace,'--no-web-links'],stderr:'ignore'})
  const call=async(tool,options={})=>{
    const response=await client.callTool({name:tool,arguments:{file:name,...options}},undefined,{timeout:10000,signal})
    requireThat(!response.isError,'BLOCKBENCH_REJECTED',response.content?.[0]?.text?.slice(0,200))
    return response.structuredContent??JSON.parse(response.content[0].text)
  }
  try{
    writeFileSync(source,bytes,{flag:'wx',mode:0o600})
    await client.connect(transport,{timeout:30000,signal})
    const info=await call('bbmodel_info')
    const result=await call('bbmodel_validate',{gates:['outliner','unlisted_nodes','degenerate','block_limits'],block_limits:'java_block'})
    requireThat(info.revision===result.revision&&sha(readModel(source))===sourceHash&&sha(readModel(file))===sourceHash,'MODEL_CHANGED')
    return {model:JSON.parse(bytes),sourceHash,validation:result,server:client.getServerVersion()}
  }finally{
    try{await client.close()}finally{
      rmSync(source,{force:true})
      rmdirSync(workspace)
    }
  }
}

function texture(entry){
  requireThat(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(entry.source),'EMBEDDED_PNG_REQUIRED')
  const bytes=Buffer.from(entry.source.split(',')[1],'base64')
  requireThat(bytes.length>24&&bytes.readUInt32BE(16)===16&&bytes.readUInt32BE(20)===16,'TEXTURE_SIZE')
  pngCodec().sync.read(bytes)
  return bytes
}

// The supported source format is explicit. Never silently flatten arbitrary
// meshes, external textures, animated models or transformed groups.
export function buildPack(input,version,swap=false){
  const {model,validation,sourceHash}=input
  requireThat(validation.summary?.passed&&validation.gates.length===4&&
    validation.gates.every(g=>g.ran&&!g.violations.length),'INVALID_GEOMETRY')
  requireThat(Object.hasOwn(formats,version)&&model.meta.model_format==='java_block'&&
    model.resolution.width===16&&model.resolution.height===16&&model.textures.length===2&&
    model.elements.length>0&&model.elements.length<=128&&!model.animations?.length&&
    model.outliner.every(n=>typeof n==='string'),'UNSUPPORTED_MODEL')
  const elements=model.elements.map(c=>{
    requireThat(c.type==='cube'&&vector(c.from,3)&&vector(c.to,3)&&c.from.every((x,i)=>x<c.to[i])&&
      !c.rotation?.some(Number)&&!c.inflate&&c.export!==false,'UNSUPPORTED_CUBE')
    const mapped={}
    for(const side of faces){
      const f=c.faces[side]
      requireThat(vector(f?.uv,4)&&!f.rotation&&f.texture===0,'UNSUPPORTED_UV')
      mapped[side]={uv:f.uv,texture:'#lamp'}
    }
    return {from:c.from,to:c.to,faces:mapped}
  })
  const format=formats[version],entries={}
  const json=(path,data)=>{entries[path]=Buffer.from(JSON.stringify(data))}
  json('pack.mcmeta',{pack:{description:'Tickbridge · Signal lantern · '+version,min_format:format,max_format:format}})
  for(const [index,name] of itemNames.entries()){
    const variant='signal_'+index
    entries['assets/tickbridge/textures/item/'+variant+'.png']=texture(model.textures[index])
    json('assets/tickbridge/models/item/'+variant+'.json',{
      textures:{particle:'#lamp',lamp:'tickbridge:item/'+variant},elements,
      display:{firstperson_righthand:{rotation:[0,28,0],translation:[0,3,1],scale:[0.85,0.85,0.85]},
        firstperson_lefthand:{rotation:[0,28,0],translation:[0,3,1],scale:[0.85,0.85,0.85]},
        gui:{rotation:[22,35,0],translation:[0,0,0],scale:[1,1,1]}}
    })
    json('assets/minecraft/items/'+name+'.json',{model:{type:'minecraft:model',model:'tickbridge:item/signal_'+(swap?1-index:index)}})
  }
  const bytes=Buffer.from(load('fflate').zipSync(entries,{level:6,mtime:new Date(2020,0,1)}))
  const hash=sha(bytes)
  const dest=join(root,'runtime','packs',hash+'.zip')
  if(!existsSync(dest))writeFileSync(dest,bytes,{flag:'wx'})
  requireThat(sha(readFileSync(dest))===hash,'HASH_MISMATCH')
  return {version,format,sourceHash,sha256:hash,bytes:bytes.length,entries:Object.keys(entries).length,
    path:'runtime/packs/'+hash+'.zip',items:itemNames,blockbench:input.server,
    evidence:evidence('preview','validated resource-pack files')}
}
