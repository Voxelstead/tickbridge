import { createHash, randomUUID, randomBytes } from 'node:crypto'
import { studioBlocks } from './materials.mjs'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, delimiter, relative } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { root,userAgent } from './config.mjs'
import { Failure, requireThat, Journal, safeText, sha } from './core.mjs'

const jdk = executable => process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME,'bin',executable+(process.platform==='win32'?'.exe':''))
  : executable
const options = { windowsHide:true, timeout:60000 }
const digest = file => sha(readFileSync(file))

export function javaInfo() {
  const result = execFileSync(jdk('javac'), ['-version'], options).toString().trim()
  requireThat(/^javac 25\b/.test(result), 'JDK_25_REQUIRED', 'Set JAVA_HOME to a JDK 25 installation.')
  return result
}

export function offlinePlayer(name) {
  const raw = createHash('md5').update('OfflinePlayer:'+name).digest()
  raw[6] = (raw[6]&15)|48
  raw[8] = (raw[8]&63)|128
  const uuid = raw.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')
  return { name, uuid }
}

export function settings(c) {
  const flat = { biome:'minecraft:plains', layers:[
    {block:'minecraft:bedrock',height:1}, {block:'minecraft:dirt',height:2}, {block:'minecraft:grass_block',height:1}
  ] }
  return [
    'server-ip=127.0.0.1','server-port='+c.port,'motd='+c.marker,'online-mode=false',
    'enforce-secure-profile=false','white-list=true','enforce-whitelist=true',
    'enable-rcon=false','enable-query=false','management-server-enabled=false',
    'difficulty=peaceful','view-distance=4','simulation-distance=3','spawn-protection=0',
    'level-seed=75331','level-name=world','level-type=minecraft:flat','generate-structures=false',
    'generator-settings='+JSON.stringify(flat),'max-players='+Math.max(4,c.players?.length??0),'allow-flight=true'
  ].join('\n')+'\n'
}

export class Paper {
  constructor(config,warmup) {
    requireThat(config.managed, 'NOT_MANAGED')
    this.cfg = config
    this.warmup=warmup
    this.log = new Journal(600)
    this.boots = 0
    this.phase = 'stopped'
    this.locked = false
    this.file = name => join(config.home, name)
    this.jars = [
      ['paper.jar',config.paperUrl,config.sha256],
      ['cache/mojang_'+config.server+'.jar',config.vanillaUrl,config.vanillaSha256]
    ]
  }

  status() {
    return {
      phase:this.phase, runId:this.runId, boot:this.boots, log:this.log.mark(),
      prepared:this.jars.every(([name])=>existsSync(this.file(name))) && existsSync(this.file('bin/Observer.jar')) &&
        (!this.cfg.studio||existsSync(this.file('bin/Studio.jar'))),
      artifacts:this.artifacts, readyMs:this.readyMs, compilation:this.compilation
    }
  }

  lock() {
    if (this.locked) return
    mkdirSync(this.cfg.home, {recursive:true})
    try { writeFileSync(this.file('owner.lock'), String(process.pid), {flag:'wx'}) }
    catch (e) {
      if(e.code !== 'EEXIST') throw e
      throw new Failure('PROFILE_BUSY','Another launcher owns this profile. See docs/troubleshooting.md for stale locks.')
    }
    this.locked = true
  }

  release() {
    if (!this.locked) return
    unlinkSync(this.file('owner.lock'))
    this.locked = false
  }

  async prepare(accept) {
    requireThat(accept, 'EULA_REQUIRED', 'Read https://www.minecraft.net/eula before using --accept-eula.')
    javaInfo()
    this.lock()
    mkdirSync(this.file('cache'), {recursive:true})
    for (const [name,url,expected] of this.jars) {
      if (existsSync(this.file(name))) continue
      const response = await fetch(url, {
        headers:{'User-Agent':userAgent}, signal:AbortSignal.timeout(180000)
      })
      requireThat(response.ok,'DOWNLOAD_FAILED',name+' HTTP '+response.status)
      const bytes = Buffer.from(await response.arrayBuffer())
      requireThat(sha(bytes)===expected,'HASH_MISMATCH',name)
      writeFileSync(this.file(name),bytes,{flag:'wx'})
    }
    writeFileSync(this.file('eula.txt'),'eula=true\n')
    await this.start(true)
    await this.stop()
    this.build()
  }

