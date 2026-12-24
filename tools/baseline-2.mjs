// Materialize the exact Git reference, outside the user's checkout contents.
// Do not change branches, reuse a live server or run package lifecycle hooks.
import { execFileSync } from 'node:child_process'
import { mkdirSync,existsSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { root } from '../src/config.mjs'

export const revision='0c483f01362987dbfa2e9bfe3a03f570c62df2ff'
export const baseline=process.env.TICKBRIDGE_BASELINE??join(root,'runtime','baseline-'+revision.slice(0,8))
const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,maxBuffer:64*1024*1024})
export function validate(){
  for(const entry of git('ls-tree','-rz',revision).toString().split('\0').filter(Boolean)){
    const [meta,path]=entry.split('\t')
    const bytes=readFileSync(join(baseline,path))
    const id=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
    assert.equal(id,meta.split(' ')[2],'Baseline differs at '+path)
  }
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  if(!existsSync(baseline)){
    const tar=git('archive','--format=tar',revision)
    mkdirSync(baseline,{recursive:true})
    execFileSync('tar',['-xf','-','-C',baseline],{input:tar,windowsHide:true})
  }
  validate()
  if(!existsSync(join(baseline,'node_modules'))){
    const run=process.platform==='win32'?['cmd.exe','/d','/c','npm.cmd']:['npm']
    execFileSync(run[0],[...run.slice(1),'ci','--ignore-scripts','--no-fund','--no-audit'],{cwd:baseline,stdio:'inherit',windowsHide:true})
  }
  console.log('Baseline verified',revision)
}
