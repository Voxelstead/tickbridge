// Optional real workload, kept outside the production code and CI.
// All variants require identical placements, motion, inventory, combat
// and full readback after a forced reconnect in a fresh local lab.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {a,cmd,wait,ticks,inventory,parallel,market,buy,place,go} from '../asterfall/match.mjs'
import {rotate,wool,lane} from '../asterfall/lanes.mjs'
import {check} from '../asterfall/fight.mjs'
import {verify} from '../asterfall/lab.mjs'
import {write,totals} from '../asterfall/mcp.mjs'
import {fresh,fullScan,launch} from './fixture.mjs'
import {blueprintHash} from './input.mjs'
import {siege} from './combat.mjs'

const options=process.argv.slice(2)
assert(!options.length||options.length===1&&['--separate','--grouped','--full-markers'].includes(options[0]))
const separate=options[0]==='--separate'||options[0]==='--grouped'
const m=await fresh()
const {crew,phase,call,out}=m
const report=m.report={separate,grouped:options[0]==='--grouped',fullMarkers:options[0]==='--full-markers',blueprintHash}
let markersFrom
const scenario=async args=>{
  const result=await call('scenario',{...args,markersFrom})
  if(markersFrom){
    assert.equal(result.markersFrom,markersFrom)
    assert.equal(result.markers,undefined)
    report.guardedCalls=(report.guardedCalls??0)+1
  }
  return result
}
// Tighten the arrival check in BOTH variants. The bridge has a separate
// harness below because its grid walk has a different position radius.
const arrival=s=>{
  if(s.action?.op!=='goto')return s
  const {player,together,timeoutMs,action:{at},expect}=s
  assert.equal(s.action.radius,0)
  assert.equal(expect.op,'paper_position')
  assert.deepEqual(expect.at,[at[0]+.5,at[1],at[2]+.5])
  if(separate)return {...s,expect:{...expect,radius:.07}}
  return {player,together,timeoutMs,route:{via:[at],source:'paper'}}
}
// Combine only adjacent, identical steps already in a parallel group.
// Preserve player order, barriers, the proof and per-player result indices.
function roster(plan){
  const packed=[]
  let signature
  for(const {player,...body} of plan){
    const current=body.together&&!body.marker?JSON.stringify(body):null
    if(current&&current===signature){
      const step=packed.at(-1)
      step.player=[step.player,player].flat()
    }else packed.push({player,...body})
    signature=current
  }
  report.groupedSteps=(report.groupedSteps??0)+plan.length-packed.length
  return packed
}
const run=m.run=async (id,steps,{args={},reads=[]}={})=>{
  phase(id)
  const plan=steps.map(arrival)
  if(!separate)plan.push(...parallel('proof',reads))
  const result=await scenario({steps:separate?plan:roster(plan),...args})
  assert.equal(result.completed,plan.length)
  if(reads.length){
    const checks={}
    for(const {player,sample} of reads){
      const read=separate?await call('snapshot',{player,...sample}):
        result.steps.find(s=>s.sample?.player===player)?.sample
      assert.equal(read.source,'paper')
      assert(read.tick>0)
      checks[player]=read
    }
    result.checks=checks
  }
  return result
}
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
const row=(data,p)=>({...data.common,...data.players[p]})
try{
  await launch(m)
  const stats=async(label)=>{
    const data=await call("observe",{player:crew,common:true,fields:['sync','hud','inventory'],items:['iron_ingot','red_wool']},{save:'crew-'+label})
    for(const p of crew){
      const o=row(data,p)
      assert(o.evidence.inventorySync)
      assert.equal(o.sync.inventoryErrors,0)
      if(label==='battle')assert(o.hud.scores.some(r=>r[3]?.includes("Vier Winde")))
    }
    return data.players
  }
  const battle=await stats('battle')
  {
    const name=crew[6]
    phase("forced-rejoin")
    const old=battle[name].marker
    await call('session',{player:name,op:'leave'})
    await run('cooldown',[pause(18)])
    const fresh=await call('session',{player:name,op:'join'})
    assert.notEqual(fresh.marker.session,old.session)
    await call('act',{player:name,action:{op:'look',at:[0,96,0]},marker:old},{expect:'STALE_MARKER'})
    await run('rejoin',[wait(name,{...inventory('wooden_sword',1),sync:true,closed:true},9400),cmd(name,'status','Bett aktiv')])
    await stats('rejoined')
    const after=await call("snapshot",{player:name,include:['inventory','pose']},{save:'rejoined-loadout'})
    assert(after.inventory.matches)
    report.rejoined={player:name,mode:after.pose.mode,inventory:after.inventory.server}
  }

  const perf=async tag=>call('snapshot',{player:a,include:['performance','vitals','pose','inventory']},{save:tag})
  await perf('start')
  const together=await run('gather',[
    ...location('forge',all,[0,-79]),pause(136),pause(134),
    ...location('stall',all,[-2,-76])
  ],{args:{requestId:'squad'}})
  assert.deepEqual(Object.keys(together.markers).sort(),[...crew].sort())
  if(!separate&&!report.fullMarkers)markersFrom='squad'
  report.iron=[]
  {
    const data=await call("snapshot",{player:crew,common:true,items:['iron_ingot'],include:['inventory']},{save:'crew-storage'})
    for(const p of crew){
      const inv=row(data,p).inventory
      assert(inv.matches)
      assert(inv.server['minecraft:iron_ingot']>=8)
      report.iron.push(inv.server['minecraft:iron_ingot'])
    }
  }
  for(const n of [16,32])await run('shop'+n,[
    ...group('open',all,(i,p)=>market(p,wool(i),10)),
    ...group('buy',all,(i,p)=>buy(p,wool(i),10,{...inventory(wool(i),n),sync:true,closed:true}))
  ])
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
    ...group('select',all,(i,p)=>({player:p,action:{op:'hotbar',item:wool(i)},expect:{op:'paper_held',item:wool(i)}})),
    ...group('approach',all,i=>path(i,lane(i,0)))
  ])
  // Explicit steps and route compilation use the same side of each full
  // block. No timers replace an inventory, position or block condition.
  report.routes=[]
  const crossing=async(steps,count)=>{
    phase('bridge')
    const result=await scenario({steps,summary:true})
    assert.equal(result.completed,count)
    assert.equal(result.contacts.aimed,count/2)
    assert.equal(result.counts.serverObserved,count)
    assert(!result.unconfirmed)
    report.routes.push(count)
  }
  if(separate){
    for(let t=1;t<=26;t++){
      const groupIds=t<=24?all:koi
      await crossing([
        ...group('place',groupIds,i=>{
          const step=layer(i,t)
          step.action.aim='edge'
          step.expect.sync=true
          return step
        }),
        ...group('advance',groupIds,i=>path(i,lane(i,t)))
      ],groupIds.length*2)
    }
  }else{
    for(const [begin,end,people] of [[0,6,all],[6,12,all],[12,18,all],[18,24,all],[24,26,koi]]){
      const steps=group('walk',people,(i,player)=>{
        const [x,z]=rotate(i,lane(i,begin))
        const moves=Array.from({length:end-begin},(_,j)=>{
          const at=layer(i,begin+j+1)
          return 'swne'[cardinal.indexOf(at.action.against)]
        }).join('')
        return {player,route:{from:[x,95,z],moves,source:'paper',place:wool(i),aim:'edge'}}
      })
      await crossing(steps,people.length*(end-begin)*2)
    }
  }
  phase('land')
  report.placed=200
  await perf('bridges')
  await run('goals',[
    ...group('arrive',all,i=>path(i,i<4?[0,-4]:[42,-42])),
    pause(8),cmd(a,'status','200 gebaut')
  ])
  {
    const data=await call('observe',{player:koi.map(i=>crew[i]),common:true,fields:['inventory']},{save:'diamonds'})
    report.diamonds=koi.map(i=>{
      const r=row(data,crew[i])
      assert.equal(r.evidence.inventorySync,true)
      const slot=r.inventory.find(x=>x.name==='diamond'&&x.slot>=36&&x.slot<45&&x.count>=2)
      assert.ok(slot,'missing diamond ×2 for '+i)
      return slot.count
    })
  }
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
    ...group('confirm',koi,(i,p)=>wait(p,inventory('diamond',report.diamonds[i-4]-2))),
    ...group('gear',sun,(i,p)=>wait(p,{op:'paper_all',checks:
      ['helmet','chestplate','leggings','boots'].map((name,k)=>({op:'paper_slot',slot:k+5,item:'leather_'+name,count:1,enchantments:{'minecraft:protection':1}}))
    }))
  ])
  report.armour=[]
  {
    const names=sun.map(i=>crew[i])
    const data=await call('observe',{player:names,fields:['inventory'],slots:[5,6,7,8],common:true},{save:'armor'})
    for(const name of names){
      const r=row(data,name)
      assert(r.inventory.every(slot=>slot.components.enchantments?.some(e=>e[1]===1)))
      report.armour.push(r.inventory[1])
    }
    const check=await call('snapshot',{player:names,common:true,include:['inventory'],slots:[5,6,7,8]},{save:'team-armor'})
    for(const name of names){
      const samples=row(check,name).inventory.slots
      assert.equal(samples.length,4)
      assert(samples.every(s=>s.matches&&s.server.enchantments?.['minecraft:protection']===1),JSON.stringify(samples))
    }
    report.checkedArmour=16
  }
  await perf('enhanced')
  const guards=koi.map(i=>{
    const [x,z]=rotate(i,[0,-64])
    return {player:crew[i],sample:{include:['blocks'],blocks:[[x,96,z]]}}
  })
  const protection=await run('protect',[
    ...location('bed',koi,[0,-66]),
    ...group('guard',koi,(i,p)=>{
      const [x,z]=rotate(i,[0,-64])
      return {player:p,action:{op:'dig',at:[x,96,z],expected:wool(i).replace('wool','bed'),ms:850},expect:{op:'response',contains:'eigenes Bett'}}
    })
  ],{reads:guards})
  for(const i of koi){
    const r=protection.checks[crew[i]]
    assert(r.blocks[0].matches)
    assert.equal(r.blocks[0].server,'minecraft:'+wool(i).replace('wool','bed'))
  }
  report.guarded=true
  await siege(m,{rotate,group,location,sun,koi,all,wool})
  await run('winner',[pause(5),cmd(a,'status','RESULT')])
  const result=await call('logs',{contains:'AF_RESULT'})
  report.result=result.lines.at(-1)?.text.match(/AF_RESULT.*/)?.[0]
  assert(report.result?.includes('winner=red'))
  await run('reset',[pause(148),cmd(a,'status','WAITING'),cmd(a,'status','0 gebaut')])
  await perf('reset-check')
  await verify(m,82088)
  {
    const restored=await stats('restored')
    phase('new-reader')
    const reader=crew[2], old=restored[reader].marker
    await call('session',{player:reader,op:'leave'})
    const fresh=await call('session',{player:reader,op:'join'})
    assert.notEqual(fresh.marker.session,old.session)
    await call('act',{player:reader,action:{op:'look',at:[0,96,0]},marker:old},{expect:'STALE_MARKER'})
    report.verified=await fullScan(m,reader)
  }
  report.ok=true
  console.log('PASS',report.result,report.verified,'cells')
}finally{
  await m.close()
  const measures={
    bridge:totals(m.rows.filter(r=>r.phase==='bridge')),
    combat:totals(m.rows.filter(r=>/^(ports|semi|final)-(strikes|return)-/.test(r.phase))),
    overall:totals(m.rows)
  }
  write(join(out,'audit.json'),{...report,measures})
  console.log(JSON.stringify(measures))
}
