import { copyFileSync,cpSync,existsSync,mkdirSync,readFileSync,writeFileSync,readdirSync } from 'node:fs'
import { join,dirname,delimiter,relative } from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { root } from './config.mjs'
import { artifact,binary,cache,digest,java,freePort,ProcessHost,scratch,eula } from './fixtures.mjs'
import { requireThat,sha } from './core.mjs'
import { offlinePlayer,settings } from './paper.mjs'

const file=(...names)=>join(root,'fixtures',...names)
const flags=['-Xms256m','-Xmx1400m','-XX:ActiveProcessorCount=4','-Dfile.encoding=UTF-8']
export const jvmFlags=flags
export function jdkTool(jdk,name,args,cwd){
  const cmd=join(dirname(jdk.path),name+(process.platform==='win32'?'.exe':''))
  return execFileSync(cmd,args,{cwd,timeout:120000,windowsHide:true,stdio:'pipe'})
}
export function compileProbe(host,cp,kind,pluginFolder='mods'){
  const dest=join(host.dir,'classes')
  const src=file(kind)
  mkdirSync(dest,{recursive:true})
  const options=['-proc:none','-encoding','UTF-8','-d',dest,'-cp',cp,join(src,'Probe.java')]
  jdkTool(host.jdk,'javac',options,host.dir)
  if(kind==='minestom')return dest
  const out=join(host.dir,pluginFolder)
  mkdirSync(out,{recursive:true})
  const jar=join(out,'probe.jar')
  const metadata={fabric:'fabric.mod.json',forge:'META-INF',neoforge:'META-INF',folia:'plugin.yml',ticks:'plugin.yml',diagnostics:'plugin.yml'}[kind]
  const pack=kind==='forge'?['-C',src,'pack.mcmeta']:[]
  jdkTool(host.jdk,'jar',['--create','--file',jar,'--date=2026-01-01T00:00:00Z','-C',dest,'.','-C',src,metadata,...pack],host.dir)
  host.probe=digest(jar)
  return jar
}
export function inventory(dir){
  return sha(JSON.stringify(readdirSync(dir,{recursive:true}).filter(p=>p.endsWith('.jar')).sort()
    .map(p=>[p.replaceAll('\\','/'),digest(join(dir,p))])))
}

