import { createServer } from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { createWriteStream,existsSync,readFileSync,writeFileSync,mkdirSync,linkSync,copyFileSync,mkdtempSync } from 'node:fs'
import { join,relative } from 'node:path'
import { root,profiles } from './config.mjs'
import { offlinePlayer,settings } from './paper.mjs'
import { Failure,sha,requireThat } from './core.mjs'
import pins from '../fixtures.json' with {type:'json'}

export const cache=process.env.TICKBRIDGE_ARTIFACT_CACHE||join(root,'runtime','cache')
export const digest=file=>sha(readFileSync(file))
export const workspace=join(root,'runtime','matrix')
export function scratch(prefix){
  mkdirSync(workspace,{recursive:true})
  return mkdtempSync(join(workspace,prefix+'-'))
}

export function eula(dir,file){
  const entries=file&&existsSync(file)?readFileSync(file,'utf8').split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!/^[#!]/.test(s)):[]
  requireThat(entries.length===1 && /^eula=true$/.test(entries[0]),
    'EULA_REQUIRED','Supply an existing operator-approved EULA file via TICKBRIDGE_EULA_FILE.')
  // Use an explicit operator file. Never synthesize consent or modify the original.
  copyFileSync(file,join(dir,'eula.txt'),1)
}
export function java(major){
  const exe=process.platform==='win32'?'java.exe':'java'
  const dirs=[process.env['JAVA_'+major+'_HOME'],process.env['JAVA_HOME_'+major+'_X64'],process.env.JAVA_HOME]
  for(const path of [...dirs.filter(Boolean).map(d=>join(d,'bin',exe)),exe]){
    const result=spawnSync(path,['-version'],{windowsHide:true,encoding:'utf8',timeout:6000})
    const version=result.stderr?.match(/version "(?:1\.)?([^"]+)"/)?.[1]
    if(parseInt(version)===major)return {path,version}
  }
  throw new Failure('JAVA_REQUIRED','Set JAVA_'+major+'_HOME to Java '+major)
}
export async function freePort(){
  const s=createServer()
  await new Promise((ok,fail)=>s.once('error',fail).listen(0,'127.0.0.1',ok))
  const {port}=s.address()
  await new Promise(done=>s.close(done))
  return port
}

