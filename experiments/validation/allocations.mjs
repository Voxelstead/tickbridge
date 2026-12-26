// This benchmark needs a global allocator. Keep the Cargo additions and
// the private test module in a disposable copy outside the product build.
import {appendFileSync,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const root=fileURLToPath(new URL('../../',import.meta.url))
const source=resolve(process.argv[2]??root)
assert(process.argv.length<=3,'Expected one optional trusted checkout')
const read=path=>readFileSync(path,'utf8')
const server=read(join(source,'native/server.rs'))
let probe=read(new URL('./allocations.rs',import.meta.url))
if(server.includes('pub fn new(cfg: Config)')){
  // The earlier constructor predates the optional swatch argument.
  probe=probe.replace('Server::new(cfg, None)','Server::new(cfg)')
}

const scratch=join(root,'runtime')
mkdirSync(scratch,{recursive:true})
const folder=mkdtempSync(join(scratch,'allocations-'))
console.log(relative(root,folder))
for(const file of ['Cargo.toml','Cargo.lock','profiles.json','fixtures.json','native','docs/guides']){
  const path=join(source,file)
  if(existsSync(path))cpSync(path,join(folder,file),{recursive:true})
}
appendFileSync(join(folder,'Cargo.toml'),'\n[dev-dependencies]\nstats_alloc = "=0.1.10"\n')
mkdirSync(join(folder,'native/server'),{recursive:true})
writeFileSync(join(folder,'native/server/allocations.rs'),probe,{flag:'wx'})
appendFileSync(join(folder,'native/server.rs'),'\n#[cfg(test)]\nmod allocations;\n')

const log=execFileSync('cargo',['test','--offline','--release','--bin','tickbridge','--','--exact',
  'server::allocations::scenario_allocations','--nocapture','--test-threads=1'],
  {cwd:folder,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','inherit'],env:{...process.env,CARGO_TARGET_DIR:join(folder,'target')}})
process.stdout.write(log)
assert.match(log,/test result: ok\. 1 passed;/)
assert.equal(log.match(/alloc\/realloc\/bytes=/g)?.length,4)
