// Compare the native aim proposal, outgoing contact, plugin packet and
// independent server ray. An inventory menu alone proves none of them.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {wait,go,a,inventory,parallel,buy,cmd,ticks} from '../asterfall/match.mjs'
import {rotate,wool} from '../asterfall/lanes.mjs'
import {command,verify} from '../asterfall/lab.mjs'
import {write,totals} from '../asterfall/mcp.mjs'
import {fresh,launch,fullScan} from './fixture.mjs'

const m=await fresh('counter')
const {call,phase,out,crew}=m
const group=(tag,fn)=>parallel(tag,crew.map((p,i)=>fn(i,p)))
const spot=(i,pos)=>go(crew[i],...rotate(i,pos))
const surface=(i,pos)=>{
  const [x,z]=rotate(i,pos)
  return [x,96,z]
}
const audit={contacts:[],inventory:[],obstructions:0}
const run=m.run=async (id,steps,details=false)=>{
  phase(id)
  const r=await call('scenario',{steps,details},{save:id})
  assert.equal(r.completed,steps.length)
  return r.steps
}
const stalls=[
  ['market',[-4,-76],[1,0],'crafting_table',10,wool,'4 Eisen'],
  ['upgrade',[4,-76],[-1,0],'smithing_table',12,()=>'iron_chestplate','2 Diamanten'],
  ['vault',[2,-80],[0,1],'gold_block',3,()=>'gold_ingot','Im Team']
]
try{
  await launch(m)
  await run('gather',[
    ...group('forge',i=>spot(i,[0,-79])),
    ...group('earned',(_,p)=>wait(p,{...inventory('iron_ingot',4),atLeast:true,sync:true},8500)),
    wait(a,ticks(42))
  ])
  for(const [id,target,approach,expected,slot,item,lore] of stalls)for(const d of [1,2]){
    const tag=id+'-'+d,point=target.map((n,i)=>n+d*approach[i])
    await run(tag+'-path',group('serve',i=>spot(i,point)))
    if(id==='market'&&d===1){
      // Leave the generators with more than a single purchase costs.
      const have=(await call('snapshot',{player:a,include:['inventory']})).inventory.server['minecraft:iron_ingot']
      assert(have>4)
      for(const op of ['paper_inventory','inventory']){
        const expect={op,item:'iron_ingot',count:4}
        const exact=await call('wait',{player:a,expect,timeoutMs:280},{expect:'TIMEOUT'})
        const min=await call('wait',{player:a,expect:{...expect,atLeast:true},timeoutMs:1800})
        assert.equal(exact.observed,have)
        assert(min.matched && min.observed===have)
        audit.inventory.push({op,exact:exact.error,needed:4,observed:min.observed})
      }
    }
    if(id==='vault'&&d===1){
      // The centre-to-centre ray hits the overhang. Confirm the hit on
      // Paper and demand a refusal before asking for a visible contact.
      await run('occlusion',[
        ...group('look',(i,player)=>({player,action:{op:'look',at:surface(i,target)}})),
        ...group('read',(i,player)=>command('/tbaf sight','AF_SIGHT '+surface(i,target).map((v,k)=>v+Number(k===1)).join(',')+' ',player))
      ])
      for(const [i,player]of crew.entries()){
        const at=surface(i,target),origin=at.map(v=>v-4)
        const site=await call('survey',{player,origin,size:[9,9,9],waitMs:9500,format:'brief'})
        assert.equal(site.unknown,0)
        const frame=await call('view',{player,ref:site.ref,mode:'camera',width:256,fov:78,pick:[.5,.5],image:true},
          {image:'overhang-'+i})
        assert.deepEqual(frame.render.probe.hit?.at,[at[0],at[1]+1,at[2]])
        await call('act',{player,action:{op:'activate',at,expected,aim:'current'}},{expect:'NO_CLEAR_HIT'})
        audit.obstructions++
      }
    }
    const actions=await run(tag+'-open',group('open',(i,player)=>({
      player,action:{op:'activate',at:surface(i,target),expected,aim:'auto'},
      expect:{op:'menu',slot,item:item(i)}
    })),true)
    const evidence=(await call('logs',{contains:'AF_SURFACE '})).lines,refs=[]
    for(const [i,player]of crew.entries()){
      const at=surface(i,target),contact=actions[i].contact
      assert.equal(contact.method,'aimed')
      const detail=await call('observe',{player,fields:['menu'],slots:[slot]},{save:tag+'-slot'+i})
      assert(detail.ref)
      refs.push(detail.ref)
      const entry=detail.menu.items[0]
      assert.equal(entry.name,item(i))
      assert(entry.lore.some(t=>t.includes(lore)))
      const actual=evidence.map(t=>t.text).findLast(t=>t.includes('AF_SURFACE '+expected.toUpperCase()+' '+at.join(',')+' '))
      const match=actual?.match(/ packet=([A-Z]+) aimed=([A-Z]+) hit=(-?\d+,-?\d+,-?\d+) sent=(-?\d+,-?\d+,-?\d+)/)
      assert(match,'expected independent hit')
      const hit=match[3].split(',').map(Number),sent=match[4].split(',').map(Number)
      assert.equal(match[1],match[2])
      assert.equal(match[1].toLowerCase(),contact.face)
      const errorMilli=Math.max(...sent.map((n,j)=>Math.abs(n-hit[j])))
      assert(errorMilli<=1)
      assert(sent.every((n,k)=>Math.abs(n-contact.cursor[k]*1000)<=1))
      audit.contacts.push({i,id,d,at,face:contact.face,hit,sent,errorMilli})
    }
    console.log(tag,'4/4 contacts')
    if(id==='market'&&d===1){
      await run('buy-wool',[
        ...group('trade',(i,p)=>{
          const s=buy(p,item(i),slot,{op:'closed'})
          s.action.ref=refs[i]
          return s
        }),
        ...group('check',(i,p)=>wait(p,{...inventory(item(i),16),sync:true,closed:true}))
      ])
    }else{
      await run(tag+'-close',group('close',(i,player)=>({player,action:{op:'close',ref:refs[i]},expect:{op:'closed'}})))
    }
  }
  await run('finish',[...crew.slice(1).map(p=>cmd(p,'leave','Hafen verlassen')),wait(a,ticks(150),9900),cmd(a,'status','WAITING')])
  await verify(m,82088)
  audit.verified=await fullScan(m,crew[3])
  assert.equal(audit.contacts.length,24)
  assert.equal(audit.obstructions,4)
  audit.ok=true
  console.log('PASS',audit.contacts.length,'server rays and packets,',audit.obstructions,'blocked,',audit.verified,'cells')
}finally{
  await m.close()
  write(join(out,'audit.json'),{...audit,overall:totals(m.rows)})
}
