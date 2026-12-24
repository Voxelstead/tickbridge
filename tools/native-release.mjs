// Optional packaging check. The executable itself needs neither Node nor Cargo.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)))
const {target}=parseArgs({options:{target:{type:'string'}}}).values
if(target!==undefined&&!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(target))throw Error('Use --target with a Rust target triple')
const env={...process.env}
const run=(file,args)=>execFileSync(file,args,{cwd:root,env,encoding:'utf8',stdio:['ignore','pipe','inherit'],
  windowsHide:true,maxBuffer:16*1024*1024})
const compiler=run('rustc',['-vV'])
const triple=target??compiler.match(/^host: (\S+)/m)[1]
const home=homedir()
const mappings=new Map()
function map(path,label){
  path=resolve(path)
  if(path===parse(path).root)return
  mappings.set(path,label)
  if(process.platform==='win32')mappings.set(path.replaceAll('\\','/'),label)
}
map(home,'/builder')
map(env.CARGO_HOME||join(home,'.cargo'),'/cargo')
map(env.RUSTUP_HOME||join(home,'.rustup'),'/rustup')
map(root,'/tickbridge')

// Cargo's encoded form preserves spaces in local paths. Apply mappings to
// dependencies too. Rust panic locations can survive stripping and LTO.
const flags=env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f')??env.RUSTFLAGS?.split(/\s+/).filter(Boolean)??[]
for(const [path,label] of mappings)flags.push('--remap-path-prefix='+path+'='+label)
if(triple.endsWith('-windows-gnu'))flags.push('-Clink-arg=-Wl,--no-insert-timestamp')
env.CARGO_ENCODED_RUSTFLAGS=flags.join('\x1f')
const output=run('cargo',['build','--release','--locked','--bin','tickbridge',
  '--message-format=json-render-diagnostics',...(target?['--target',target]:[])])
const artifact=output.trim().split('\n').map(line=>JSON.parse(line))
  .find(item=>item.executable&&item.target?.name==='tickbridge')
if(!artifact)throw Error('Missing binary artifact')
const binary=readFileSync(artifact.executable)
for(const path of mappings.keys()){
  for(const encoding of ['utf8','utf16le']){
    if(binary.includes(Buffer.from(path,encoding)))throw Error('Private build path found in release executable')
  }
}
console.log(JSON.stringify({target:triple,compiler:compiler.split(/\r?\n/)[0],bytes:binary.length,
  sha256:createHash('sha256').update(binary).digest('hex'),file:artifact.executable}))
