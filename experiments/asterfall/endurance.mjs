// Regulation time, two real players. No phase commands, clock changes or
// console access. Server tick waits are grouped below the 60 s scenario cap.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {write} from './mcp.mjs'
import {play,a,b,go,cmd,wait,ticks,inventory,parallel,wool,hold,place} from './match.mjs'
import {check} from './fight.mjs'
const [label='endurance',from]=process.argv.slice(2).filter(s=>!s.startsWith('--'))
const m=await play(label,2,from)
const {report,run,call}=m
const beds=[[0,96,63],[0,96,64]]
const peek=(player,id,blocks=[])=>call('snapshot',{player,include:['performance','pose','inventory',...blocks.length?['blocks']:[]],blocks},{save:id})
const state=(id)=>peek(a,id)
const time=n=>wait(a,ticks(n),9900)
const observe=(id)=>call('observe',{player:a,fields:['metrics','position','health','inventory','hud']},{save:id})
const points=report.moments=[]
let first
async function note(id){
  const readout=await state(id)
  const {tick,pose,inventory,performance}=readout
  const screen=await observe(id+'-hud')
  const mr={id,tick,relative:tick-first,mode:pose.mode,emerald:inventory.server['minecraft:emerald']??0,performance,
    corrections:screen.metrics.corrections,rx:screen.metrics.network.rxBytes,errors:screen.metrics.inventoryErrors}
  points.push(mr)
  console.log(id,mr.relative,mr.mode,mr.emerald)
  write(join(m.out,'moments.json'),points)
  return tick-first
}
async function advance(until){
  let dt=points.at(-1).relative
  while(dt<until){
    const steps=[]
    for(let n=until-dt;n>0&&steps.length<6;n-=145)steps.push(time(Math.min(n,145)))
    await run('ticks-'+dt,steps)
    dt=await note('sample-'+points.length)
  }
}
try{
  await m.start()
  first=(await peek(b,'start')).tick
  const original=await state('initial')
  await run('gather',[go(a,0,-79),wait(a,inventory('iron_ingot',8),9500),go(a,-2,-76),...wool(a,'red',16),...wool(a,'red',32)])
  const selected=(await observe('ready')).inventory.find(s=>s.name==='red_wool'&&s.count===32).slot-36
  assert(selected>=0&&selected<9)
  await run('edge',[hold(a,selected),go(a,0,-52)])
  for(let n=0;n<24;n+=12){
    const steps=[]
    for(let i=n;i<n+12;i++){
      const z=-51+i
      steps.push(place(a,'red_wool',[0,95,z],'north'))
      if(i%3===2)steps.push(go(a,0,z))
    }
    await run('bridges-'+n,steps)
  }
  await run('own-mid',[go(a,0,-1),wait(a,inventory('emerald',1))])
  // A disconnect costs a life, the intact bed enables a return.
  const before=await peek(b,'original')
  await call('session',{op:'leave',player:b})
  await run('cooldown',[time(20)])
  await call('session',{op:'join',player:b})
  await run('rejoin',[wait(b,inventory('wooden_sword',1),8000),cmd(b,'status','Bett aktiv')])
  const returned=await peek(b,'reconnected')
  assert.notDeepEqual(returned.marker,before.marker)
  assert.equal(returned.pose.mode,'SURVIVAL')
  await run('see-bed',[go(b,0,67)])
  report.rejoined=returned.tick-before.tick
  await note('control')
  await advance(1280)
  const pulse=await call('events',{player:a,kinds:['chat','title'],limit:64},{save:'pulse'})
  report.bonus=pulse.events.some(x=>x.data.includes('gewinnt den Rückenwind'))
  await advance(14250)
  const beforeLoss=await peek(b,'pre-bed',beds)
  assert(beforeLoss.blocks.every(c=>c.server==='minecraft:yellow_bed'))
  await advance(14430)
  const afterLoss=await peek(b,'post-bed',beds)
  assert(afterLoss.blocks.every(c=>c.server==='minecraft:air'))
  await run('no-beds',[cmd(a,'status','LAST_LIGHT'),cmd(b,'status','Bett aus')])
  report.autoBed=[beforeLoss.tick-first,afterLoss.tick-first]
  await advance(19220)
  await run('result',[cmd(a,'status','RESULT')])
  await advance(19380)
  await run('again',[cmd(b,'status','WAITING'),cmd(a,'status','0 gebaut'),go(b,0,67)])
  const reset=await check(m,b,'after-reset',beds)
  assert(reset.blocks.every(c=>c.server==='minecraft:yellow_bed'))
  assert.deepEqual(reset.inventory.server,{})
  const log=await call('logs',{contains:'AF_RESULT'})
  const result=log.lines.at(-1)?.text.match(/AF_RESULT.*/)?.[0]
  assert.equal(result,'AF_RESULT winner=draw placed=24')
  report.result=result
  // Cancel the next countdown, then test a full grace timeout from the same world.
  const ready=parallel('both',[a,b].map(p=>cmd(p,'ready','ist bereit')))
  await run('cancel',[...ready,cmd(a,'status','COUNTDOWN'),cmd(b,'ready','wartet'),cmd(a,'status','WAITING')])
  await run('next',[cmd(b,'ready','ist bereit'),wait(b,inventory('wooden_sword',1),8500)])
  await call('session',{op:'leave',player:b})
  await run('grace',[time(140),time(140),cmd(a,'status','RUNNING'),time(140),cmd(a,'status','RESULT')])
  const victory=await call('logs',{contains:'AF_RESULT'})
  assert(victory.lines.at(-1).text.includes('winner=red placed=0'))
  report.grace=true
  await run('clean',[time(145),cmd(a,'status','WAITING')])
  assert.equal(original.pose.mode,'SURVIVAL')
  console.log('PASS',report.result,report.grace,report.bonus)
}finally{await m.close()}
