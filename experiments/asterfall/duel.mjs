import {play,a,b,go,cmd,wait,ticks,inventory,parallel,market,buy,wool,block,hold,place,dig} from './match.mjs'
import {finishDuel} from './fight.mjs'
const [label='duel',from]=process.argv.slice(2).filter(s=>!s.startsWith('--'))
const m=await play(label,2,from,process.argv.includes('--probe'))
const {call,run,report,phase}=m
const fields=['position','health','inventory','hud','entities','metrics','menu','world']
try{
  await m.start()
  phase('interface')
  await call('observe',{player:a,fields,radius:14},{save:'spawn'})
  await call('events',{player:a,kinds:['inventoryUnknown','inventory','dimension','reconfigure'],limit:64},{save:'post-errors'})
  await run('forge',[
    ...parallel('gather',[go(a,0,-79),go(b,0,79)]),
    ...parallel('iron',[a,b].map(p=>wait(p,inventory('iron_ingot',9),9500))),
    ...parallel('walk',[go(a,-2,-76),go(b,2,76)])
  ])
  await call('observe',{player:a,fields},{save:'inventory'})
  const counter=await call('act',{player:a,action:{op:'activate',at:[-4,96,-76],expected:'crafting_table'},expect:{op:'menu',item:'red_wool',slot:10}},{save:'counter',probe:true})
  await call('events',{player:a,kinds:['inventoryUnknown','menu','recipesUnknown','title','chat','score'],after:0,limit:64},{save:'packets'})
  await call('observe',{player:a,fields:['menu','hud']},{save:'market'})
  if(!counter.ok){
    await call('snapshot',{player:a,include:['inventory','pose','events']},{probe:true,save:'independent'})
    await call('act',market(a,'red_wool',10),{save:'remote',probe:true})
    await call('observe',{player:a,fields},{save:'tryagain'})
    await call('events',{player:a,kinds:['inventoryUnknown','menu'],limit:12},{save:'faults'})
    throw Error('shop '+counter.error)
  }
  await call('view',{player:a,mode:'slots',width:512,pick:[.25,.25]},{image:'counter'})
  await run('shop',[
    wait(a,{op:'menu',item:'red_wool',slot:10}),buy(a,'red_wool',10,{op:'closed'}),wait(a,inventory('red_wool',16)),
    ...wool(a,'red',32),...wool(b,'yellow',16),...wool(b,'yellow',32)
  ])
  const slots=[]
  for(const player of [a,b]){
    const state=await call('observe',{player,fields},{save:'loaded'+slots.length})
    const slot=state.inventory.find(s=>s.name.endsWith('_wool')&&s.count===32)?.slot
    if(!(slot>=36&&slot<45))throw Error('wool outside hotbar')
    slots.push(slot-36)
  }
  await run('select',parallel('select',[hold(a,slots[0]),hold(b,slots[1])]))
  await run('edge',parallel('port',[go(a,0,-52),go(b,0,52)]))
  await call('observe',{player:a,fields},{save:'pier'})
  for(let i=0;i<24;i+=6){
    const steps=[]
    for(let j=0;j<6;j++){
      const z=51-i-j
      steps.push(...parallel('place'+j,[place(a,'red_wool',[0,95,-z],'north'),place(b,'yellow_wool',[0,95,z],'south')]))
      if(j%3===2)steps.push(...parallel('walk'+j,[go(a,0,-z),go(b,0,z)]))
    }
    await run('bridge'+i,steps)
  }
  await run('centre',[go(a,0,-1),wait(a,ticks(6))])
  await call('observe',{player:a,fields},{save:'pool'})
  await run('return',[go(b,0,58),go(a,0,23),go(a,0,49),go(a,0,56)])
  for(const player of [a,b])await call('observe',{player,fields},{save:'fight-'+player})
  await finishDuel(m)
}finally{await m.close()}
