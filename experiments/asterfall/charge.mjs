// An event that disappears before the normal "block equals item" check:
// buy a charge, put it between wool and glass, verify the entire lifecycle.
import assert from 'node:assert/strict'
import {play,a,b,go,cmd,wait,ticks,inventory,market,buy,hold,place,block} from './match.mjs'
import {check} from './fight.mjs'
import {verify} from './lab.mjs'
const [name='charge']=process.argv.slice(2)
const m=await play(name,2,undefined,true)
const {run,call,report}=m
const glass=[-1,96,-62],wool=[1,96,-62],fuse=[0,96,-62]
const cells=[glass,wool,fuse,[0,96,-63],[0,96,-64],[0,95,-62],[0,95,-61]]
async function snapshot(id){
  const v=await check(m,a,id,cells)
  const blocks=v.blocks.map(b=>b.server?.replace('minecraft:','')??null)
  report[id]={blocks,inventory:v.inventory.server['minecraft:tnt']??0,position:v.pose.server,hp:v.vitals.serverHealth,mode:v.pose.mode}
  console.log(id,JSON.stringify(report[id]))
  return blocks
}
try{
  await m.start()
  const stock=[['red_wool',10,16],['glass',13,6],['tnt',15,1]]
  const orders=stock.flatMap(([item,slot,count])=>[
    market(a,item,slot),buy(a,item,slot,{op:'closed'}),wait(a,inventory(item,count))
  ])
  await run('make',[go(a,0,-79),wait(a,ticks(151),9700),wait(a,ticks(151),9700),go(a,-2,-76),...orders])
  const s=await call('observe',{player:a,fields:['inventory']},{save:'inventory'})
  const slots=stock.map(([item])=>s.inventory.find(x=>x.name===item).slot-36)
  assert(slots.every(v=>v>=0&&v<9))
  await run('pier',[go(a,1,-59)])
  const clean=['air','air','air','red_bed','red_bed','smooth_sandstone','red_wool']
  assert.deepEqual(await snapshot('original'),clean)
  await run('shell',[hold(a,slots[0]),place(a,'red_wool',wool),hold(a,slots[1]),place(a,'glass',glass),hold(a,slots[2])])
  assert.deepEqual(await snapshot('built'),['glass','red_wool',...clean.slice(2)])
  const send=place(a,'tnt',fuse)
  send.expect=inventory('tnt',0)
  const use=await call('act',send,{save:'consumed'})
  assert.equal(use.effect.status,'serverObserved')
  report.consumed=use.effect.status
  const appears=await call('wait',wait(a,{op:'entity',name:'tnt',radius:8},1300),{save:'burning',probe:true})
  const lit=await call('observe',{player:a,fields:['entities','metrics'],entity:'tnt',radius:8},{save:'fuse'})
  report.seen=appears.ok
  report.targets=lit.entities?.length
  await run('clearance',[go(a,1,-58)])
  const during=await snapshot('during')
  assert.deepEqual(during,report.built.blocks)
  assert.equal(report.during.inventory,0)
  const cleared=await call('wait',wait(a,block(wool,'air'),6000),{probe:true})
  report.cleared=cleared.ok
  await call('wait',wait(a,ticks(7)))
  const after=await snapshot('blast')
  const gone=await call('observe',{player:a,fields:['entities','metrics'],entity:'tnt',radius:8})
  report.remaining=gone.entities.length
  await run('end',[cmd(b,'leave','Hafen verlassen'),wait(a,ticks(153),9800),cmd(a,'status','WAITING'),go(a,1,-59)])
  assert.deepEqual(await snapshot('reset'),clean)
  await verify(m,82088)
  report.restored=true
  assert.deepEqual(after,['glass',...clean.slice(1)])
  assert(report.cleared&&report.seen&&report.targets===1&&report.remaining===0)
  report.ok=true
  console.log('PASS charge protected original bed, floor and glass')
} finally {await m.close()}