export class Platform extends ProcessHost{
  constructor(kind,version){
    super(scratch(kind))
    this.kind=kind
    this.version=version
    this.pin=artifact(kind,version)
    this.marker='TB-'+randomUUID()
  }
  async prepare(consent=process.env.TICKBRIDGE_EULA_FILE,{offline=false}={}){
    const {dir,kind,version,pin}=this
    this.port=await freePort()
    if(kind==='pumpkin'){
      this.executable=await binary(pin.cacheName,pin)
      const config='seed="1798555181180956319"\n[commands]\nuse_tty=false\n[networking.java]\n'+(offline?'online_mode=false\nencryption=false\n':'')+
        'enabled=true\naddress="127.0.0.1:'+this.port+'"\nview_distance=4\nsimulation_distance=3\nmotd="'+this.marker+
        '"\n[networking.bedrock]\nenabled=false\n[networking.lan_broadcast]\nenabled=false\n[networking.query]\nenabled=false\n'+
        '[networking.management]\nenabled=false\n[telemetry]\nenabled=false\npublic=false\n[update_checker]\nenabled=false\n'
      mkdirSync(join(dir,'config'))
      for(const folder of [dir,join(dir,'config')])writeFileSync(join(folder,'pumpkin.toml'),config)
      return
    }
    this.jdk=java(pin.java)
    if(kind==='minestom'){
      const libs=join(cache,'minestom')
      const jar=join(libs,'minestom-'+pin.build+'.jar')
      requireThat(existsSync(jar),'ARTIFACT_REQUIRED','Prepare the Minestom dependencies.')
      requireThat(digest(jar)===pin.sha256,'HASH_MISMATCH')
      this.libraries=inventory(libs)
      requireThat(this.libraries===pin.libraries,'HASH_MISMATCH','Minestom library set changed.')
      const cp=join(libs,'*'),dest=compileProbe(this,cp,kind)
      this.probe=digest(join(dest,'dev/voxelstead/Probe.class'))
      this.args=[...flags,'-cp',dest+delimiter+cp,'dev.voxelstead.Probe',String(this.port),this.marker]
      return
    }
    eula(dir,consent)
    writeFileSync(join(dir,'whitelist.json'),JSON.stringify(['LabAlice'].map(offlinePlayer)))
    writeFileSync(join(dir,'server.properties'),settings(this))
    this.args=[...flags,'-Dtickbridge.run='+this.marker]
    if(kind==='fabric'){
      const loader=await binary('fabric-loader.jar',artifact('fabricloader',version))
      compileProbe(this,loader,kind)
      const server=await binary('vanilla-'+version+'.jar',artifact('vanilla',version))
      mkdirSync(join(dir,'.fabric/server'),{recursive:true})
      copyFileSync(server,join(dir,'.fabric/server',version+'-server.jar'))
      this.args.push('-jar',await binary('fabric-'+version+'.jar',pin),'nogui')
    }else{
      const libs=join(cache,kind==='forge'?'forge':'neo','libraries')
      requireThat(existsSync(libs),'ARTIFACT_REQUIRED','Run the pinned '+kind+' installer.')
      const work=join(dir,'libraries')
      cpSync(libs,work,{recursive:true})
      this.libraries=inventory(work)
      requireThat(this.libraries===pin.libraries,'HASH_MISMATCH',kind+' library set changed.')
      if(kind==='forge'){
        const shim='forge-'+pin.build+'-shim.jar'
        const path=join(work,'net','minecraftforge')
        copyFileSync(join(path,'forge',pin.build,shim),join(dir,shim))
        compileProbe(this,join(path,'javafmllanguage',pin.build,'*'),kind)
        // Avoid platform-specific native epoll/kqueue probes in Windows JVMs.
        if(process.platform==='win32')this.args.push('-Dio.netty.transport.noNative=true')
        this.args.push('-jar',shim,'nogui')
        return
      }
      const args=join('libraries/net/neoforged/neoforge',pin.build,(process.platform==='win32'?'win':'unix')+'_args.txt')
      const cp=readFileSync(join(dir,args),'utf8').split(/\r?\n/).find(s=>s.startsWith('libraries/'))
      requireThat(cp,'ARTIFACT_REQUIRED')
      const modLibs=['neoforge','minecraft-server-patched'].map(name=>join('libraries/net/neoforged',name,pin.build,'*'))
      compileProbe(this,[cp,...modLibs].join(delimiter),kind)
      this.args.push('@'+args,'nogui')
    }
  }
  async start(required=false){
    if(this.kind==='pumpkin'){
      // The development warning precedes world creation. Make the actual
      // address announcement visible even under a restrictive caller log level.
      const env={RUST_LOG:'info'}
      for(const key of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR','LANG'])if(process.env[key])env[key]=process.env[key]
      const ready=line=>line.includes('Server is now running.')&&line.includes('127.0.0.1:'+this.port)
      await this.launch(this.executable,[],ready,45000,env)
      return
    }
    let mod=false
    const args=required?['-Dtickbridge.required=true',...this.args]:this.args
    await this.launch(this.jdk.path,args,line=>{
      if(line.includes('TICKBRIDGE_MOD_READY '+this.kind+' '+this.marker))mod=true
      return line.includes('TICKBRIDGE_READY '+this.marker)||line.includes('Done (')&&line.includes('For help')
    },160000)
    if(this.kind!=='minestom')requireThat(mod,'MOD_MISSING')
  }
  provenance(){
    return {server:this.kind,version:this.version,build:this.pin.build,sha256:this.pin.sha256,
      artifactTarget:this.pin.artifactTarget,probe:this.probe,libraries:this.libraries,java:this.jdk?.version,
      boots:this.boots,setup:relative(root,this.dir),log:relative(root,this.log)}
  }
}