export function artifact(kind,version){
  const profile=Object.entries(profiles).find(([,row])=>row.server===version)
  if(profile&&['paper','vanilla'].includes(kind)){
    const [id,p]=profile, isPaper=kind==='paper'
    return {sha256:isPaper?p.sha256:p.vanillaSha256,url:isPaper?p.paperUrl:p.vanillaUrl,
      build:isPaper?p.build:version,java:25,local:join(root,'runtime','paper'+id,isPaper?'paper.jar':'cache/mojang_'+version+'.jar')}
  }
  const pin=pins[kind+'-'+version]
  requireThat(pin,'UNPINNED',kind+' '+version)
  return {build:version,...pin}
}
export async function binary(name,pin){
  mkdirSync(cache,{recursive:true})
  const file=pin.local&&existsSync(pin.local)?pin.local:join(cache,name)
  if(!existsSync(file)){
    requireThat(pin.url?.startsWith('https://'),'ARTIFACT_REQUIRED','Provide the pinned '+name+' in runtime/cache.')
    try{
      const res=await fetch(pin.url,{signal:AbortSignal.timeout(180000),
        headers:{'User-Agent':'tickbridge/2.0 (https://github.com/voxelstead/tickbridge)'}})
      requireThat(res.ok,'DOWNLOAD_FAILED',name+' HTTP '+res.status)
      const bytes=Buffer.from(await res.arrayBuffer())
      requireThat(sha(bytes)===pin.sha256,'HASH_MISMATCH',name)
      try{writeFileSync(file,bytes,{flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e}
    }catch(e){if(e instanceof Failure)throw e;throw new Failure('DOWNLOAD_FAILED',name)}
  }
  requireThat(digest(file)===pin.sha256,'HASH_MISMATCH',name)
  return file
}

export class ProcessHost {
  constructor(dir){
    this.dir=dir
    this.log=join(dir,'fixture.log')
    this.lines=[]
    this.boots=0
  }
  async launch(path,args,ready,timeout=120000){
    requireThat(!this.proc,'ALREADY_RUNNING')
    this.lines=[]
    this.boots++
    const file=createWriteStream(this.log,{flags:'a'})
    const proc=this.proc=spawn(path,args,{cwd:this.dir,windowsHide:true,stdio:'pipe'})
    proc.stdin.on('error',()=>{})
    this.ended=new Promise(done=>{
      proc.once('error',()=>done(-1))
      proc.once('close',code=>done(code))
    }).then(code=>{this.proc=undefined;file.end();return code})
    let timer
    try{
      await new Promise((ok,fail)=>{
        timer=setTimeout(()=>fail(new Failure('START_TIMEOUT')),timeout)
        this.ended.then(()=>fail(new Failure('START_FAILED','Inspect '+relative(root,this.log))))
        for(const input of [proc.stdout,proc.stderr])createInterface({input}).on('line',line=>{
          file.write(line+'\n')
          this.lines.push(line)
          if(this.lines.length>400)this.lines.shift()
          if(ready(line))ok()
        })
      })
    }finally{clearTimeout(timer)}
  }
  send(command){
    requireThat(this.proc?.stdin.writable,'SERVER_STOPPED')
    this.proc.stdin.write(command+'\n')
  }
  async stop(command='stop'){
    if(!this.proc)return
    const proc=this.proc
    if(command)proc.stdin.write(command+'\n')
    else proc.kill()
    const timer=setTimeout(()=>proc.kill(),25000)
    try{
      const code=await this.ended
      if(command)requireThat(code===0,'STOP_FAILED','Server exit code '+code)
    }finally{clearTimeout(timer)}
  }
}

export class Fixture extends ProcessHost {
  constructor(kind,version){
    super(scratch(kind+'-'+version))
    this.kind=kind
    this.version=version
    this.pin=artifact(kind,version)
    this.marker='TB-'+randomUUID()
  }
  async prepare(consent=process.env.TICKBRIDGE_EULA_FILE){
    eula(this.dir,consent)
    this.jdk=java(this.pin.java)
    this.jar=await binary(this.kind+'-'+this.version+'.jar',this.pin)
    if(['paper','purpur','folia'].includes(this.kind)){
      const mc=await binary('vanilla-'+this.version+'.jar',artifact('vanilla',this.version))
      mkdirSync(join(this.dir,'cache'))
      linkSync(mc,join(this.dir,'cache','mojang_'+this.version+'.jar'))
    }
    this.port=await freePort()
    this.configure()
  }
  configure(extra=''){
    let props=settings(this)
    if(this.pin.java===8)props=props.replace('minecraft:flat','FLAT').replace(/^generator-settings=.*$/m,'generator-settings=')
    writeFileSync(join(this.dir,'server.properties'),props+'network-compression-threshold=256\n'+extra)
    writeFileSync(join(this.dir,'whitelist.json'),JSON.stringify(['LabAlice','LabBob'].map(offlinePlayer)))
  }
  async start(){
    requireThat(digest(this.jar)===this.pin.sha256,'HASH_MISMATCH')
    const args=['-Xms256m','-Xmx1200m','-XX:ActiveProcessorCount=4','-Dterminal.jline=false','-Dterminal.ansi=false',
      '-Dfile.encoding=UTF-8','-Dlog4j2.formatMsgNoLookups=true','-jar',this.jar,'nogui']
    await this.launch(this.jdk.path,args,line=>line.includes('Done (') && line.includes('For help'))
    requireThat(this.lines.some(l=>l.includes('127.0.0.1:'+this.port)),'BIND_MISMATCH')
  }
  provenance(){
    return {server:this.kind,version:this.version,build:this.pin.build,sha256:this.pin.sha256,
      java:this.jdk?.version,boots:this.boots,setup:relative(root,this.dir),log:relative(root,this.log)}
  }
}
