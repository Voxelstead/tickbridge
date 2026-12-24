// Compare complete edit -> compile -> pin -> deploy -> fresh Paper ->
// verified GUI purchase -> clean shutdown cycles. No hot reload, shared
// world or installation into the user's project. Both 263 profiles must
// have been prepared separately with explicit operator consent.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter,join,relative,resolve } from 'node:path'
import { baseline,revision,validate } from '../tools/baseline-2.mjs'
import { loadConfig,root } from '../src/config.mjs'
import { digest,java,scratch } from '../src/fixtures.mjs'
import { jdkTool } from '../src/platforms.mjs'
import { connectCommand,executable } from './client.mjs'
import { fingerprint } from '../src/verification.mjs'

const cfg=loadConfig('263'),jdk=java(25),item=cfg.item,player='LabAlice'
const test=scratch('development'),file=join(test,'report.json')
console.log(relative(root,file))
validate()
const encoder=process.env.TICKBRIDGE_TOKENIZER
const tokenizer=encoder?createRequire(resolve(encoder,'package.json'))('gpt-tokenizer/encoding/o200k_base'):null
const info={source:fingerprint(),baseline:revision,binary:digest(executable),paper:cfg.server,build:cfg.build,
  node:process.version,platform:process.platform,java:jdk.version,tokenizer:tokenizer?'o200k_base':null,cycles:[]}
