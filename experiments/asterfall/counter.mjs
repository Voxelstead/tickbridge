// Do players physically see and hit the intended shop surface when the
// client reports success? The Observer, native camera and server ray differ.
import assert from 'node:assert/strict'
import {a,go,wait,ticks,inventory,buy,parallel,cmd,play} from './match.mjs'
import {wool,rotate} from './lanes.mjs'
import {verify,command} from './lab.mjs'
const [name='counter',kind='baseline']=process.argv.slice(2)
assert(['baseline','aim'].includes(kind))
const m=await play(name,4,undefined,true,true)
const {run,call,crew,report}=m
const group=(tag,fn)=>parallel(tag,crew.map((p,i)=>fn(i,p)))
const spot=(i,pos)=>go(crew[i],...rotate(i,pos))
const surface=(i,pos)=>{
  const [x,z]=rotate(i,pos)
  return [x,96,z]
}
const stalls=[
  ['market',[-4,-76],[1,0],'crafting_table',10,wool,'4 Eisen'],
  ['upgrade',[4,-76],[-1,0],'smithing_table',12,()=>'iron_chestplate','2 Diamanten'],
  ['vault',[2,-80],[0,1],'gold_block',3,()=>'gold_ingot','Im Team']
]
const strict=kind==='aim'
const line=(player,at)=>call('act',command('/tbaf sight','AF_SIGHT '+at.join(',')+' ',player))
const log=async()=>await call('logs',{contains:'AF_SURFACE '})
report.stops=[]
try{
  await m.start()
  await run('gather',[
    ...group('forge',i=>spot(i,[0,-79])),
    ...strict||process.argv.includes('--exact')?group('earned',(_,p)=>wait(p,{...inventory('iron_ingot',4),...strict?{atLeast:true}:{}},8500)):[wait(a,ticks(32))]
  ])
  if(strict)await run('surplus',[wait(a,ticks(40))])
  const positions=await Promise.all(crew.map((p,i)=>call('snapshot',{player:p,include:['pose','inventory']},{save:'forge'+i})))
  report.iron=positions.map(v=>v.inventory.server['minecraft:iron_ingot'])
  for(const [i,v]of positions.entries()){
    assert(v.inventory.server['minecraft:iron_ingot']>=4)
    const [x,z]=rotate(i,[0,-79])
    assert(Math.hypot(v.pose.server[0]-x-.5,v.pose.server[2]-z-.5)<.3)
  }
  for(const [id,target,approach,expected,slot,item,lore] of stalls)for(const d of [1,2]){
    const tag=id+'-'+d,point=target.map((n,i)=>n+d*approach[i])
    await run(tag+'-path',[
      ...group('serve',i=>spot(i,point)),
      ...group('aim',(i,player)=>({player,action:{op:'look',at:surface(i,target)}}))
    ])
    if(strict&&id==='market'&&d===1){
      // A quantity at least sufficient to buy wool is not necessarily
      // *exactly* its price, especially at a periodically refilling well.
      const have=(await call('snapshot',{player:a,include:['inventory']})).inventory.server['minecraft:iron_ingot']
      assert(have>4)
      report.threshold=[]
      for(const op of ['paper_inventory','inventory']){
        const expect={op,item:'iron_ingot',count:4}
        const exact=await call('wait',{player:a,expect,timeoutMs:280},{expect:'TIMEOUT'})
        const min=await call('wait',{player:a,expect:{...expect,atLeast:true},timeoutMs:1800})
        assert.equal(exact.observed,have)
        assert.equal(min.observed,have)
        assert(min.matched)
        report.threshold.push({op,have,exact:exact.error,minimum:min.observed})
      }
    }
    const stops=[]
    for(const [i,player]of crew.entries()){
      const at=surface(i,target)
      const snap=await call('snapshot',{player,include:['pose','blocks'],blocks:[at]})
      assert.equal(snap.blocks[0].matches,true)
      assert.equal(snap.blocks[0].server,'minecraft:'+expected)
      const [x,y,z]=snap.pose.server
      const eye=[x,y+1.62,z]
      const site=await call('survey',{player,origin:at.map(v=>v-4),size:[9,9,9],waitMs:9500,limit:1})
      assert.equal(site.unknown,0)
      const cam=await call('view',{player,ref:site.ref,mode:'camera',eye,focus:at.map(v=>v+.5),width:256,fov:78,pick:[.5,.5]},{image:tag+'-'+i})
      const seen=cam.render.probe.hit?.at??null
      const stop={id,d,i,at,seen,eye:eye.map(v=>+v.toFixed(3))}
      stops.push(stop);report.stops.push(stop)
      if(id==='vault'&&d===1){
        const cover=[at[0],at[1]+1,at[2]]
        assert.deepEqual(seen,cover)
        assert.equal((await line(player,cover)).effect.status,'observed')
        stop.blocked=true
        if(!strict)continue
        const denied=await call('act',{player,action:{op:'activate',at,expected,aim:true}},{expect:'NO_CLEAR_HIT'})
        stop.refused=denied.error
        const face=['south','west','north','east'][i]
        const [dx,dz]=rotate(i,[0,1])
        const focus=[at[0]+.5+dx*.5,at[1]+.5,at[2]+.5+dz*.5]
        const next=await call('view',{player,ref:site.ref,mode:'camera',eye,focus,width:256,fov:78,pick:[.5,.5]},{image:tag+'-'+i+'-face'})
        stop.corrected=next.render.probe.hit?.at??null
        assert.deepEqual(stop.corrected,at)
        await call('act',{player,action:{op:'look',at,face}})
        assert.equal((await line(player,at)).effect.status,'observed')
      }else assert.deepEqual(seen,at)
    }
    if(!strict&&stops.every(s=>s.blocked))continue
    const result=await run(tag+'-open',group('open',(i,player)=>({
      player,action:{op:'activate',at:surface(i,target),expected,...kind==='aim'?{aim:true}:{}},
      expect:{op:'menu',slot,item:item(i)}
    })))
    const evidence=(await log()).lines,refs=[]
    for(const [i,player]of crew.entries()){
      const stop=stops[i]
      const detail=await call('observe',{player,fields:['menu'],slots:[slot]},{save:tag+'-slot'+i})
      assert(detail.ref)
      refs.push(detail.ref)
      const entry=detail.menu.items[0]
      assert.equal(entry.name,item(i))
      assert(entry.lore.some(t=>t.includes(lore)))
      const actual=evidence.map(t=>t.text).findLast(t=>t.includes('AF_SURFACE '+expected.toUpperCase()+' '+stop.at.join(',')+' '))
      const match=actual?.match(/ packet=([A-Z]+) aimed=([A-Z]+) hit=(-?\d+,-?\d+,-?\d+) sent=(-?\d+,-?\d+,-?\d+)/)
      assert(match,'expected independent hit')
      Object.assign(stop,{packet:match[1],aimed:match[2],hit:match[3].split(',').map(Number),sent:match[4].split(',').map(Number),lore:true,menu:result.steps[i].effect.status})
      stop.errorMilli=Math.max(...stop.sent.map((n,j)=>Math.abs(n-stop.hit[j])))
      if(strict){
        assert.equal(stop.packet,stop.aimed)
        assert(stop.errorMilli<=1)
      }
    }
    console.log(tag,stops.map(s=>s.packet+'/'+s.aimed))
    if(id==='market'&&d===1){
      await run('buy-wool',[
        ...group('trade',(i,p)=>{
          const s=buy(p,item(i),slot,{op:'closed'})
          s.action.ref=refs[i]
          return s
        }),
        ...group('check',(i,p)=>wait(p,inventory(item(i),16)))
      ])
      report.bought=true
    }else{
      await run(tag+'-close',group('close',(i,player)=>({player,action:{op:'close',ref:refs[i]},expect:{op:'closed'}})))
    }
  }
  report.opened=report.stops.filter(s=>s.menu).length
  report.same=report.stops.filter(s=>s.menu&&s.packet===s.aimed).length
  report.matching=report.stops.filter(s=>s.menu&&s.errorMilli<=1).length
  assert.equal(report.opened,strict?24:20)
  await run('finish',[...crew.slice(1).map(p=>cmd(p,'leave','Hafen verlassen')),wait(a,ticks(150),9900),cmd(a,'status','WAITING')])
  await verify(m,82088)
  report.ok=true
  console.log('PASS',report.same,'of',report.opened,'faces correspond')
}finally{await m.close()}
