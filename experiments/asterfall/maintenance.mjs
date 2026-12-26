// A BedWars tool should be useful in a match without changing the map's
// original joinery. Always use a new disposable arena for the pre-fix test.
import assert from 'node:assert/strict'
import {play,a,b,go,cmd,wait,ticks,inventory,market,buy,hold} from './match.mjs'
import {check} from './fight.mjs'
const [name='maintenance',mode='guard']=process.argv.slice(2)
assert(['guard','study'].includes(mode))
const m=await play(name,2,undefined,true)
const {run,call,report}=m
const timber=[-5,97,-74],brass=[-3,96,-70]
async function examine(id){
  const v=await check(m,a,id,[timber,brass])
  return v.blocks.map(b=>b.server)
}
try{
  await m.start()
  await run('axe',[go(a,0,-79),wait(a,ticks(135),9800),wait(a,inventory('iron_ingot',16),8500),
    go(a,-2,-76),market(a,'iron_axe',30),buy(a,'iron_axe',30,{op:'closed'}),wait(a,inventory('iron_axe',1))])
  const s=await call('observe',{player:a,fields:['inventory']},{save:'inventory'})
  const slot=s.inventory.find(x=>x.name==='iron_axe').slot-36
  assert(slot>=0&&slot<9)
  await run('hold',[hold(a,slot),go(a,-2,-73)])
  report.before=await examine('first')
  assert.deepEqual(report.before,['minecraft:spruce_log','minecraft:waxed_cut_copper'])
  for(const [i,at] of [timber,brass].entries()){
    const use={op:'activate',at,expected:report.before[i].split(':')[1]}
    await run('interact-'+i,[{player:a,action:{op:'look',at}},{player:a,action:use},wait(a,ticks(4))])
  }
  report.after=await examine('touched')
  await run('end',[cmd(b,'leave','Hafen verlassen'),wait(a,ticks(150),9900),cmd(a,'status','WAITING'),go(a,-2,-73)])
  report.reset=await examine('returned')
  const same=report.reset.every((v,i)=>v===report.before[i])
  const validation=await call('act',{player:a,action:{op:'command',text:'/tbaf verify'},expect:{op:'response',contains:'AF_CHECK cells='},timeoutMs:10000})
  assert.equal(validation.effect.status,'observed')
  const result=await call('logs',{contains:'AF_CHECK cells='})
  const resultText=result.lines.at(-1)?.text.match(/AF_CHECK cells=.*/)?.[0]
  report.geometry=resultText
  console.log(report.before,report.after,report.reset,report.geometry)
  const events=await call('logs',{contains:'AF_AXE '})
  report.axe=events.lines.map(e=>e.text.match(/AF_AXE.*/)?.[0])
  console.log(report.axe)
  if(mode==='study')assert(!same||report.geometry!=='AF_CHECK cells=82088 mismatch=0'||report.axe.length===2)
  else {
    assert(same)
    assert.equal(report.axe.length,2)
    assert(report.axe.every(line=>line.endsWith('item=DENY')))
    assert.deepEqual(report.before,report.after)
    assert.equal(resultText,'AF_CHECK cells=82088 mismatch=0')
  }
}finally{await m.close()}
