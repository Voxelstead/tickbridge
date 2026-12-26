// A minimal real-server reproducer for two legitimate out-of-window updates.
// The probe checks the player has no items and refuses to run beside the game.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {begin,post,prepare} from './lab.mjs'
import {write,player,users} from './mcp.mjs'
const [label='aux',kind='baseline']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(label)&&['baseline','candidate'].includes(kind))
const m=await begin(label,prepare({players:users.slice(0,2),studio:false}))
const {call,out,phase}=m
async function seen(){
  const o=await call('observe',{player,fields:['inventory','metrics']})
  const p=await call('snapshot',{player,include:['inventory']})
  return {sync:o.evidence.inventorySync,errors:o.metrics.inventoryErrors,items:o.inventory?.length,
    paperMatch:p.inventory.matches,storage:Object.keys(p.inventory.server).length}
}
try{
  phase('reset')
  const before=await seen()
  assert.equal(before.sync,true)
  assert.equal(before.storage,0)
  const reset=await call('act',post('aux'))
  assert.equal(reset.effect.status,'observed')
  await call('wait',{player,expect:{op:'ticks',count:3,source:'paper'}})
  const after=await seen()
  const e=await call('events',{player,kinds:['inventoryUnknown'],limit:12,after:reset.after})
  const faults=e.events.map(x=>x.data)
  const evidence={kind,before,after,faults}
  write(join(out,'audit.json'),evidence)
  console.log(evidence)
  assert.equal(after.storage,0)
  assert.equal(after.sync,kind==='candidate')
  assert.equal(after.errors-before.errors,kind==='candidate'?0:2)
  assert.equal(faults.length,after.errors-before.errors)
  assert.ok(faults.every(d=>d.packet==='set_player_inventory'&&d.detail==='player slot'))
}finally{await m.close()}
