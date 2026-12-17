import { writeFileSync } from 'node:fs'
import { join,relative } from 'node:path'
import { parseArgs } from 'node:util'
import { performance } from 'node:perf_hooks'
import { root,protocols,attachConfig } from './src/config.mjs'
import { digest,Fixture,scratch } from './src/fixtures.mjs'
import { ProxyFixture,installVia,folia } from './src/routing.mjs'
import { Platform } from './src/platforms.mjs'
import { conformance,emptyChecks,missingMod,features } from './src/conformance.mjs'
import { requireThat,safeText } from './src/core.mjs'

const {values}=parseArgs({options:{case:{type:'string'},group:{type:'string',default:'attach'},target:{type:'string'},jobs:{type:'string',default:'1'}}})
const jobs=Number(values.jobs)
requireThat([1,2].includes(jobs),'BAD_PARALLELISM')
const groups={
  attach:['1.21.11','26.1.2'].flatMap(v=>['vanilla-'+v,'paper-'+v]),
  routing:['folia-1.21.11','velocity-1.21.11'],
  via:['paper-1.21.11'],
  platforms:['minestom-1.21.11','fabric-1.21.11','neoforge-1.21.11','pumpkin-26.4'],
  lifecycle:['vanilla','paper','purpur','spigot'].map(k=>k+'-1.21.11'),
  versions:Object.keys(protocols).map(v=>'vanilla-'+v)
}
const group=values.group
requireThat(Object.hasOwn(groups,group),'BAD_GROUP')
const targets=groups[group].filter(k=>!values.target||values.target===k)
requireThat(targets.length,'BAD_TARGET')
const only=values.case
if(only)requireThat(values.target&&['lifecycle','versions','attach','platforms','via'].includes(group)&&
  !values.target.startsWith('pumpkin')&&['rights',...features,...(group==='lifecycle'?['restart','persistence']:[]),
    ...(values.target.startsWith('neoforge')?['missingClientMod']:[])].includes(only),'BAD_CASE')
const report=join(scratch(group),'report.json')
const rows=targets.map(target=>{
  const [server,version]=target.split('-')
  const driver=version==='26.4'?'264':protocols[version]>775?'263':'261'
  return {target,only,server,version,driver,route:group==='via'?'via':server==='velocity'?'proxy':'direct',
    client:group==='via'?'26.1.2':version,status:'untested',checks:group==='routing'?{}:emptyChecks(),
    lock:digest(join(root,driver==='261'?'drivers/261/package-lock.json':'package-lock.json')),
    replay:'node matrix.mjs --group '+group+' --target '+target+(only?' --case '+only:'')}
})
const save=()=>writeFileSync(report,JSON.stringify({group,node:process.version,platform:process.platform,rows},null,2))
const pending=[...rows]
console.log(relative(root,report))
const blocked=['EULA_REQUIRED','JAVA_REQUIRED','ARTIFACT_REQUIRED','UNPINNED','DOWNLOAD_FAILED','MISSING_DRIVER']
async function run(row){
  let host
  const start=performance.now()
  try{
    row.at='driver'
    attachConfig({host:'127.0.0.1',auth:'offline',players:['LabAlice'],version:row.client,driver:row.driver})
    row.at='fixture'
    host=group==='platforms'?new Platform(row.server,row.version):
      row.server==='velocity'?new ProxyFixture(row.version):new Fixture(row.server,row.version)
    await host.prepare()
    if(row.route==='via')await installVia(host,row)
    row.at='start'
    await host.start()
    row.checks.start={status:'pass',source:'server',time:Date.now()}
    if(row.server==='folia')await folia(host,row)
    else if(row.server==='velocity')await host.proof(row)
    else if(row.server==='pumpkin'){
      for(const check of Object.values(row.checks))if(check.status==='untested')check.status='skipped'
      row.at='ping'
      const {driver}=await import('./src/config.mjs')
      const d=driver({id:'264',client:'26.4',protocol:778})
      let pong
      for(let attempt=0;attempt<60&&host.proc&&!pong;attempt++){
        try{pong=await d.protocol.ping({host:'127.0.0.1',port:host.port,version:'26.4',closeTimeout:1000})}
        catch{await new Promise(r=>setTimeout(r,250))}
      }
      requireThat(pong,'PUMPKIN_UNREACHABLE')
      requireThat(pong.version.protocol===778&&JSON.stringify(pong.description).includes(host.marker),'PUMPKIN_PING')
      row.checks.ping={status:'pass',source:'server',protocol:pong.version.protocol}
    }else{
      if(row.route==='via')requireThat(host.lines.some(l=>l.includes('Enabling ViaVersion')),'VIA_MISSING')
      if(['neoforge','fabric'].includes(row.server))row.checks.mod={status:'pass',source:'server',hash:host.probe}
      await conformance(host,row,group==='lifecycle')
      if(row.server==='neoforge'&&(!only||only==='missingClientMod')){
        row.at='missingClientMod'
        await missingMod(host,row)
      }
    }
    row.at='stop'
    await host.stop()
    delete row.at
    row.status='pass'
  }catch(error){
    row.status=blocked.includes(error.code)?'blocked':error.code==='DRIVER_MISMATCH'?'unsupported':'fail'
    if(!only&&([...features,'rights','restart','persistence','missingClientMod'].includes(row.at))&&group!=='routing')
      row.replay+=' --case '+row.at
    row.error=safeText(error.stderr?.toString()||error.message,400).replaceAll(root,'<project>')
    row.checks[row.at]={status:row.status,error:row.error}
    for(const check of Object.values(row.checks))if(check.status==='untested')check.status='skipped'
    process.exitCode=1
  }finally{
    if(host){
      try{await host.stop()}catch{row.cleanup='failed';process.exitCode=1}
      Object.assign(row,host.provenance())
    }
    row.elapsedMs=Math.round(performance.now()-start)
    save()
    console.log(row.target,row.status,row.elapsedMs+'ms',row.at??'',row.error??'',row.status==='pass'?'':row.replay)
  }
}
save()
await Promise.all(Array.from({length:jobs},async()=>{while(pending.length)await run(pending.shift())}))
