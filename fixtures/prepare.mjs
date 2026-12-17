
import { existsSync, mkdirSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '../src/config.mjs'
import { Paper } from '../src/paper.mjs'
import { artifact, binary, digest, eula } from '../src/fixtures.mjs'
import { requireThat } from '../src/core.mjs'

// Bootstrap only from the operator's explicit consent file. No acceptance flag.
const id=process.argv[2]
requireThat(['261','263'].includes(id),'BAD_PROFILE')
const cfg=loadConfig(id)
const paper=new Paper(cfg)
try{
  paper.lock()
  mkdirSync(join(cfg.home,'cache'),{recursive:true})
  if(!existsSync(paper.file('eula.txt')))eula(cfg.home,process.env.TICKBRIDGE_EULA_FILE)
  for(const [name,,expected] of paper.jars){
    const kind=name==='paper.jar'?'paper':'vanilla'
    const from=await binary(kind+'-'+cfg.server+'.jar',artifact(kind,cfg.server))
    const to=paper.file(name)
    if(!existsSync(to))copyFileSync(from,to,1)
    requireThat(digest(to)===expected,'HASH_MISMATCH')
  }
  if(!existsSync(paper.file('libraries'))){
    await paper.start(true)
    await paper.stop()
  }
  paper.build()
  console.log(JSON.stringify({profile:id,version:cfg.server,build:cfg.build,sha256:cfg.sha256,
    compiled:paper.compilation,plugins:Object.fromEntries(Object.keys(paper.compilation).map(key=>
      [key,digest(paper.file('bin/'+key+'.jar'))]))}))
}finally{await paper.stop()}
