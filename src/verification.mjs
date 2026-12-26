
import { execFileSync } from 'node:child_process'
import { readdirSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { modern,profiles as managedProfiles,root } from './config.mjs'
import { requireThat,sha } from './core.mjs'

const groups=['attach','versions','lifecycle','platforms','routing','via']
const nativeProfiles=Object.keys(managedProfiles)
const profiles=nativeProfiles.filter(id=>!managedProfiles[id].nativeOnly)
const managed=['live','project','features','studio','palette','shop-cli','shop-mcp']
const all=['unit',...groups,'context',...managed,'both','packs','load']
export function changed(base){
  requireThat(/^[a-f0-9]{7,40}$/i.test(base),'BAD_BASE')
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,encoding:'utf8'}).split('\0').filter(Boolean)
  return [...new Set([...git('diff','--name-only','--no-renames','-z',base,'--'),
    ...git('ls-files','--others','--exclude-standard','-z')])]
}

export function affected(paths){
  if(!paths?.length)return all
  const run=new Set(['unit'])
  for(const name of paths){
    if(/^(docs\/|[^/]+\.md$)/.test(name))continue
    if(name==='tools/context-proof.mjs'){run.add('context');continue}
    const test=name.match(/^test\/(live|project|features|studio|palette)\.mjs$/)
    if(test){run.add(test[1]);continue}
    if(/^(plugins\/LabShop\/|src\/orders\.mjs|test\/shop\.mjs)/.test(name)){
      for(const check of [...managed,'both'])run.add(check)
    }else if(/^plugins\/Studio\//.test(name)){
      run.add('studio');run.add('palette')
    }else if(/^plugins\/Observer\//.test(name)){
      for(const check of [...managed,'both','load','packs'])run.add(check)
    }else if(/^(drivers\/blockbench\/|fixtures\/client\/|src\/blockbench\.mjs|test\/packs\.mjs|examples\/lantern\.bbmodel$)/.test(name)){
      run.add('packs')
    }else if(/^(fixtures\/(ticks\/|baseline\.mjs|load-monitor\.mjs)|test\/load\.mjs)/.test(name)){
      run.add('load')
    }else if(/^fixtures\/(fabric|forge|minestom|neoforge)\//.test(name)){
      run.add('platforms')
    }else if(/^(fixtures\/folia\/|src\/routing\.mjs)/.test(name)){
      run.add('routing');run.add('via')
    }else if(/^drivers\/264\//.test(name)){
      run.add('versions');run.add('platforms')
    }else if(/^test\/[^/]+\.test\.mjs$/.test(name))continue
    else return all
  }
  return [...run]
}

// Identical across an exported CI workspace and the working checkout. Ignore
// run output, user configurations and dependencies, include all four locks.
export function fingerprint(){
  const files=['Cargo.lock'].map(name=>[name,sha(readFileSync(join(root,name)))])
  function visit(base){
    for(const entry of readdirSync(join(root,base),{withFileTypes:true})){
      const name=base+entry.name
      if(entry.isDirectory()){
        if(['node_modules','runtime','.git','config','local','auth','.cache'].includes(entry.name))continue
        if(base||['native','src','fixtures','test','tools','drivers','plugins','examples','vendor'].includes(name))visit(name+'/')
      }else if(entry.isFile()&&!name.includes('.local.')&&/\.(rs|zlib|mjs|js|java|json|bbmodel|toml|xml|yml)$/.test(name))
        files.push([name,sha(readFileSync(join(root,name)))])
    }
  }
  visit('')
  for(const name of readdirSync(join(root,'docs/guides')).filter(s=>s.endsWith('.md'))){
    const path='docs/guides/'+name
    files.push([path,sha(readFileSync(join(root,path)))])
  }
  return sha(JSON.stringify(files.sort(([a],[b])=>a<b?-1:1)))
}

// Exercise the exact executable selected by the operator. Building, accepting
// terms, benchmarking and signing in to external clients stay separate.
export function nativePlan(live=false){
  const task=(id,...args)=>({id,args})
  const steps=['stdio','schematic','render','design'].map(name=>[task(name,'test/native-'+name+'.mjs')])
  if(!live)return steps
  for(const name of groups)steps.push([task(name,'matrix.mjs','--native','--group',name,'--jobs','2')])
  const versions=Object.keys(modern)
  for(const [kind,file] of [['game','test/native.mjs'],['terrain','test/native-terrain.mjs']]){
    // Concurrent first-generation of two normal worlds can starve login.
    const jobs=kind==='terrain'?1:2
    for(let i=0;i<versions.length;i+=jobs)
      steps.push(versions.slice(i,i+jobs).map(v=>task(kind+'-'+v,file,v)))
  }
  steps.push([task('batch','test/native-batch.mjs','--quick')])
  for(let i=0;i<nativeProfiles.length;i+=2){
    const batch=nativeProfiles.slice(i,i+2)
    steps.push(batch.map(id=>task('build-'+id,'fixtures/prepare.mjs',id)))
    for(const project of [false,true])steps.push(batch.map(id=>
      task('lab-'+id+(project?'-project':''),'test/native-lab.mjs',id,'--studio',...(project?['--project']:[]))))
    for(const kind of ['lodge','revisions','motion'])steps.push(batch.map(id=>task(kind+'-'+id,'test/native-'+kind+'.mjs',id,...(kind==='motion'?['--reference']:[]))))
  }
  // Keep the arrival burst and multi-minute construction off shared ports.
  steps.push([task('arrivals-263','test/native-lab.mjs','263','--studio','--arrivals')])
  steps.push([task('capacity-263','test/native-capacity.mjs','263')])
  steps.push([task('silkport-263','test/native-silkport.mjs','263')])
  return steps
}

export function plan(paths){
  const selection=affected(paths)
  const task=(id,...args)=>({id,args})
  const steps=[[task('unit','npm','test')]]
  const paired=(kind,fn)=>steps.push(profiles.map(id=>task(kind+'-'+id,...fn(id))))
  for(const group of groups)if(selection.includes(group))
    steps.push([task(group,'matrix.mjs','--group',group,'--jobs','2')])
  if(selection.includes('context'))steps.push([task('context','tools/context-proof.mjs')])
  if(selection.some(k=>managed.includes(k)||['packs','both','load'].includes(k)))
    paired('build',id=>['fixtures/prepare.mjs',id])
  if(selection.includes('both'))steps.push([task('both','suite.mjs','examples/suite.json','--profile','both','--parallel')])
  for(const key of managed)if(selection.includes(key))
    paired(key,id=>key.startsWith('shop-')?['test/shop.mjs',key.slice(5),id]:['test/'+key+'.mjs',id])
  for(const key of ['packs','load'])if(selection.includes(key))steps.push([task(key,'test/'+key+'.mjs')])
  return steps
}
