// Operator-side staging. Reuse an approved prepared profile but give the
// eight-player run its own Paper home, server.properties, whitelist and world.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {copyFileSync,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs'
import {join,delimiter,dirname,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {Paper,javaInfo} from '../../src/paper.mjs'
import {loadConfig} from '../../src/config.mjs'
import {home,work,dir,player,users,write,sha,read,connect} from './mcp.mjs'
const digest=f=>sha(readFileSync(f))
const jdk=name=>realpathSync(join(process.env.JAVA_HOME,'bin',name+(process.platform==='win32'?'.exe':'')))
const parent=join(work,'paper263')
const stations=['red','blue','yellow','lime','koi0','koi1','koi2','koi3','sol','plot','gate','stair','quay','meridian','deck','gem','front','star','mast','west','landing','feet','verify','aux','support','shrub','sconce','stage']
export const appCommands=['/af','/af join','/af ready','/af shop','/af upgrades','/af depot','/af status','/af leave','/af team red','/af team blue','/af team yellow','/af team lime']
export function compile(project='probe'){
  const name={probe:'AsterProbe',game:'Asterfall'}[project]
  assert(name)
  const src=join(dir,project)
  const files=[join(dir,'common','Blueprint.java'),...readdirSync(src).filter(f=>f.endsWith('.java')).map(f=>join(src,f))]
  const file=join(work,name+'.jar')
  compileJar(src,files,file,['-C',work,'arena.af'])
  return {name,file,sha256:digest(file)}
}
export function compileJar(src,files,file,resources=[]){
  javaInfo()
  const base=join(home,'libraries')
  const cp=readdirSync(base,{recursive:true}).filter(x=>x.endsWith('.jar')).map(x=>join('libraries',x)).join(delimiter)
  const classes=mkdtempSync(join(work,'classes-'))
  const invoke=(exe,args)=>execFileSync(jdk(exe),args,{cwd:home,windowsHide:true,stdio:'inherit',timeout:90000})
  invoke('javac',['-proc:none','-encoding','UTF-8','-Xlint:deprecation','-d',classes,'-cp',cp,...files])
  invoke('jar',['--create','--file',file,'--date=2026-01-01T00:00:00Z','-C',classes,'.','-C',src,'plugin.yml',...resources])
}
export function prepare({schematics={},orientation=false,probe=true,sight=false,game=false,build=true,studio=true,options={},players=users}={}){
  assert.equal(readFileSync(join(home,'eula.txt'),'utf8').trim(),'eula=true','prepare the approved test profile first')
  assert(!existsSync(join(home,'owner.lock')),'another test owns port 45263')
  const cfg=loadConfig('263',undefined,undefined,{native:true})
  const plugins=[]
  if(orientation){
    const src=join(dir,'prototypes','orientation'),file=join(work,'AsterTurns.jar')
    compileJar(src,[join(src,'Turns.java')],file,['-C',work,'states.txt'])
    plugins.push({name:'AsterTurns',file,sha256:digest(file)})
  }
  for(const [enabled,id,name] of [[game,'game','Asterfall'],[probe,'probe','AsterProbe']]){
    if(enabled){
      const file=join(work,name+'.jar')
      plugins.push(build?compile(id):{name,file,sha256:digest(file)})
    }
  }
  Object.assign(cfg,{home:parent,players,plugins,studio,staticPlot:studio,shop:false,
    allow:['move','build','inventory','interact','combat'],
    commands:[...(probe?stations.map(s=>'/tbaf '+s):[]),...(probe&&sight?['/tbaf sight']:[]),...(game?appCommands:[])]})
  const paper=new Paper(cfg)
  paper.lock()
  try{
    // Do not share level directories, plugin folders or launch secrets.
    for(const [file,,pin] of paper.jars){
      const target=paper.file(file)
      mkdirSync(dirname(target),{recursive:true})
      if(!existsSync(target))copyFileSync(join(home,file),target)
      assert.equal(digest(target),pin)
    }
    for(const file of ['libraries','versions','bin'])if(!existsSync(paper.file(file)))
      cpSync(join(home,file),paper.file(file),{recursive:true,errorOnExist:true,force:false})
    if(!existsSync(paper.file('eula.txt')))copyFileSync(join(home,'eula.txt'),paper.file('eula.txt'))
    assert.equal(readFileSync(paper.file('eula.txt'),'utf8').trim(),'eula=true')
    paper.build()
    paper.runId=randomUUID()
    paper.stage(false)
    const run=paper.file('runs/'+paper.runId)
    const hash=f=>digest(join(run,f))
    for(const f of ['server.properties','whitelist.json'])copyFileSync(paper.file(f),join(run,f))
    if(game){
      const folder=join(run,'plugins','Asterfall')
      mkdirSync(folder,{recursive:true})
      writeFileSync(join(folder,'config.yml'),Object.entries({dedicated:true,lab:true,...options}).map(([k,v])=>k+': '+v+'\n').join(''),{flag:'wx'})
    }
    const {host,port,auth,marker,allow,commands,observer}=cfg
    const manifest={host,port,auth,marker,allow,commands,observer,version:cfg.server,players,observerBuild:cfg.build,
      lab:{profile:cfg.id,java:jdk('java'),plugins:paper.artifacts,properties:hash('server.properties'),
        whitelist:hash('whitelist.json'),observer:hash('plugins/AgentObserver/config.yml'),
        studio:studio?hash('plugins/TickbridgeStudio/config.yml'):undefined},schematics}
    const file=join(run,'native.json')
    writeFileSync(file,JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600})
    return file
  }finally{paper.release()}
}
export const command=(text,contains,who=player)=>({player:who,action:{op:'command',text},expect:{op:'response',contains}})
export const post=(id,who=player)=>command('/tbaf '+id,'AF_POST '+id,who)
export const plugin=(name,who=player)=>({player:who,expect:{op:'paper_plugin',plugin:name}})
export async function begin(label,file,team=[player],check='AsterProbe'){
  const m=await connect(label,'--lab',file)
  const {call,phase,out,status}=m
  try{
    assert.equal(status.mode,'lab')
    assert.ok(status.capabilities.lifecycle&&status.capabilities.observer)
    assert(status.players.length>=team.length)
    phase('startup')
    await call('lab',{op:'start'},{save:'boot'})
    const ready=await call('status',{metrics:true})
    write(join(out,'ready.local.json'),ready)
    if(team.length)await joinPlayers(m,team,check)
    return m
  }catch(e){
    await call('logs',{diagnose:true},{save:'failure',probe:true}).catch(()=>{})
    await m.close()
    throw e
  }
}
export const joinPlayers=(m,team,name='AsterProbe')=>m.call('scenario',{join:true,details:true,
  steps:team.map(who=>({...plugin(name,who),together:'enter'}))})
export async function verify(m,count){
  const res=await m.call('act',{...command('/tbaf verify','AF_CHECK cells='+count+' mismatch=0'),timeoutMs:10000})
  assert.equal(res.effect.status,'observed')
  return res
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const file=prepare({players:users.slice(0,2)})
  const m=await begin('boot',file)
  try{
    const v=await m.call('act',post('plot'))
    console.log('post',v.effect)
    const s=await m.call('snapshot',{player,include:['plugins','pose','performance']})
    console.log(JSON.stringify(s).slice(0,700))
  }finally{await m.close()}
}
