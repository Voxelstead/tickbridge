// Operator-only staging. No path, plugin, console or EULA grant comes from MCP.
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { driver, parseArgs } from '../src/config.mjs'
import { readDesign, schematic } from '../src/schematic.mjs'
import { Paper } from '../src/paper.mjs'
import { requireThat, sha } from '../src/core.mjs'

// File grants stay out of the game connection parser. The operator chooses
// these before the MCP server exists. Each export is create-only in Rust.
export function labOptions(args) {
  const rest=[],write=Object.create(null),read=Object.create(null)
  let design,combat=false
  for(let i=0;i<args.length;i++){
    const flag=args[i]
    if(flag==='--design'){
      const path=args[++i]
      requireThat(!design&&path&&!path.startsWith('--')&&/\.(json|schem)$/.test(path),'EXPECTED_ONE_DESIGN')
      design=resolve(path)
    }else if(flag==='--combat'){
      requireThat(!combat,'DUPLICATE_COMBAT')
      combat=true
    }else if(flag==='--export'||flag==='--scene'){
      const pair=/^([A-Za-z0-9_-]{1,40})=(.+\.schem)$/.exec(args[++i]??'')
      requireThat(pair&&!Object.hasOwn(write,pair[1])&&!Object.hasOwn(read,pair[1]),'EXPECTED_UNIQUE_ALIAS','Use '+flag+' name=FILE.schem')
      const file=resolve(pair[2])
      if(flag==='--scene'){
        const info=statSync(file)
        requireThat(info.isFile()&&info.size>0&&info.size<=4*1024*1024,'SCHEMATIC_LIMIT')
        read[pair[1]]=realpathSync(file)
        continue
      }
      requireThat(!Object.values(write).includes(file)&&!existsSync(file)&&statSync(dirname(file)).isDirectory(),'OUTPUT_UNAVAILABLE')
      write[pair[1]]=file
    }else rest.push(flag)
  }
  const count=Object.keys(write).length
  requireThat(count+Object.keys(read).length+Number(Boolean(design))<=32,'FILE_LIMIT')
  requireThat(!design||!(write.design||read.design),'RESERVED_ALIAS')
  const config=parseArgs(rest,{native:true})
  if(combat){
    requireThat(config.managed,'COMBAT_REQUIRES_MANAGED')
    config.allow=[...config.allow,'combat']
  }
  return {config,design,read,write:count?write:undefined}
}

export function stage(args) {
  const {config:c,design,read,write}=labOptions(args)
  requireThat(c.managed,'Use --profile 263|261|264 with optional --project FILE and --studio')
  requireThat(isAbsolute(process.env.JAVA_HOME??''),'Set JAVA_HOME to JDK 25')
  const java=realpathSync(join(process.env.JAVA_HOME,'bin',process.platform==='win32'?'java.exe':'java'))
  const paper=new Paper(c)
  paper.lock()
  try {
    requireThat(readFileSync(paper.file('eula.txt'),'utf8').trim()==='eula=true','EULA_REQUIRED')
    for(const [name,,digest] of paper.jars)
      requireThat(sha(readFileSync(paper.file(name)))===digest,'HASH_MISMATCH',name)
    let bytes
    if(design){
      requireThat(statSync(design).isFile(),'DESIGN_FILE_REQUIRED')
      const {data}=driver(c)
      const grid=readDesign(data,design)
      requireThat(grid.ids.length<=65536&&grid.size.every(n=>n<=128),'MODEL_BOUNDS')
      bytes=schematic(data,grid,[0,0,0])
    }
    paper.build()
    paper.runId=randomUUID()
    paper.stage(false)
    const run=join(c.home,'runs',paper.runId)
    const hash=name=>sha(readFileSync(join(run,name)))
    for(const name of ['server.properties','whitelist.json'])copyFileSync(paper.file(name),join(run,name))
    const {host,port,auth,players,marker,allow,commands,observer}=c
    const manifest={version:c.server,host,port,auth,players,marker,allow,commands,observer,observerBuild:c.build,
      lab:{profile:c.id,java,plugins:paper.artifacts,orderItem:c.shop?c.item:undefined,properties:hash('server.properties'),
        whitelist:hash('whitelist.json'),observer:hash('plugins/AgentObserver/config.yml'),
        studio:c.studio?hash('plugins/TickbridgeStudio/config.yml'):undefined,revisions:c.revisions||undefined}}
    if(bytes||write||Object.keys(read).length){
      if(bytes){
        read.design=join(run,'design.schem')
        writeFileSync(read.design,bytes,{flag:'wx',mode:0o600})
      }
      manifest.schematics={read,write}
    }
    const file=join(run,'native.json')
    writeFileSync(file,JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600})
    return file
  } finally { paper.release() }
}

if(resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)){
  try { console.log(stage(process.argv.slice(2))) }
  catch(e){ console.error(e.message);process.exitCode=1 }
}
