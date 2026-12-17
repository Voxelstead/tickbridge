import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readdirSync,copyFileSync,cpSync,existsSync,mkdirSync,readFileSync,symlinkSync,writeFileSync } from 'node:fs'
import { join,dirname,resolve,sep,delimiter } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root,loadConfig } from '../src/config.mjs'
import { Paper } from '../src/paper.mjs'
import { compileProbe } from '../src/platforms.mjs'
import { java,eula,digest } from '../src/fixtures.mjs'
import { requireThat } from '../src/core.mjs'

export const baseline='ff0ca5cb9da2aebdb2917feedb784908d022ec91'
const area=join(root,'runtime','ab')
export const before=join(area,baseline)
export const players=Array.from({length:8},(_,i)=>'LabPerf'+i)
export async function provision(){
  const cfg=loadConfig('263')
  const load=createRequire(join(root,'drivers/blockbench/package.json'))
  const archive=execFileSync('git',['archive','--format=zip',baseline],{cwd:process.env.TICKBRIDGE_BASE_REPO||root,windowsHide:true,maxBuffer:16000000})
  const files=load('fflate').unzipSync(archive)
  for(const [name,bytes] of Object.entries(files)){
    if(name.endsWith('/'))continue
    const to=resolve(before,name)
    requireThat(to.startsWith(before+sep),'INVALID_ARCHIVE')
    mkdirSync(dirname(to),{recursive:true})
    writeFileSync(to,bytes)
  }
  // Both server revisions use the same locked Node dependencies.
  const packages=path=>JSON.stringify(Object.entries(JSON.parse(readFileSync(path)).packages).filter(([k])=>k))
  requireThat(packages(join(root,'package-lock.json'))===packages(join(before,'package-lock.json')),'BASELINE_DEPENDENCIES_CHANGED')
  if(!existsSync(join(before,'node_modules')))symlinkSync(join(root,'node_modules'),join(before,'node_modules'),'junction')
  const builds={}
  for(const rev of ['A','B']){
    const dir=rev==='A'?before:root
    const home=join(area,rev)
    const config={...cfg,home,players,shop:false}
    mkdirSync(join(home,'cache'),{recursive:true})
    if(!existsSync(join(home,'eula.txt')))eula(home,process.env.TICKBRIDGE_EULA_FILE)
    for(const f of ['paper.jar','cache/mojang_26.3.jar']){
      const src=join(cfg.home,f),dest=join(home,f)
      if(!existsSync(dest))copyFileSync(src,dest)
      requireThat(digest(src)===digest(dest),'HASH_MISMATCH')
    }
    if(!existsSync(join(home,'libraries')))cpSync(join(cfg.home,'libraries'),join(home,'libraries'),{recursive:true})
    const libs=join(home,'libraries')
    const cp=readdirSync(libs,{recursive:true}).filter(x=>x.endsWith('.jar')).map(x=>join('libraries',x)).join(delimiter)
    const probe=compileProbe({dir:home,jdk:java(25)},cp,'ticks','meter')
    config.plugins=[{name:'TickbridgeTicks',file:probe,sha256:digest(probe)}]
    const Builder=(await import(pathToFileURL(join(dir,'src/paper.mjs')))).Paper
    const compiler=new Builder(config)
    try{compiler.build()}finally{compiler.release()}
    builds[rev]={dir,config,observer:digest(join(home,'bin/Observer.jar')),revision:rev==='A'?baseline:digest(join(root,'server.mjs'))}
  }
  return builds
}
// Only the fixture launcher is shared. Each revision owns its MCP process,
// plugin bytes, worlds, messages, timing and bot state.
export const launch=build=>new Paper(build.config)
