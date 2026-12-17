
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync,writeFileSync } from 'node:fs'
import { join,resolve,relative } from 'node:path'
import { root } from '../src/config.mjs'
import { digest,scratch } from '../src/fixtures.mjs'
import { fingerprint } from '../src/verification.mjs'

// Explicit replay, never an automatic retry. Read only the original matrix
// file. Never execute commands supplied in a report.
const [input,group,target]=process.argv.slice(2)
assert(['attach','versions','lifecycle','platforms','routing','via'].includes(group))
assert.match(target,/^[a-z]+-[0-9.]+$/)
const source=fingerprint()
const parent=JSON.parse(readFileSync(resolve(input)))
assert.equal(parent.source,source)
const step=parent.steps.find(row=>row.id===group)
assert.equal(step.status,'fail')
const original=join(root,step.proof)
assert.equal(digest(original),step.sha256)
const prior=JSON.parse(readFileSync(original)).rows.find(row=>row.target===target)
assert.equal(prior.status,'fail')
const dir=scratch('matrix-replay')
const filename=join(dir,'replay.json')
const args=['matrix.mjs','--group',group,'--target',target]
const record={group,target,source,parent:step.sha256,initialFailure:prior.at,replay:'node '+args.join(' '),
  status:'untested',started:new Date().toISOString()}
console.log(relative(root,filename))
const start=Date.now()
try{
  const result=spawnSync(process.execPath,args,{cwd:root,windowsHide:true,encoding:'utf8',timeout:600000})
  writeFileSync(join(dir,'run.log'),result.stdout+'\n'+result.stderr)
  const path=result.stdout.replaceAll('\\','/').match(/runtime\/matrix\/[\w-]+\/report\.json/)?.[0]
  assert(path)
  record.proof=path
  record.sha256=digest(join(root,path))
  const {rows}=JSON.parse(readFileSync(join(root,path)))
  assert.equal(result.status,0,result.stdout.slice(-300))
  assert.equal(rows.length,1)
  assert.equal(rows[0].status,'pass')
  assert.equal(rows[0].only,undefined)
  for(const key of ['target','server','version','build','driver','client','lock','sha256','java','route'])
    assert.equal(rows[0][key],prior[key],key)
  assert.equal(fingerprint(),source)
  assert.equal(digest(original),record.parent)
  record.status='pass'
  console.log('PASS',group,target,record.proof)
}catch(error){
  record.status='fail'
  throw error
}finally{
  record.ms=Date.now()-start
  record.finished=new Date().toISOString()
  writeFileSync(filename,JSON.stringify(record,null,2))
}
