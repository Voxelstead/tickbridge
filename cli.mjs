import { parseArgs, driver } from './src/config.mjs'
import { Paper, javaInfo } from './src/paper.mjs'
import { once } from 'node:events'

const [command,...args] = process.argv.slice(2)
const accept = args.includes('--accept-eula')
const c = parseArgs(args.filter(x=>x!=='--accept-eula'))
const paper = c.managed ? new Paper(c) : undefined

async function run(){
  if(command==='doctor'){
    const { data }=driver(c)
    const info={node:process.version,client:data.version.minecraftVersion,protocol:data.version.version,managed:c.managed}
    if(paper) Object.assign(info,{jdk:javaInfo(),...paper.status()})
    return console.log(info)
  }
  if(!paper) throw Error('External targets have no Paper lifecycle.')
  if(command==='prepare') await paper.prepare(accept)
  else if(command==='build') paper.build()
  else if(command==='serve'){
    await paper.start()
    console.log('Ready on 127.0.0.1:'+c.port+' · press Enter to stop')
    await Promise.race([once(process.stdin,'data'),paper.ended])
    process.stdin.pause()
  } else throw Error('Use doctor, prepare, build or serve. Optional --profile 261|263.')
  console.log(paper.status())
}
process.once('SIGINT',()=>{paper?.stop().finally(()=>process.exit(130))})
try { await run() }
catch(e) {
  if(paper) for(const row of paper.log.rows.slice(-20)) console.error(row.text || row)
  console.error(e.message)
  process.exitCode=1
} finally { await paper?.stop() }
