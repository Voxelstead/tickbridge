import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { randomUUID } from 'node:crypto'
import { mkdirSync,writeFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { root,loadConfig } from './src/config.mjs'
import { failure,requireThat } from './src/core.mjs'
import { loadSuite,junit } from './src/suite.mjs'

const {values,positionals}=parseArgs({allowPositionals:true,options:{
  profile:{type:'string',default:'263'},project:{type:'string'},parallel:{type:'boolean',default:false}
}})
requireThat(positionals.length===1 && ['263','261','both'].includes(values.profile),
  'USAGE','node suite.mjs suite.json [--profile 263|261|both] [--parallel] [--project project.json]')
const path=resolve(positionals[0])
const project=values.project?resolve(values.project):undefined
const ids=values.profile==='both'?['263','261']:[values.profile]
const runs=ids.map(profile=>{
  const cfg=loadConfig(profile,undefined,project)
  const {digest}=loadSuite(cfg,path)
  return {profile,server:cfg.server,build:cfg.build,digest,results:[]}
})
const directory=join(root,'runtime','suites',randomUUID())
mkdirSync(directory,{recursive:true})
const active=new Set()
let interrupted=false
process.once('SIGINT',()=>{
  interrupted=true
  for(const client of active)client.close().catch(()=>{})
})
async function run(record){
  const {profile,results}=record
  const client=new Client({name:'tickbridge-suite',version:'1.0.0'})
  const args=[join(root,'server.mjs'),'--profile',profile,'--compact','--suite',path]
  if(project)args.push('--project',project)
  const transport=new StdioClientTransport({command:process.execPath,args,stderr:'inherit',
    env:process.env.JAVA_HOME?{JAVA_HOME:process.env.JAVA_HOME}:{}})
  const call=async(name,args={})=>{
    const response=await client.callTool({name:'mc_'+name,arguments:args},undefined,{timeout:720000})
    requireThat(response.structuredContent,'RPC_ERROR',response.content?.[0]?.text)
    return response.structuredContent
  }
  let connected=false
  try{
    await client.connect(transport)
    active.add(client)
    connected=true
    const status=await call('status')
    requireThat(status.paper?.prepared,'NOT_PREPARED','Prepare profile '+profile+' first.')
    requireThat(status.suiteDigest===record.digest,'SUITE_CHANGED')
    for(const entry of status.cases){
      if(interrupted)break
      const start=performance.now()
      const reply=await call('case',{id:entry.id,requestId:randomUUID()})
      const totalMs=+(performance.now()-start).toFixed(2)
      const row={...reply,id:entry.id,totalMs,passed:!!reply.passed}
      results.push(row)
      console.log(profile,entry.id,row.passed?'PASS':'FAIL',row.warm?'warm':entry.start,totalMs+' ms',row.error??'')
      if(!row.passed)break
    }
    if(!interrupted){
      record.metrics=(await call('metrics')).tools
      record.plugins=(await call('status')).paper.artifacts
    }
  }catch(error){results.push({id:'runner',passed:false,totalMs:0,...failure(error)})}
  finally{
    active.delete(client)
    if(connected&&!interrupted){
      try{
        const stopped=await call('lab',{op:'stop',requestId:randomUUID()})
        requireThat(stopped.ok && stopped.phase==='stopped','UNCLEAN_SHUTDOWN')
      }catch(error){results.push({id:'shutdown',totalMs:0,passed:false,...failure(error)})}
    }
    await client.close()
  }
}
if(values.parallel)await Promise.all(runs.map(run))
else for(const record of runs)if(!interrupted)await run(record)
const failures=runs.flatMap(record=>record.results.filter(row=>!row.passed))
for(const row of failures)console.error(row.id,row.error,row.message)
writeFileSync(join(directory,'results.json'),JSON.stringify({interrupted,runs},null,2)+'\n')
writeFileSync(join(directory,'junit.xml'),junit(runs))
console.log('Reports',directory)
if(interrupted||failures.length)process.exitCode=interrupted?130:1
