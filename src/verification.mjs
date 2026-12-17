
import { execFileSync } from 'node:child_process'
import { readdirSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './config.mjs'
import { requireThat,sha } from './core.mjs'

const groups=['attach','versions','lifecycle','platforms','routing','via']
const profiles=['261','263']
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
    }else if(/^fixtures\/(fabric|minestom|neoforge)\//.test(name)){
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
// run output, user configurations and dependencies, include all three locks.
export function fingerprint(){
  const files=[['tools/context-proof.mjs',sha(readFileSync(join(root,'tools/context-proof.mjs')))]]
  function visit(base){
    for(const entry of readdirSync(join(root,base),{withFileTypes:true})){
      const name=base+entry.name
      if(entry.isDirectory()){
        if(['node_modules','runtime','.git','config','local','auth','.cache'].includes(entry.name))continue
        if(base||['src','fixtures','test','drivers','plugins','examples','vendor'].includes(name))visit(name+'/')
      }else if(entry.isFile()&&!name.includes('.local.')&&/\.(mjs|js|java|json|bbmodel|toml|xml|yml)$/.test(name))
        files.push([name,sha(readFileSync(join(root,name)))])
    }
  }
  visit('')
  return sha(JSON.stringify(files.sort(([a],[b])=>a<b?-1:1)))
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
