// Eight normal connections. No operator actions, accelerators or staged lanes.
// Each team sends one player to the Sun and one to the clockwise Koi.
import assert from 'node:assert/strict'
import {play,a,cmd,wait,ticks,inventory,parallel,market,buy,block,hold,place,dig,go} from './match.mjs'
import {rotate,wool,lane} from './lanes.mjs'
import {check} from './fight.mjs'
import {siege,afterReset} from './siege.mjs'
const [label='eight',from]=process.argv.slice(2).filter(s=>!s.startsWith('--'))
const m=await play(label,8,from)
const {crew,run,call,report,phase}=m
const path=(i,at)=>go(crew[i],...rotate(i,at))
const cardinal=['north','east','south','west']
const layer=(i,t)=>{
  const [x,z]=rotate(i,lane(i,t))
  const [u,v]=rotate(i,lane(i,t-1))
  const against=cardinal[v<z?0:u>x?1:v>z?2:3]
  assert.equal(Math.abs(u-x)+Math.abs(v-z),1)
  return place(crew[i],wool(i),[x,95,z],against)
}
const all=[0,1,2,3,4,5,6,7],sun=all.slice(0,4),koi=all.slice(4)
const group=(key,ids,fn)=>parallel(key,ids.map(i=>fn(i,crew[i])))
const location=(key,ids,to)=>group(key,ids,i=>path(i,to))
const pause=count=>wait(a,ticks(count),9800)
const checkInv=async(i,item,count)=>{
  const r=await call('observe',{player:crew[i],fields:['inventory','metrics']},{save:'items-'+i+'-'+item})
  assert.equal(r.evidence.inventorySync,true)
  const slot=r.inventory.find(x=>x.name===item&&x.slot>=36&&x.slot<45&&x.count>=count)
  assert.ok(slot,'missing '+item+' ×'+count+' for '+i)
  return slot
}
try{
  await m.start()
  const perf=async tag=>call('snapshot',{player:a,include:['performance','vitals','pose','inventory']},{save:tag})
  await perf('start')
  await run('gather',[
    ...location('forge',all,[0,-79]),pause(136),pause(134),
    ...location('stall',all,[-2,-76])
  ])
  report.iron=[]
  for(const i of all)report.iron.push((await checkInv(i,'iron_ingot',8)).count)
  for(const n of [16,32])await run('shop'+n,[
    ...group('open',all,(i,p)=>market(p,wool(i),10)),
    ...group('buy',all,(i,p)=>buy(p,wool(i),10,{op:'closed'})),
    ...group('confirm',all,(i,p)=>wait(p,inventory(wool(i),n)))
  ])
  const slots=[]
  for(const i of all)slots.push((await checkInv(i,wool(i),32)).slot-36)
  const toVault=(i,slot)=>({player:crew[i],action:{op:'command',text:'/af depot'},expect:{op:'menu',item:'gold_ingot',slot}})
  const depositor=crew[0],partner=crew[4]
  await run('vault-site',location('vault',[0,4],[0,-76]))
  const gold=async (i)=>((await check(m,crew[i])).inventory.server['minecraft:gold_ingot']??0)
  const giver=await gold(0),receiver=await gold(4)
  assert(giver>=1)
  const depositSteps=[toVault(0,3),buy(depositor,'gold_ingot',3,{op:'closed'}),wait(depositor,inventory('gold_ingot',0))]
  await run('deposit',depositSteps,{args:{requestId:'team-gold'}})
  const replay=await run('same-deposit',depositSteps,{args:{requestId:'team-gold'}})
  assert.equal(replay.replayed,true)
  const withdrawal=await run('withdrawal',[
    ...parallel('offers',[toVault(0,21),toVault(4,21)]),
    buy(partner,'gold_ingot',21,{op:'closed'}),
    wait(partner,inventory('gold_ingot',giver+receiver)),
    buy(depositor,'gold_ingot',21,{op:'closed'}),
    wait(depositor,inventory('gold_ingot',0))
  ])
  report.vault={giver,receiver,after:[await gold(0),await gold(4)],replayed:replay.replayed,completed:withdrawal.completed}
  assert.deepEqual(report.vault.after,[0,giver+receiver])
  await run('docks',[
    ...group('select',all,(i,p)=>hold(p,slots[i])),
    ...group('approach',all,i=>path(i,lane(i,0)))
  ])
  for(let t=1;t<=26;t+=2){
    const people=t<=24?all:koi
    await run('bridges-'+t,[
      ...group('first',people,i=>layer(i,t)),
      ...group('second',people,i=>layer(i,t+1)),
      ...group('advance',people,i=>path(i,lane(i,t+1)))
    ])
  }
  report.placed=200
  await perf('bridges')
  await run('goals',[
    ...group('arrive',all,i=>path(i,i<4?[0,-4]:[42,-42])),
    pause(8),cmd(a,'status','200 gebaut')
  ])
  report.diamonds=[]
  for(const i of koi)report.diamonds.push((await checkInv(i,'diamond',2)).count)
  await call('observe',{player:a,fields:['hud','entities','metrics','position'],radius:12},{save:'middle'})
  await call('view',{player:a,mode:'entities',width:512},{image:'roster',probe:true})
  await run('back',[
    ...group('edge',koi,i=>path(i,lane(i,26))),
    ...group('turn',koi,i=>path(i,lane(i,0))),
    ...location('return',koi,[2,-76])
  ])
  await run('upgrades',[
    ...group('open',koi,(i,p)=>market(p,'iron_chestplate',12,true)),
    ...group('pay',koi,(i,p)=>buy(p,'iron_chestplate',12,{op:'closed'})),
    ...group('confirm',koi,(i,p)=>wait(p,inventory('diamond',report.diamonds[i-4]-2)))
  ])
  report.armour=[]
  for(const i of sun){
    const r=await call('observe',{player:crew[i],fields:['inventory'],slots:[5,6,7,8]},{save:'armor-'+i})
    assert(r.inventory.every(slot=>slot.components.enchantments?.some(e=>e[1]===1)))
    report.armour.push(r.inventory[1])
  }
  await perf('enhanced')
  await run('protect',[
    ...location('bed',koi,[0,-66]),
    ...group('guard',koi,(i,p)=>{
      const [x,z]=rotate(i,[0,-64])
      return {player:p,action:{op:'dig',at:[x,96,z],expected:wool(i).replace('wool','bed'),ms:850},expect:{op:'response',contains:'eigenes Bett'}}
    })
  ])
  for(const i of koi){
    const [x,z]=rotate(i,[0,-64])
    const r=await check(m,crew[i],'guarded-'+i,[[x,96,z]])
    assert.equal(r.blocks[0].server,'minecraft:'+wool(i).replace('wool','bed'))
  }
  report.guarded=true
  if(process.argv.includes('--siege'))await siege(m,{rotate,group,location,sun,koi,all,wool})
  else await run('retire',group('leave',[1,2,3,5,6,7],(i,p)=>cmd(p,'leave','Hafen verlassen')))
  await run('winner',[pause(5),cmd(a,'status','RESULT')])
  const result=await call('logs',{contains:'AF_RESULT'})
  report.result=result.lines.at(-1)?.text.match(/AF_RESULT.*/)?.[0]
  assert(report.result?.includes('winner=red'))
  await run('reset',[pause(148),cmd(a,'status','WAITING'),cmd(a,'status','0 gebaut')])
  await perf('reset-check')
  await afterReset(m,from)
  report.ok=true
  console.log('PASS 8 players',report.result)
}finally{await m.close()}
