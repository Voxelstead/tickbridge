// Deterministic encounter schedule for a full round. One attacker in each
// pair deals damage and the other holds position. No balance inference.
import assert from 'node:assert/strict'
import {a,cmd,wait,ticks,inventory,parallel,market,buy,block,hold,place,dig,go} from './match.mjs'
import {check} from './fight.mjs'
import {verify} from './lab.mjs'
import {read,work} from './mcp.mjs'
import {join} from 'node:path'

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
    const target={player,action:{op:'attack',entityId,uuid,expected:'player'}}
    duels.push({i,j,player,victim,target,slot:slot-36,last:before})
  }
  await run(id+'-draw',[...parallel('draw',duels.map(t=>hold(t.player,t.slot))),wait(a,ticks(17))])
  for(let n=0;n<16;n++){
    const active=duels.filter(t=>!t.done)
    if(!active.length)break
    await run(id+'-strikes-'+n,[...parallel('strike',active.map(t=>t.target)),wait(a,ticks(14))])
    for(const t of active){
      const current=await check(m,t.victim,id+'-impact-'+t.j+'-'+n)
      const hp=current.vitals.serverHealth
      t.done=current.pose.mode==='SPECTATOR'
      const row={n:n+1,attacker:t.i,victim:t.j,before:t.last.vitals.serverHealth,hp,eliminated:t.done,
        moved:diff(current.pose.server,t.last.pose.server)}
      strikes.push(row)
      // New observations gate every subsequent write. A shifted participant
      // needs re-identification and a different reach check.
      if(!t.done){
        assert(hp<row.before,'no damage in '+id+' to '+t.j)
        assert(row.moved<.09,'player moved, replan required')
      }
      t.last=current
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
  await run('guard-wool',group('shield',koi,(i,p)=>place(p,wool(i),at(i,-62))))
  await run('rush',[
    ...advance('cross',-14),...advance('entry',-38),...advance('pier',-60),
    ...group('armed',sun,(i,p)=>wait(p,block(half(i,-62),wool(team(i)))))
  ])
  await run('breach',[
    ...group('wool',sun,(i,p)=>dig(p,wool(team(i)),half(i,-62),1550)),
    ...group('beds',sun,(i,p)=>dig(p,wool(team(i)).replace('wool','bed'),half(i,-63),900)),
    ...group('heads',sun,(i,p)=>wait(p,block(half(i,-64),'air'))),
    ...group('status',all,(i,p)=>cmd(p,'status','Bett aus'))
  ])
  report.breaches=0
  for(const i of sun){
    const proof=await check(m,crew[i],'breach-proof-'+i,[-62,-63,-64].map(z=>half(i,z)))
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

export async function afterReset(m,source){
  if(source){
    const manifest=read(join(work,source,'run.local.json')).manifest
    if(read(manifest).commands.includes('/tbaf verify')){
      await verify(m,read(join(work,'geometry.json')).blocks)
      m.report.restored=true
    }
  }
}
