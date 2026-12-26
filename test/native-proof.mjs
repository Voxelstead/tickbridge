import {mkdtempSync,readdirSync,writeFileSync} from 'node:fs'
import {delimiter,join,relative} from 'node:path'
import {root} from '../src/config.mjs'
import {compileProbe} from '../src/platforms.mjs'
import {digest,java,scratch} from '../src/fixtures.mjs'
import {fingerprint} from '../src/verification.mjs'
import {executable} from './client.mjs'

export function diagnostics(cfg,{plugins=[],...options}){
  const dir=mkdtempSync(join(root,'runtime','plugin-'))
  const deps=join(cfg.home,'libraries')
  const cp=readdirSync(deps,{recursive:true}).filter(x=>x.endsWith('.jar')).sort().map(x=>join(deps,x)).join(delimiter)
  const file=compileProbe({dir,jdk:java(25)},cp,'diagnostics','plugins')
  const config=join(dir,'project.json')
  writeFileSync(config,JSON.stringify({...options,plugins:[...plugins,
    {name:'TickbridgeDiagnostics',file,sha256:digest(file)}]}))
  return config
}

// Persist small, replayable assertions and timings, never client sessions,
// request IDs, raw game messages, packet dumps or operator locations.
export function record(task,profile){
  const report=join(scratch([task,profile].filter(Boolean).join('-')),'report.json')
  console.log(relative(root,report))
  const started=performance.now()
  const run={task,profile,source:fingerprint(),binary:digest(executable),status:'running',checks:[]}
  const save=()=>writeFileSync(report,JSON.stringify(run,null,2)+'\n')
  save()
  return {
    pass(...data){
      run.checks.push(data)
      save()
      console.log('PASS',...data)
    },
    finish(){
      run.elapsedMs=Math.round(performance.now()-started)
      run.status='pass'
      save()
    }
  }
}
