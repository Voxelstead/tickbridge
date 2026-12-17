import { createHash } from 'node:crypto'
import { dirname,join,delimiter } from 'node:path'
import { existsSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs'
import { cache,java } from '../../src/fixtures.mjs'
import { jdkTool } from '../../src/platforms.mjs'
import { root } from '../../src/config.mjs'
import { requireThat } from '../../src/core.mjs'

const pins={'26.1.2':'9a11b900cff5fa17b1d3bbfc982ad6566d072362','26.3':'525e2763259cf45a05f6980def57a309ae9615d2'}
const home=join(cache,'mc')
const hash=bytes=>createHash('sha1').update(bytes).digest('hex')
const installed=process.env.TICKBRIDGE_CLIENT_HOME
async function obtain(path,meta,local=true){
  const file=join(home,path)
  for(const candidate of [file,...(installed?[join(installed,path)]:[])]){
    if(!existsSync(candidate))continue
    const bytes=readFileSync(candidate)
    if(hash(bytes)!==meta.sha1)continue
    if(!local||candidate===file)return candidate
    mkdirSync(dirname(file),{recursive:true})
    writeFileSync(file,bytes)
    return file
  }
  requireThat(installed&&existsSync(installed),'CLIENT_HOME_REQUIRED','Set TICKBRIDGE_CLIENT_HOME to a local Java installation.')
  requireThat(/^https:\/\/(?:libraries\.minecraft\.net|resources\.download\.minecraft\.net|piston-(?:meta|data)\.mojang\.com)\//.test(meta.url),'BAD_CLIENT_URL')
  const response=await fetch(meta.url,{signal:AbortSignal.timeout(120000)})
  const bytes=Buffer.from(await response.arrayBuffer())
  requireThat(response.ok&&hash(bytes)===meta.sha1,'CLIENT_HASH_MISMATCH',path)
  mkdirSync(dirname(file),{recursive:true})
  writeFileSync(file,bytes)
  return file
}
function allowed(lib){
  const os={win32:'windows',linux:'linux',darwin:'osx'}[process.platform]
  let ok=!lib.rules
  for(const rule of lib.rules??[])if(!rule.os?.name||rule.os.name===os)ok=rule.action==='allow'
  const native=lib.name.split(':')[3]
  if(native?.startsWith('natives-'))return ok&&native==='natives-'+(os==='osx'?'macos':os)+(process.arch==='arm64'?'-arm64':'')
  return ok
}
export async function clientRuntime(cfg,dir){
  const v=cfg.server,sha1=pins[v],jdk=java(25)
  const manifest=join(cache,v+'.json')
  const metaFile=existsSync(manifest)&&hash(readFileSync(manifest))===sha1?manifest:await obtain(v+'.json',{
    sha1,url:'https://piston-meta.mojang.com/v1/packages/'+sha1+'/'+v+'.json'})
  const meta=JSON.parse(readFileSync(metaFile))
  const jar=await obtain('versions/'+v+'/'+v+'.jar',meta.downloads.client,false)
  const cp=[jar]
  for(const lib of meta.libraries.filter(allowed)){
    const info=lib.downloads.artifact
    cp.push(await obtain('libraries/'+info.path,info,false))
  }
  const index=await obtain('assets/indexes/'+meta.assetIndex.id+'.json',meta.assetIndex)
  for(const [name,{hash}] of Object.entries(JSON.parse(readFileSync(index)).objects)){
    if(/^minecraft\/(?:sounds|lang)\//.test(name))continue
    const obj=hash.slice(0,2)+'/'+hash
    await obtain('assets/objects/'+obj,{sha1:hash,url:'https://resources.download.minecraft.net/'+obj})
  }
  const src=join(root,'fixtures/client')
  jdkTool(jdk,'javac',['-proc:none','-encoding','UTF-8','-d',dir,'-cp',cp.join(delimiter),join(src,'PackCamera.java'),join(src,cfg.id,'ClientApi.java')],dir)
  return {jdk,cp:[dir,...cp].join(delimiter),assets:join(home,'assets'),index:meta.assetIndex.id,client:meta.downloads.client.sha1}
}