const save=()=>writeFileSync(file,JSON.stringify(info,null,2)+'\n')
const homeOf=dir=>join(dir,'runtime','paper263')
for(const dir of [baseline,root]){
  const home=homeOf(dir)
  assert(!existsSync(join(home,'owner.lock')),'Both 263 profiles must be idle')
  assert.equal(digest(join(home,'paper.jar')),cfg.sha256)
  assert.equal(digest(join(home,'cache','mojang_26.3.jar')),cfg.vanillaSha256)
  assert(existsSync(join(home,'bin','Observer.jar')),'Prepare both 263 profiles before measuring')
}
const libs=readdirSync(join(cfg.home,'libraries'),{recursive:true}).filter(x=>x.endsWith('.jar')).sort()
const cp=libs.map(x=>join('libraries',x)).join(delimiter)
const folder=join(root,'plugins','LabShop')
const source=readFileSync(join(folder,'LabShop.java'),'utf8')
const old='report(p, "STATE");'
assert.equal(source.split(old).length,2)
const builds=new Map()
const elapsed=start=>+(performance.now()-start).toFixed(3)
async function cycle(kind,tag){
  const native=kind==='native'
  const dir=join(test,kind+'-'+tag)
  const row={kind,tag,at:'compile'}
  info.cycles.push(row)
  save()
  const t=performance.now()
  const classes=join(dir,'classes'),javaFile=join(dir,'LabShop.java'),jar=join(dir,'LabShop.jar')
  mkdirSync(classes,{recursive:true})
  writeFileSync(javaFile,source.replace(old,'report(p, "' +tag+'");'))
  jdkTool(jdk,'javac',['-proc:none','-encoding','UTF-8','-d',classes,'-cp',cp,javaFile],cfg.home)
  jdkTool(jdk,'jar',['--create','--file',jar,'--date=2026-01-01T00:00:00Z','-C',classes,'.','-C',folder,'plugin.yml'],dir)
  row.plugin=digest(jar)
  if(builds.has(tag))assert.equal(builds.get(tag),row.plugin,'Both drivers must deploy identical bytes')
  builds.set(tag,row.plugin)
  const project=join(dir,'project.json')
  writeFileSync(project,JSON.stringify({shop:false,plugins:[{name:'LabShop',file:jar,sha256:row.plugin}],
    commands:['/labshop','/labbalance']}))
  row.compileMs=elapsed(t)
  const ready=performance.now()
  row.at='stage'
  const input=['--profile','263','--project',project]
  const args=native?['--lab',execFileSync(process.execPath,['tools/native-prepare.mjs',...input],
    {cwd:root,windowsHide:true,encoding:'utf8',timeout:120000}).trim()]:[join(baseline,'server.mjs'),'--compact',...input]
  const {client}=await connectCommand(native?executable:process.execPath,args)
  let serial=0
  const trace=[],sdk=[]
  let tools
  const invoke=async(op,options)=>{
    const req={name:'mc_'+op,arguments:{requestId:'trial-'+(++serial),...options}}
    const result=await client.callTool(req,undefined,{timeout:180000})
    const data=result.structuredContent
    assert(data?.ok&&!result.isError,op+' '+result.content[0]?.text.slice(0,400))
    trace.push([req,data])
    sdk.push([req,result])
    return data
  }
  try{
    tools=(await client.listTools()).tools
    row.stageAndConnectMs=elapsed(ready)
    const boot=performance.now()
    row.at='boot'
    const started=await invoke('lab',{op:'start'})
    row.startMs=elapsed(boot)
    const run=(native?started.lab:started).runId
    const base=homeOf(native?root:baseline)
    row.observer=digest(join(base,'runs',run,'plugins','Observer.jar'))
    assert.equal(digest(join(base,'runs',run,'plugins','project-0.jar')),row.plugin)
    row.at='verify'
    const action=performance.now()
    if(!native)await invoke('session',{op:'join',player})
    const enabled={op:'paper_plugin',plugin:'LabShop'}
    const open={op:'command',text:'/labshop'},menu={op:'menu',slot:4,item}
    const click={op:'click',slot:4,ref:'$menu',expected:item}
    const owned={op:'paper_inventory',item,count:4}
    const balance={op:'command',text:'/labbalance'}
    const receipt={op:'response',contains:'LAB '+tag+' balance=80 count=4'}
    const steps=native?[{expect:enabled},{action:open,expect:menu},{action:click,expect:owned},
      {action:balance,expect:receipt}]:[{expect:enabled},{action:open},{expect:menu},{action:click},
      {expect:owned},{action:balance},{expect:receipt}]
    const result=await invoke('scenario',{...(native?{join:true}:{}),steps:steps.map(s=>({player,...s}))})
    assert(native?result.completed===steps.length:result.passed)
    row.testMs=elapsed(action)
    row.verifiedMs=elapsed(t)
    row.at='shutdown'
    const stop=performance.now()
    await invoke('lab',{op:'stop'})
    row.stopMs=elapsed(stop)
  }finally{
    await client.close()
    save()
  }
  row.totalMs=elapsed(t)
  assert(!existsSync(join(homeOf(native?root:baseline),'owner.lock')))
  row.calls=trace.length
  row.catalog={tools:tools.length,bytes:Buffer.byteLength(JSON.stringify(tools)),tokens:tokenizer?.encode(JSON.stringify(tools)).length}
  row.inputTokens=tokenizer?.encode(JSON.stringify(trace.map(([req])=>req))).length
  row.outputTokens=tokenizer?.encode(JSON.stringify(trace.map(([,reply])=>reply))).length
  row.bytes=Buffer.byteLength(JSON.stringify(trace))
  row.tokens=tokenizer?.encode(JSON.stringify(trace)).length
  row.sdkBytes=Buffer.byteLength(JSON.stringify(sdk))
  row.sdkTokens=tokenizer?.encode(JSON.stringify(sdk)).length
  row.at='passed'
  console.log(kind,tag,'compiled',row.compileMs,'ms, verified',row.verifiedMs,'ms, closed',row.totalMs,'ms, calls',row.calls)
  save()
}

for(const [kind,tag] of [['baseline','ALPHA'],['native','ALPHA'],['native','BETA'],['baseline','BETA']]){
  await cycle(kind,tag)
}
assert.notEqual(builds.get('ALPHA'),builds.get('BETA'))
info.finished=new Date().toISOString()
info.status='pass'
save()
