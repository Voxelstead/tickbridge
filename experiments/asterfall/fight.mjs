// Attacks are never retried on a timer alone. Re-read reach, identity and
// server health before another strike. Ticks only pace the attack cooldown.
import assert from 'node:assert/strict'
import {a,b,ticks,go,dig,wait,hold,inventory,cmd,block} from './match.mjs'
const short=(xs)=>xs.map(v=>+v.toFixed(3))
const diff=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]))
export const check=async (m,player,save,blocks)=>m.call('snapshot',{player,include:['vitals','pose','inventory',...blocks?['blocks']:[]],blocks},{save})
export async function fight(m,label,attacker=a,victim=b,final=false){
  const {call,report,run}=m
  report[label]=[]
  const data=report[label]
  const target=await check(m,victim,label+'-target')
  await run(label+'-draw',[hold(attacker,0),wait(attacker,ticks(15))])
  let last=target,uuid
  for(let i=0;i<18;i++){
    const sight=await call('observe',{player:attacker,fields:['entities','position','inventory'],entity:'player',radius:4})
    assert.equal(sight.held,0)
    assert.equal(sight.inventory.find(s=>s.slot===36)?.name,'wooden_sword')
    const candidates=sight.entities.filter(e=>diff(e.at,last.pose.server)<.09)
    assert.equal(candidates.length,1,'expected one identifiable participant in reach')
    const entity=candidates[0]
    uuid??=entity.uuid
    assert.equal(entity.uuid,uuid)
    const attack={player:attacker,action:{op:'attack',entityId:entity.id,uuid,expected:'player'}}
    const result=await call('scenario',{steps:[attack,wait(victim,ticks(14))],details:true},{save:label+'-strike'+i,probe:true})
    const after=await check(m,victim,label+'-tick'+i)
    const hit={n:i+1,range:+diff(sight.position,entity.at).toFixed(3),effect:result.steps?.[0].effect.status??result.error,
      hp0:last.vitals.serverHealth,hp1:after.vitals.serverHealth,pose:short(after.pose.server),mode:after.pose.mode}
    data.push(hit)
    console.log(label,i+1,hit.effect,hit.hp1,hit.pose,hit.mode)
    if(!result.ok)throw Error('hit '+result.error)
    if(after.pose.mode.toUpperCase()==='SPECTATOR'){
      await call('act',cmd(attacker,'status',final?'RESULT':'RUNNING'))
      const events=await call('events',{player:victim,kinds:['damage','chat','title','health'],limit:64},{save:label+'-events'})
      hit.gap=events.gap
      return
    }
    assert(after.vitals.serverHealth<last.vitals.serverHealth,'no health decrease')
    last=after
  }
  throw Error('no lethal strike')
}

export async function finishDuel(m){
  const {call,report,run}=m
  await fight(m,'kill')
  await run('respawn',[wait(b,inventory('wooden_sword',1),7500),cmd(b,'status','Bett aktiv')])
  const cells=[[0,96,63],[0,96,64]]
  await run('siege',[go(a,0,61)])
  const before=await check(m,a,'defence',cells)
  assert(before.blocks.every(x=>x.server==='minecraft:yellow_bed'))
  await run('bed',[dig(a,'yellow_bed',cells[0],850),wait(a,block(cells[1],'air')),cmd(b,'status','Bett aus')])
  const after=await check(m,a,'breach',cells)
  assert(after.blocks.every(x=>x.server==='minecraft:air'))
  report.bedRemoved=true
  await run('rematch',[go(a,0,56),go(b,0,58),wait(a,ticks(5))])
  await fight(m,'final',a,b,true)
  const result=await call('logs',{contains:'AF_RESULT'})
  const msg=result.lines.at(-1)?.text.match(/AF_RESULT.*/)?.[0]
  assert(msg?.includes('winner=red'))
  report.victory=msg
  await run('reset',[wait(a,ticks(145),9800),cmd(b,'status','WAITING'),cmd(a,'status','0 gebaut')])
  await run('new-bed',[go(b,0,67)])
  const reset=await check(m,b,'reset-proof',cells)
  assert(reset.blocks.every(x=>x.server==='minecraft:yellow_bed'))
  assert.deepEqual(reset.inventory.server,{})
  await run('new-pier',[go(b,0,52)])
  const empty=await check(m,b,'empty',[[0,95,51],[0,95,50],[0,95,49]])
  assert(empty.blocks.every(x=>x.server==='minecraft:air'))
  report.reset=true
  console.log('PASS',report.victory,report.bedRemoved,report.reset)
}
