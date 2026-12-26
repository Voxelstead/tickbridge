// Make a disposable test build. Never patch the checkout or a user's executable.
import {join,relative} from 'node:path'
import {cpSync,copyFileSync,mkdtempSync,mkdirSync,readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {root} from '../../../src/config.mjs'
import {work,dir,sha} from '../mcp.mjs'
import assert from 'node:assert/strict'
mkdirSync(work,{recursive:true})
const set=process.argv.slice(2)
if(!set.length)set.push('codec')
const inputs={template:['model','catalog'],codec:['inventory','play'],panel:['catalog','schematic','server','render'],edge:['render'],steps:['navigation'],sight:['catalog','render'],fine:['registry','navigation','render'],revise:['studio','catalog','server','lab'],digest:['state','model'],aim:['action','navigation','state','expect','catalog']}
assert(set.every(n=>Object.hasOwn(inputs,n))&&new Set(set).size===set.length)
if(set.includes('template'))assert.equal(set.length,1,'template is a separate 26.3 experiment')
if(set.includes('aim'))assert.equal(set.length,1,'aim is a separate lab trial')
if(set.includes('digest'))assert(set.includes('revise'),'digest is gated on revision trials')
if(set.includes('revise'))assert(set.every(n=>n==='revise'||n==='digest'),'revise includes a separate operator-side Studio trial')
if(set.includes('sight'))assert(set.includes('panel')&&set.includes('edge'),'sight builds on panel and edge')
if(set.includes('fine'))assert(set.includes('steps')&&set.includes('sight'),'fine builds on steps and sight')
const folder=mkdtempSync(join(work,'trial-'))
const rel=relative(root,folder).replaceAll('\\','/')
assert(/^runtime\/asterfall\/trial-[a-zA-Z0-9_-]+$/.test(rel))
for(const file of ['Cargo.toml','Cargo.lock','profiles.json'])copyFileSync(join(root,file),join(folder,file))
cpSync(join(root,'native'),join(folder,'native'),{recursive:true,errorOnExist:true,force:false})
if(set.includes('template')){
  const file=join(work,'turns.bin')
  assert.equal(sha(readFileSync(file)),'6ae53b0414d88b03a1b8dcf6b649d7bf18ccb4c4eb35f9fc7b2d102f54eda795','run orientation.mjs on the pinned version first')
  copyFileSync(file,join(folder,'native','turns.bin'))
}
if(set.includes('revise'))cpSync(join(root,'plugins','Studio'),join(folder,'plugins','Studio'),{recursive:true,errorOnExist:true,force:false})
if(set.includes('fine')){
  mkdirSync(join(folder,'tools'))
  copyFileSync(join(root,'tools','native-data.mjs'),join(folder,'tools','native-data.mjs'))
}
const env={...process.env,CARGO_TARGET_DIR:join(folder,'target')}
const invoke=(cmd,args,cwd=folder)=>execFileSync(cmd,args,{cwd,stdio:'inherit',windowsHide:true,env})
for(const id of Object.keys(inputs).filter(v=>set.includes(v))){
  const patch=join(dir,'prototypes',id+'.patch')
  const apply=['apply','--no-index','--directory='+rel,'--whitespace=error',patch]
  invoke('git',[...apply,'--check'],root)
  invoke('git',apply,root)
}
if(set.includes('fine'))invoke(process.execPath,[join(dir,'prototypes','shapes.mjs'),relative(work,folder),'shape-diff','--generate'],root)
for(const file of new Set(set.flatMap(n=>inputs[n]))){
  const p='native/'+file+'.rs'
  assert(!readFileSync(join(folder,p)).equals(readFileSync(join(root,p))))
}
for(const command of [['fmt','--check'],['test','--locked','--offline'],['clippy','--offline','--locked','--all-targets','--','-D','warnings'],['build','--offline','--locked','--release']])
  invoke('cargo',command)
const file=join(folder,'target','release','tickbridge'+(process.platform==='win32'?'.exe':''))
console.log('Test build SHA-256',sha(readFileSync(file)))
console.log('TICKBRIDGE_TEST_EXE',file)
