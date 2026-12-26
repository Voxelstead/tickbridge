// Same ordered encounters in all variants. Each attack is identified by
// target and server event. A separate pose and health sample gates each
// next action. No assertion about competitive balance or human reactions.
import assert from 'node:assert/strict'
import {a,cmd,wait,ticks,parallel,hold,place,dig,go} from '../asterfall/match.mjs'
import {check} from '../asterfall/fight.mjs'

const block=(at,expected)=>({op:'paper_block',at,expected,sync:true})
// Compare in-workflow samples to both independent reads and a single
// mc_snapshot roster. All three use the same positions and health.
const grouped=process.argv.includes('--grouped')
const sampling=!grouped&&!process.argv.includes('--separate')
const fields=['pose','vitals']
const readback=active=>sampling?parallel('samples',active.map(t=>({player:t.victim,sample:fields}))):[]
async function participants(m,result,active){
  const names=active.map(t=>t.victim)
  const data={}
  if(sampling){
    for(const {sample} of result.steps)if(sample)data[sample.player]=sample
  }else if(grouped){
    const read=await m.call('snapshot',{player:names,common:true,include:fields})
    for(const p of names)data[p]={...read.common,...read.players[p]}
  }else{
    for(const player of names)data[player]=await m.call('snapshot',{player,include:fields})
  }
  for(const name of names){
    const sample=data[name]
    assert.equal(sample.source,'paper')
    assert(sample.pose&&sample.vitals&&sample.tick>0)
  }
  return data
}
const diff=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]))
async function bracket(m,id,pairs){
  const {run,call,crew,report}=m
  const strikes=report[id]=[]
  const duels=[]
  for(const [i,j] of pairs){
    const player=crew[i],victim=crew[j]
    const before=await check(m,victim,id+'-before-'+j)
    const v=await call('observe',{player,fields:['position','inventory','entities'],entity:'player',radius:4},{save:id+'-targets-'+i})
    const targets=v.entities.filter(e=>diff(e.at,before.pose.server)<.09)
    assert.equal(targets.length,1,'unique server-validated target for attacker '+i)
    assert(diff(v.position,targets[0].at)<=3)
    const {id:entityId,uuid}=targets[0]
    const slot=v.inventory.find(s=>s.name==='wooden_sword'&&s.slot>=36&&s.slot<45)?.slot
    assert(slot>=36)
    const target={player,action:{op:'attack',entityId,uuid,expected:'player'},expect:{op:'paper_event',action:'attack',followUp:true}}
    duels.push({i,j,player,victim,target,slot:slot-36,last:before,home:before.pose.server.map(Math.floor)})
  }
  await run(id+'-draw',[...parallel('draw',duels.map(t=>hold(t.player,t.slot))),wait(a,ticks(17))])
  for(let n=0;n<16;n++){
    const active=duels.filter(t=>!t.done)
    if(!active.length)break
    const beat=await run(id+'-strikes-'+n,[...parallel('strike',active.map(t=>t.target)),wait(a,ticks(22)),...readback(active)])
    assert(beat.steps.slice(0,active.length).every(v=>(v.effect?.status??v)==='serverObserved'))
    const checks=await participants(m,beat,active)
    const moves=[]
    for(const t of active){
      const current=checks[t.victim]
      const hp=current.vitals.serverHealth
      t.done=current.pose.mode==='SPECTATOR'
      const row={n:n+1,attacker:t.i,victim:t.j,before:t.last.vitals.serverHealth,hp,eliminated:t.done,
        moved:diff(current.pose.server,t.last.pose.server)}
      strikes.push(row)
      if(!t.done){
        assert(hp<row.before,'no damage in '+id+' to '+t.j)
        assert(row.moved>0.005,'victim did not move')
        const [x,y,z]=t.home
        moves.push(go(t.victim,x,z,y))
      }
      t.last=current
    }
    if(moves.length){
      const left=active.filter(t=>!t.done)
      const returned=await run(id+'-return-'+n,[...parallel('return',moves),...readback(left)])
      const ready=await participants(m,returned,left)
      for(const t of left)t.last=ready[t.victim]
    }
  }
  assert(duels.every(x=>x.done))
}

export async function siege(m,{rotate,group,location,sun,koi,all,wool}){
  const {run,call,crew,report}=m
  const team=(i)=>(i+1)%4
  const at=(d,z,y=96)=>{const [x,Z]=rotate(d,[0,z]);return [x,y,Z]}
  const advance=(key,z)=>group(key,sun,(i,p)=>go(p,...rotate(team(i),[0,z])))
  const half=(i,z)=>at(team(i),z)
  const smash=(p,item,pos,ms)=>{
    const step=dig(p,item,pos,ms)
    step.expect.sync=true
    return step
  }
  const shield=(i,p)=>{
    const step=place(p,wool(i),at(i,-62))
    step.action.aim='auto'
    step.expect.sync=true
    return step
  }
  await run('guard-wool',[
    ...location('flank',koi,[-2,-62]),
    ...group('shield',koi,shield),
    ...location('restore',koi,[0,-66])])
  await run('rush',[
    ...advance('cross',-14),...advance('entry',-38),...advance('pier',-60),
    ...group('armed',sun,(i,p)=>wait(p,block(half(i,-62),wool(team(i)))))
  ])
  const reads=sun.map(i=>({player:crew[i],sample:{include:['blocks'],blocks:[-62,-63,-64].map(z=>half(i,z))}}))
  const breach=await run('breach',[
    ...group('wool',sun,(i,p)=>smash(p,wool(team(i)),half(i,-62),1550)),
    ...group('beds',sun,(i,p)=>smash(p,wool(team(i)).replace('wool','bed'),half(i,-63),900)),
    ...group('heads',sun,(i,p)=>wait(p,block(half(i,-64),'air'))),
    ...group('status',all,(i,p)=>cmd(p,'status','Bett aus'))
  ],{reads})
  report.breaches=0
  for(const i of sun){
    const proof=breach.checks[crew[i]]
    assert(proof.blocks.every(s=>s.matches&&s.server==='minecraft:air'))
    report.breaches++
  }
  await run('attack',[...advance('target',-64),wait(a,ticks(6))])
  await bracket(m,'ports',sun.map(i=>[i,4+team(i)]))
  await run('crossing',[
    ...advance('bridge',-40),...advance('land',-17),...advance('core',-4),
    ...group('face',sun,(i,p)=>go(p,0,[4,6,-4,-6][i])),wait(a,ticks(4))
  ])
  await bracket(m,'semi',[[0,1],[2,3]])
  await run('last-pair',[...parallel('duel',[go(a,0,1),go(crew[2],0,-1)]),wait(a,ticks(5))])
  await bracket(m,'final',[[0,2]])
  await call('snapshot',{player:a,include:['performance','pose','vitals']},{save:'last'})
  report.out=report.ports.concat(report.semi,report.final).filter(x=>x.eliminated).length
  assert.equal(report.out,7)
}
