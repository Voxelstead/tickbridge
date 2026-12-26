// Static support is a second question after equality. Check the real
// neighbours on a fresh isolated server without forcing any block updates.
import assert from 'node:assert/strict'
import {read,work} from './mcp.mjs'
import {join} from 'node:path'
import {command,verify} from './lab.mjs'
import {play} from './match.mjs'
const [name='supports']=process.argv.slice(2)
const m=await play(name,2,undefined,true)
try{
  await m.checkBoot()
  m.phase('support')
  const observed=await m.call('act',{...command('/tbaf support','AF_SUPPORT cells='),timeoutMs:10000})
  assert.equal(observed.effect.status,'observed')
  const log=await m.call('logs',{contains:'AF_SUPPORT'},{save:'supports'})
  const rows=log.lines.map(t=>t.text.slice(t.text.indexOf('AF_SUPPORT')))
  const [checked,different,unsupported]=rows.at(-1).match(/\d+/g).map(Number)
  assert.equal(different,0)
  const groups=rows.slice(0,-1).map(text=>{
    const [,material,count,position]=text.match(/AF_SUPPORT (\w+) count=(\d+) first=([-\d,]+)/)
    return {material,count:+count,first:position.split(',').map(Number)}
  })
  assert.equal(groups.reduce((sum,g)=>sum+g.count,0),unsupported)
  const points=unsupported?(await m.call('logs',{contains:'AF_WEAK '})).lines.flatMap(({text})=>
    text.split('AF_WEAK ').at(-1).trim().split(' ').map(row=>row.split(',').map(Number))):[]
  assert.equal(points.length,Math.min(unsupported,64))
  assert.equal(new Set(points.map(p=>p.join())).size,points.length)
  const geometry=read(join(work,'geometry.json'))
  assert.equal(geometry.blocks,checked)
  Object.assign(m.report,{checked,different,unsupported,groups,points,blueprint:geometry.sha})
  console.log(checked,different,unsupported,groups)
  await verify(m,checked)
  m.report.ok=true
}finally{await m.close()}