  build() {
    const compiler=javaInfo()
    this.lock()
    requireThat(!this.proc, 'STOP_SERVER_FIRST')
    const libraries = this.file('libraries')
    requireThat(existsSync(libraries),'NOT_PREPARED','Run the prepare command first.')
    const libs = readdirSync(libraries,{recursive:true}).filter(x=>x.endsWith('.jar')).sort()
    const cp = libs.map(x=>join('libraries',x)).join(delimiter)
    // Hash the full compilation inputs, including the actual dependency bytes.
    // A corrupted output or changed library always triggers a rebuild.
    const environment=sha(JSON.stringify([1,compiler,this.cfg.sha256,libs.map(x=>[x,digest(join(libraries,x))])]))
    this.compilation={}
    const bin = this.file('bin')
    mkdirSync(bin,{recursive:true})
    for(const plugin of ['Observer','LabShop','Studio']){
      const folder = join(root,'plugins',plugin)
      const jar=join(bin,plugin+'.jar'), manifest=join(bin,plugin+'.build.json')
      const sources=[join(folder,plugin+'.java')]
      if(plugin==='Studio')sources.push(join(folder,'Transfer.java'))
      const inputs=sha(JSON.stringify([environment,...sources.map(file=>digest(file)),digest(join(folder,'plugin.yml'))]))
      if(existsSync(jar)&&existsSync(manifest)){
        let cached
        try{cached=JSON.parse(readFileSync(manifest,'utf8'))}catch{}
        if(cached?.inputs===inputs && digest(jar)===cached?.output){
          this.compilation[plugin]='cached'
          continue
        }
      }
      const dest = this.file('classes/'+randomUUID())
      mkdirSync(dest,{recursive:true})
      const opts = {...options,cwd:this.cfg.home}
      execFileSync(jdk('javac'),['-proc:none','-encoding','UTF-8','-d',dest,'-cp',cp,...sources],opts)
      execFileSync(jdk('jar'),['--create','--file',jar,'--date=2026-01-01T00:00:00Z',
        '-C',dest,'.','-C',folder,'plugin.yml'],opts)
      writeFileSync(manifest,JSON.stringify({inputs,output:digest(jar)}))
      this.compilation[plugin]='built'
    }
  }

  stage(bootstrap) {
    const { cfg:c } = this
    const location = name => this.file('runs/'+this.runId+'/'+name)
    const plugins = location('plugins')
    mkdirSync(plugins,{recursive:true})
    mkdirSync(location('worlds'),{recursive:true})
    this.artifacts = {}
    if (!bootstrap) {
      const first = ['Observer',...(c.shop?['LabShop']:[]),...(c.studio?['Studio']:[])].map(name=>({
        file:this.file('bin/'+name+'.jar'), name
      }))
      const extra = c.plugins.map((p,i)=>({...p,name:'project-'+i}))
      for (const source of [...first,...extra]) {
        const to = join(plugins,source.name+'.jar')
        if(!existsSync(to)) {
          if(source.sha256)requireThat(digest(source.file)===source.sha256,'HASH_MISMATCH',source.name)
          copyFileSync(source.file,to)
        }
        const hash = digest(to)
        requireThat(hash === (source.sha256 ?? digest(source.file)), 'HASH_MISMATCH', source.name)
        this.artifacts[source.name] = hash
      }
      mkdirSync(join(plugins,'AgentObserver'),{recursive:true})
      const tracked=['AgentObserver',...(c.shop?['LabShop']:[]),...c.plugins.map(p=>p.name)]
      if(c.studio){
        tracked.push('TickbridgeStudio')
        this.studioKey=randomBytes(32)
        this.sequence=0
        const dir=join(plugins,'TickbridgeStudio')
        mkdirSync(dir,{recursive:true})
        writeFileSync(join(dir,'config.yml'),'key: "'+this.studioKey.toString('hex')+'"\nplayers: '+
          JSON.stringify(c.players)+'\nstatic-plot: '+Boolean(c.staticPlot)+'\nowned-revisions: '+Boolean(c.revisions)+'\nblocks: '+JSON.stringify(studioBlocks())+'\n',{mode:0o600})
      }
      writeFileSync(join(plugins,'AgentObserver','config.yml'),'players: '+JSON.stringify(c.players)+'\nplugins: '+JSON.stringify(tracked)+'\n')
    }
    writeFileSync(this.file('whitelist.json'),JSON.stringify(c.players.map(offlinePlayer)))
    writeFileSync(this.file('server.properties'),settings(c))
    return ['--plugins',relative(c.home,plugins),'--universe',relative(c.home,location('worlds'))]
  }

