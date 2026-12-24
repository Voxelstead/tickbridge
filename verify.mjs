
import { spawn,spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { closeSync,openSync,readFileSync,writeFileSync,existsSync,copyFileSync,unlinkSync,mkdirSync } from 'node:fs'
import { join,relative } from 'node:path'
import { parseArgs } from 'node:util'
import { root } from './src/config.mjs'
import { scratch,digest,cache } from './src/fixtures.mjs'
import { changed,fingerprint,nativePlan,plan } from './src/verification.mjs'

const {values}=parseArgs({options:{ci:{type:'boolean'},changed:{type:'string'},plan:{type:'boolean'},
  native:{type:'boolean'},live:{type:'boolean'}}})
if(values.live&&!values.native)throw new Error('Use --native with --live')
if(values.native&&values.changed)throw new Error('--changed selects JS checks only')
const steps=values.native?nativePlan(values.live):plan(values.changed?changed(values.changed):undefined)
const command=args=>(args[0]==='npm'?args:['node',...args]).join(' ')
if(values.plan){
  for(const batch of steps)console.log(batch.map(({args})=>command(args)).join(' & '))
  process.exit(0)
}

const executable=values.native?(await import('./test/client.mjs')).executable:undefined
if(values.native&&!existsSync(executable))throw new Error('Build the executable with cargo build --release --locked or set TICKBRIDGE_TEST_EXE')
const output=scratch('verify')
const target=join(output,'results.json')
const report={started:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,
  binary:values.native?digest(executable):undefined,cargo:digest(join(root,'Cargo.lock')),
  runner:values.ci?(process.env.ACT?'act':'ci'):'local',base:values.changed,source:fingerprint(),
  locks:Object.fromEntries(['','drivers/261/','drivers/blockbench/'].map(s=>[s,digest(join(root,s,'package-lock.json'))])),
  fixtures:digest(join(root,'fixtures.json')),profiles:digest(join(root,'profiles.json')),
  steps:steps.flat().map(({id,args})=>({id,replay:command(args),status:'untested'}))}
const save=()=>writeFileSync(target,JSON.stringify(report,null,2))
console.log(relative(root,target))
save()

async function execute({id,args}){
  const step=report.steps.find(r=>r.id===id)
  const log=join(output,id+'.log')
  step.log=relative(root,log)
  const unit=args[0]==='npm'
  const windows=process.platform==='win32'
  const start=performance.now()
  const file=openSync(log,'wx')
  const child=spawn(unit&&!windows?'npm':process.execPath,
    unit?(windows?['--test','test/*.test.mjs']:['test']):args,
    {cwd:root,stdio:['ignore',file,file],windowsHide:true,detached:!windows})
  closeSync(file)
  let timeout=false
  const timer=setTimeout(()=>{
    timeout=true
    if(!child.pid)return
    if(windows)spawnSync('taskkill.exe',['/pid',String(child.pid),'/t','/f'],{windowsHide:true,timeout:10000})
    else try{process.kill(-child.pid,'SIGKILL')}catch{child.kill()}
  },(id==='versions'?25:id==='load'?18:12)*60000)
  const code=await new Promise(ok=>{
    child.once('error',error=>{step.error=error.code;ok(-1)})
    child.once('close',ok)
  })
  clearTimeout(timer)
  step.ms=Math.round(performance.now()-start)
  const text=readFileSync(log,'utf8').replaceAll(root,'<project>').replaceAll('\\','/')
  const lines=text.split(/\r?\n/).filter(Boolean)
  step.status=code===0&&!timeout?'pass':'fail'
  if(timeout)step.error='TIMEOUT'
  const raw=text.match(/runtime\/matrix\/[\w.-]+\/(?:report|measurements|context-proof|gameplay|terrain|lab|batches)\.json/)?.[0]
  const suite=text.match(/Reports .*?(runtime\/[^\r\n]+)/)?.[1]
  const shop=id.match(/^shop-(cli|mcp)-(\d+)$/)
  const proof=shop?'runtime/'+id+'.json':id.startsWith('live-')?'runtime/proof-'+id.slice(5)+'.json':
    id==='packs'?'runtime/pack-results.json':undefined
  if(step.status==='pass'&&proof){
    const dest=join(output,id+'.json')
    copyFileSync(join(root,proof),dest)
    step.proof=relative(root,dest)
  }else if(raw)step.proof=raw
  else if(suite)step.proof=suite+'/results.json'
  if(step.proof&&existsSync(join(root,step.proof))){
    step.sha256=digest(join(root,step.proof))
    const {rows,binary}=JSON.parse(readFileSync(join(root,step.proof)))
    if(values.native&&binary&&binary!==report.binary){
      step.status='fail'
      step.error='BINARY_CHANGED_DURING_RUN'
    }
    if(rows){
      step.targets=rows.length
      step.failures=rows.filter(row=>row.status!=='pass').map(({target,at,status,error,replay})=>({target,at,status,error,replay}))
      if(step.failures.length)step.status=step.failures.every(f=>f.status==='blocked')?'blocked':'fail'
    }
  }
  if(values.native&&step.status==='pass'&&!step.sha256&&!['stdio','schematic'].includes(id)&&!id.startsWith('build-')){
    step.status='fail'
    step.error='MISSING_PROOF'
  }
  if(step.status==='pass'&&id.startsWith('build-'))step.artifacts=JSON.parse(lines.at(-1))
  if(unit)step.tests=Number(text.match(/(?:pass|tests)\s+(\d+)/)?.[1])
  if(step.status!=='pass'){
    step.error??=step.failures?.[0]?.error??lines.find(l=>/Error:|AssertionError|FAIL|REQUIRED|MISMATCH/.test(l))?.slice(0,320)??'Exit '+code
    step.at=step.failures?.[0]?.at??text.match(/(?:test|fixtures|src)\/[\w/.-]+\.mjs:\d+/)?.[0]??id
    console.error(step.at,step.error,step.failures?.[0]?.replay??step.replay)
    process.exitCode=1
  }
  save()
  console.log(id,step.status,step.ms+'ms',step.targets??'',step.proof??'')
}

// Separate working copies can share a cache and a machine. Matrix ports are
// dynamic, but the prepared profiles use fixed listeners. Reserve them together
// and hold the reservation through the matched benchmark.
const lock=join(cache,'verification.lock')
let reserved=false
try{
  for(const batch of steps){
    if(batch[0].id.startsWith('build-')){
      mkdirSync(cache,{recursive:true})
      const start=performance.now()
      while(!reserved){
        try{
          writeFileSync(lock,String(process.pid),{flag:'wx'})
          reserved=true
        }catch(error){
          if(error.code!=='EEXIST')throw error
          if(performance.now()-start>1200000)break
          await sleep(1000)
        }
      }
      report.reservationWaitMs=Math.round(performance.now()-start)
      if(!reserved){
        for(const row of report.steps.filter(s=>s.status==='untested')){
          row.status='blocked'
          row.error='LAB_BUSY'
        }
        process.exitCode=1
        break
      }
    }
    await Promise.all(batch.map(execute))
    if(values.native&&batch[0].id==='stdio'&&report.steps[0].status!=='pass')break
  }
}finally{if(reserved)unlinkSync(lock)}
report.finished=new Date().toISOString()
report.status=report.steps.every(s=>s.status==='pass')?'pass':'fail'
if(fingerprint()!==report.source){
  report.status='fail'
  report.error='SOURCE_CHANGED_DURING_RUN'
  process.exitCode=1
}
if(values.native&&(!existsSync(executable)||digest(executable)!==report.binary)){
  report.status='fail'
  report.error='BINARY_CHANGED_DURING_RUN'
  process.exitCode=1
}
save()
console.log(report.status,relative(root,target))
