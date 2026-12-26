// Packaging check in a second, disposable Paper home. No Observer, Studio,
// test teleport, op or game admin commands. Only start/stop on server stdin.
// The distribution deliberately omits server settings, credentials and EULA.
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline'
import {mkdirSync,mkdtempSync,cpSync,copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import assert from 'node:assert/strict'
import {Paper,settings,offlinePlayer,javaInfo} from '../../src/paper.mjs'
import {loadConfig} from '../../src/config.mjs'
import {work,home,dir,users,write,sha,connect} from './mcp.mjs'
import {appCommands} from './lab.mjs'
import {a,b,cmd,wait,parallel} from './match.mjs'
const [name='standalone']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(name))
const out=join(work,name)
mkdirSync(out,{recursive:true})
const folder=mkdtempSync(join(out,'paper-'))
const cfg=loadConfig('263',undefined,undefined,{native:true})
assert.equal(readFileSync(join(home,'eula.txt'),'utf8').trim(),'eula=true')
assert.equal(cfg.host,'127.0.0.1')
const lock=new Paper({...cfg,home:join(work,'paper263')})
const crew=users.slice(0,2),marker=randomUUID().replaceAll('-','')
const file=join(folder,'attach.local.json')
const plugin=join(folder,'plugins','Asterfall.jar')
const jar=join(work,'Asterfall.jar')
const report={jar:sha(readFileSync(jar)),config:sha(readFileSync(join(dir,'game','config.yml'))),boots:[]}
const guard='Asterfall offline. Use an explicitly enabled'
function stage(){
  for(const [f,,pin] of lock.jars){
    mkdirSync(dirname(join(folder,f)),{recursive:true})
    copyFileSync(join(home,f),join(folder,f))
    assert.equal(sha(readFileSync(join(folder,f))),pin)
  }
  for(const f of ['libraries','versions'])cpSync(join(home,f),join(folder,f),{recursive:true,errorOnExist:true,force:false})
  copyFileSync(join(home,'eula.txt'),join(folder,'eula.txt'))
  mkdirSync(join(folder,'plugins','Asterfall'),{recursive:true})
  copyFileSync(jar,plugin)
  assert.equal(sha(readFileSync(plugin)),report.jar)
  const props=settings({...cfg,marker,players:crew}).replace('level-name=world','level-name=asterfall')+'gamemode=spectator\n'
  assert(props.includes('level-name=asterfall\n'))
  writeFileSync(join(folder,'server.properties'),props,{flag:'wx'})
  write(join(folder,'whitelist.json'),crew.map(offlinePlayer))
  write(file,{version:cfg.server,auth:'offline',host:cfg.host,port:cfg.port,players:crew,marker,commands:appCommands,allow:[]})
}
async function run(id){
  const summary={id,ready:false,guard:false,clean:false,errors:0}
  report.boots.push(summary)
  const props=readFileSync(join(folder,'server.properties'),'utf8')
  for(const kv of ['server-ip=127.0.0.1','white-list=true','enforce-whitelist=true','server-port='+cfg.port,'level-name=asterfall'])
    assert(props.split(/\r?\n/).includes(kv))
  const proc=spawn(join(process.env.JAVA_HOME,'bin','java'),['-XX:ActiveProcessorCount=4','-Xms384m','-Xmx1400m','-Dterminal.jline=false',
    '-Dterminal.ansi=false','-Dfile.encoding=UTF-8','-jar','paper.jar','--nogui'],{cwd:folder,windowsHide:true,stdio:'pipe'})
  const done=new Promise(resolve=>{
    proc.once('error',()=>resolve(-1))
    proc.once('close',code=>resolve(code))
  })
  proc.stdin.on('error',()=>{})
  let timer,m
  try{
    await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(new Error('Paper readiness timeout')),125000)
      done.then(()=>reject(new Error('server quit')))
      let started=false
      for(const input of [proc.stdout,proc.stderr])createInterface({input}).on('line',line=>{
        if(line.includes(guard))summary.guard=true
        else if(line.includes('AF_BOOT ')||line.includes('[Asterfall] Asterfall offline'))reject(Error('boot failed'))
        if(/AF_READY cells=82088/.test(line))summary.ready=true
        if(line.includes('Done ('))started=true
        if(line.includes('AF_RESET placed=0'))summary.clean=true
        const winner=line.match(/AF_RESULT winner=(red|blue) placed=0/)
        if(winner)summary.result=winner[1]
        if(line.includes('AF_START players=2 teams=2'))summary.started=true
        if(line.includes('ERROR')&&!line.includes(guard))summary.errors++
        if(started&&(summary.guard||summary.ready))resolve()
      })
    })
    clearTimeout(timer)
    console.log(id,summary.ready,summary.guard)
    if(id==='unconfigured'){
      assert(summary.guard&&!summary.ready)
      return
    }
    assert(summary.ready&&!summary.guard)
    m=await connect(name+'/'+id,'--attach',file)
    assert.equal(m.status.mode,'attach')
    assert(!m.status.capabilities.observer)
    m.phase('game')
    const scenario=(save,steps,join=false)=>m.call('scenario',{join,steps,details:true},{save})
    const joiners=parallel('join',crew.map(p=>cmd(p,'join','Team ')))
    await scenario('lobby',joiners,true)
    await scenario('ready',[...parallel('ready',crew.map(p=>cmd(p,'ready','ist bereit'))),
      ...parallel('loadout',crew.map(p=>wait(p,{op:'inventory',item:'wooden_sword',count:1},9500)))])
    const check=await m.call('observe',{player:a,fields:['health','position','metrics','inventory']},{save:'proof'})
    assert.equal(check.metrics.inventoryErrors,0)
    assert(check.inventory.some(it=>it.name==='wooden_sword'))
    summary.spawn=check.position
    // A together group is unordered. Derive the winning side from the
    // observed spawn and check it again through the player's own status.
    const expected=check.position[0]===76.5?'blue':'red'
    assert.deepEqual(summary.spawn,expected==='blue'?[76.5,96,.5]:[.5,96,-75.5])
    await m.call('act',cmd(a,'status',expected==='blue'?'Blau':'Rot'))
    await scenario('quit',[cmd(b,'leave','Hafen verlassen'),wait(a,{op:'ticks',count:3}),cmd(a,'status','RESULT')])
    await scenario('reset',[wait(a,{op:'inventory',item:'wooden_sword',count:0},9600),cmd(a,'status','WAITING'),cmd(a,'leave','Hafen verlassen')])
    assert.equal(summary.result,expected)
    assert(summary.started&&summary.clean)
  }finally{
    clearTimeout(timer)
    if(m)await m.close().catch(()=>{})
    proc.stdin.end('stop\n')
    const timeout=setTimeout(()=>proc.kill(),45000)
    const rc=await done
    clearTimeout(timeout)
    summary.exit=rc
    write(join(out,'audit.json'),report)
    assert.equal(rc,0)
  }
}
javaInfo()
lock.lock()
try{
  stage()
  await run('unconfigured')
  copyFileSync(join(dir,'game','config.yml'),join(folder,'plugins','Asterfall','config.yml'))
  await run('install')
  await run('restart')
  console.log('PASS',report)
}finally{lock.release()}