  async start(bootstrap = false) {
    requireThat(!this.proc,'ALREADY_RUNNING')
    this.lock()
    try {
      javaInfo()
      requireThat(existsSync(this.file('eula.txt')) && /^eula=true\s*$/m.test(readFileSync(this.file('eula.txt'),'utf8'))
        && (bootstrap || this.status().prepared),'NOT_PREPARED','Run node cli.mjs prepare after reviewing the EULA.')
      for (const [name,,expected] of this.jars) requireThat(digest(this.file(name))===expected,'HASH_MISMATCH',name)
      if(!this.runId) this.runId = randomUUID()
      const args = this.stage(bootstrap)
      const start = Date.now()
      this.readyMs = undefined
      this.phase = 'starting'
      const boot = ++this.boots
      const c = this.cfg
      const proc = spawn(jdk('java'),['-XX:ActiveProcessorCount=4','-Xms384m','-Xmx1400m',
        '-Dterminal.jline=false','-Dterminal.ansi=false','-Dfile.encoding=UTF-8','-jar','paper.jar','--nogui',...args],
        {cwd:c.home,windowsHide:true,stdio:'pipe'})
      this.proc = proc
      this.ended = new Promise(resolve=>{
        proc.once('error',e=>resolve({error:e.message}))
        proc.once('close',(code,signal)=>resolve({code,signal}))
      }).then(status=>{
        if(this.proc===proc){
          this.proc=undefined
          this.phase='stopped'
          this.release()
        }
        this.log.append('exit',{boot,...status})
        return status
      })
      proc.stdin.on('error',()=>{})
      let loaded, listener, observer, example, timer, projectReady, done, grace
      const ready = new Promise((ok,fail)=>{
        timer=setTimeout(()=>fail(new Failure('START_TIMEOUT')),120000)
        this.ended.then(()=>fail(new Failure('START_FAILED','Paper exited before readiness. Inspect mc_logs.')))
        for(const input of [proc.stdout,proc.stderr]) {
          createInterface({input}).on('line',line=>{
            const text = safeText(line,600).replaceAll(root,'<project>')
            const kind = /ERROR|SEVERE|Exception|Caused by:/.test(line)?'error':line.includes('WARN')?'warn':'info'
            this.log.append(kind,{boot,text})
            if (line.includes('Loading Paper '+c.server+'-'+c.build+'-')) loaded=true
            if (line.includes('Starting Minecraft server on 127.0.0.1:'+c.port)) listener=true
            if (line.includes('OBSERVER_READY '+c.server)) observer=true
            if (line.includes('[AgentObserver] PROJECT_READY')) projectReady=true
            if (line.includes('LAB_READY '+c.server+' '+c.item.toUpperCase())) example=true
            if (!done && line.includes('Done (') && line.includes('For help')) {
              done=true
              this.phase='started'
              // Some Paper builds publish plugin readiness on the first scheduled tick.
              grace=setTimeout(ok,3000)
            }
            if(done && (bootstrap || (observer && projectReady && (example || !c.shop)))) ok()
          })
        }
        this.warmup?.()
      })
      try { await ready } finally { clearTimeout(timer);clearTimeout(grace) }
      requireThat(loaded && listener && this.proc===proc,'BUILD_OR_LISTENER_MISMATCH')
      requireThat(bootstrap || (observer && projectReady && (example || !c.shop)), 'PLUGIN_NOT_ENABLED','Inspect mc_logs for plugin errors.')
      this.phase='ready'
      this.readyMs=Date.now()-start
      return this.status()
    } catch (e) {
      await this.stop()
      throw e
    }
  }

  async stop() {
    const proc=this.proc
    if(!proc) {this.release();return this.status()}
    if(this.phase!=='stopping'){
      const ready = ['ready','started'].includes(this.phase)
      this.phase='stopping'
      if(ready && proc.stdin.writable) proc.stdin.write('stop\n')
      else proc.kill()
    }
    const timer=setTimeout(()=>proc.kill('SIGKILL'),30000)
    try{
      const {code,signal}=await this.ended
      requireThat(code===0 && !signal,'UNCLEAN_SHUTDOWN', 'Check Paper logs before reopening this run.')
      return this.status()
    } finally { clearTimeout(timer) }
  }
}
