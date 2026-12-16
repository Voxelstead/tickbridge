import { readFileSync, statSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { z } from 'zod'
import { Failure, failure, requireThat, sha } from './core.mjs'
import { scenarioStep } from './contracts.mjs'
import { preparePlan,scenario } from './scenario.mjs'

const spec=z.object({
  cases:z.array(z.object({
    id:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    start:z.enum(['fresh','restart','reuse']).default('fresh'),
    steps:z.array(scenarioStep).min(1).max(24)
  }).strict()).min(1).max(40)
}).strict()

// The suite path is supplied once by the operator. MCP callers can only
// select a case ID. Expand the two registry fields, never command strings.
export function loadSuite(cfg,path){
  requireThat(cfg.managed,'NOT_MANAGED')
  requireThat(statSync(path).size<=512*1024,'SUITE_TOO_LARGE')
  const raw=readFileSync(path,'utf8').replace(/^\uFEFF/,'')
  const parsed=JSON.parse(raw,(key,value)=>
    ['item','expected'].includes(key)&&value==='$product'?cfg.item:value)
  const result=spec.safeParse(parsed)
  if(!result.success)throw new Failure('INVALID_SUITE','Check the suite fields and step types.',
    result.error.issues.slice(0,6).map(i=>({path:i.path,message:i.message})))
  const ids=new Set()
  for(const entry of result.data.cases){
    requireThat(!ids.has(entry.id),'DUPLICATE_CASE',entry.id)
    ids.add(entry.id)
    preparePlan(cfg,name=>{
      requireThat(cfg.players.includes(name),'UNKNOWN_PLAYER',name)
      return name
    },entry.steps,false)
  }
  return {...result.data,digest:sha(raw)}
}

export async function runCase({id,suite,cfg,paper,players,signal,closing}){
  const entry=suite.cases.find(c=>c.id===id)
  requireThat(entry,'UNKNOWN_CASE','Use an ID listed in mc_status.cases.')
  const start=performance.now()
  const check=()=>requireThat(!signal?.aborted&&!closing(),'CANCELLED')
  check()
  const warm=entry.start==='reuse' && paper.phase==='ready'
  if(!warm){
    for(const p of players.values())p.leave()
    await paper.stop()
    check()
    if(entry.start==='fresh')paper.runId=undefined
    await paper.start()
  }
  check()
  const names=[...new Set(entry.steps.map(s=>s.player))]
  const joins=await Promise.allSettled(names.map(name=>players.get(name).join(signal)))
  const bad=joins.find(j=>j.status==='rejected')
  if(bad)throw bad.reason
  check()
  const setupMs=+(performance.now()-start).toFixed(2)
  const metadata={id,profile:cfg.id,digest:suite.digest,warm,boot:paper.boots,runId:paper.runId,setupMs}
  try{
    const result=await scenario(cfg,name=>players.get(name),entry.steps,signal)
    return {...metadata,...result}
  }catch(error){
    const reason=failure(error)
    throw new Failure(reason.error,reason.message,{...metadata,...reason.detail})
  }
}

function escapeXml(s){
  const chars={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}
  return String(s).replace(/[&<>"']/g,c=>chars[c])
}
export function junit(runs){
  const cases=runs.flatMap(r=>r.results.map(t=>({...t,profile:r.profile})))
  const failures=cases.filter(c=>!c.passed).length
  const body=cases.map(c=>{
    const error=c.passed?'':'<failure message="'+escapeXml(c.error)+'">'+escapeXml(c.message)+'</failure>'
    return '  <testcase classname="paper.'+escapeXml(c.profile)+'" name="'+escapeXml(c.id)+
      '" time="'+(c.totalMs/1000).toFixed(3)+'">'+error+'</testcase>'
  })
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="Tickbridge" tests="'+cases.length+'" failures="'+failures+'">',
    ...body,'</testsuite>',''].join('\n')
}
