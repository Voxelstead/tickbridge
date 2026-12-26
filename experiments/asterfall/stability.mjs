// Fresh, empty dedicated worlds. No match or interaction takes place.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {sha,work,write} from './mcp.mjs'
import {readFileSync} from 'node:fs'
import {play,a,wait,ticks} from './match.mjs'
const [name='stability',n='3']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(name)&&Number.isInteger(+n)&&+n>=1&&+n<=10)
const runs=[]
for(let index=0;index<Number(n);index++){
  const m=await play(name+'-'+index,1,undefined,true)
  const {call,report}=m
  try{
    await m.checkBoot()
    const jar=sha(readFileSync(join(work,'Asterfall.jar')))
    const result={index,jar,readings:[]}
    for(let i=0;i<2;i++){
      await call('wait',wait(a,ticks(i?25:1)))
      await call('act',{player:a,action:{op:'command',text:'/tbaf verify'},expect:{op:'response',contains:'AF_CHECK cells='},timeoutMs:10000})
      const {lines}=await call('logs',{contains:'AF_CHECK cells='})
      result.readings.push(lines.at(-1)?.text.match(/AF_CHECK cells=.*/)?.[0])
    }
    const log=await call('logs',{contains:'AF_FADE'})
    result.fade=log.lines.map(t=>t.text.match(/AF_FADE .*/)?.[0])
    result.exact=result.readings.every(t=>t==='AF_CHECK cells=82088 mismatch=0')
    report.check=result
    runs.push(result)
    write(join(work,name+'.json'),runs)
    console.log(JSON.stringify(result))
    if(!process.argv.includes('--measure'))assert(result.exact)
  }finally{await m.close()}
}
