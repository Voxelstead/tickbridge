// Ordinary store-bought wool, two fixed stand positions, no forced updates.
// A fresh game is used for each run. Keep intentionally damaged worlds isolated.
import assert from 'node:assert/strict'
import {play,a,b,go,cmd,wait,ticks,wool,hold,place,dig} from './match.mjs'
import {check} from './fight.mjs'
import {read,work} from './mcp.mjs'
import {join} from 'node:path'
import {command,post} from './lab.mjs'
const [name='updates',design='review']=process.argv.slice(2)
assert(['review','play'].includes(design))
const source=read(join(work,'geometry.json'))
assert.equal(source.sha,read(join(work,'geometry-'+design+'.json')).sha)
const m=await play(name,2,undefined,true)
const {run,call,report}=m
async function seen(key,cells){
  const v=await check(m,a,key,cells)
  const names=v.blocks.map(b=>b.server?.replace('minecraft:','')??null)
  assert(names.every(Boolean))
  console.log(key,names)
  return names
}
try{
  await m.start()
  await run('supplies',[go(a,0,-79),wait(a,ticks(35)),go(a,-2,-76),...wool(a,'red',16)])
  const s=await call('observe',{player:a,fields:['inventory']})
  const slot=s.inventory.find(x=>x.name==='red_wool').slot-36
  assert(slot>=0&&slot<9)
  const cases=[
    ['shrub',[46,96,-46],[45,96,-46],'down'],
    ['sconce',[9,99,12],[9,98,12],'north']
  ]
  report.blueprint=source.sha
  report.samples=[]
  for(const [id,subject,target,against]of cases){
    const cells=[subject,target]
    await run(id+'-reach',[post(id),wait(a,ticks(7)),hold(a,slot)])
    const before=await seen(id+'-before',cells)
    assert.equal(before[1],'air')
    await run(id+'-build',[place(a,'red_wool',target,against),wait(a,ticks(5))])
    const built=await seen(id+'-built',cells)
    assert.equal(built[1],'red_wool')
    await run(id+'-break',[dig(a,'red_wool',target,1150),wait(a,ticks(7))])
    const after=await seen(id+'-after',cells)
    assert.equal(after[1],'air')
    report.samples.push({id,subject,target,before,built,after})
  }
  await run('finish',[cmd(b,'leave','Hafen verlassen'),wait(a,ticks(153),9800),cmd(a,'status','WAITING')])
  const v=await call('act',{...command('/tbaf verify','AF_CHECK cells='),timeoutMs:10000})
  assert.equal(v.effect.status,'observed')
  const rows=await call('logs',{contains:'AF_CHECK cells='})
  report.final=rows.lines.at(-1).text.match(/AF_CHECK .*/)[0]
  report.changes=report.samples.filter(s=>s.after[0]!==s.before[0]).length
  console.log(report.changes,report.final)
  assert.equal(report.changes===0,design==='play')
  assert.equal(report.final==='AF_CHECK cells=82088 mismatch=0',design==='play')
  report.ok=true
}finally{await m.close()}
