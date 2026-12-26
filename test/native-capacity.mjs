// A full Studio ledger in a fresh private lab. No test plugin or teleport.
// Never leave an earlier part of a known over-budget batch in the world.
import assert from 'node:assert/strict'
import {stage} from '../tools/native-prepare.mjs'
import {connectNative} from './client.mjs'
import {record} from './native-proof.mjs'

const profile=process.argv[2]??'263'
const proof=record('capacity',profile)
const path=stage(['--profile',profile,'--studio','--static-plot','--revisions'])
const {client,call}=await connectNative('--lab',path)
const [a,b]=['LabAlice','LabBob']
const other=name=>name===a?b:a
const edit=(op,plan,args={},error)=>call('construct',{player:plan.player,op,ref:plan.ref,
  batch:true,...op==='undo'?{}:{deltaSha256:plan.plan.deltaSha256},...args},error)
const write=async(op,plan,count)=>{
  const result=await edit(op,plan,{reader:other(plan.player),waitMs:9500})
  assert.equal(result.changed,count)
  assert(result.synced&&result.verification.equal)
  assert.equal(result.verification.compared,plan.known)
  return result
}
const history=async player=>(await call('observe',{player,fields:['edits']})).edits.receipts
try{
  assert((await call('status')).capabilities.revisions)
  await call('lab',{op:'start'})
  await call('scenario',{join:true,steps:[a,b].map(player=>({player,together:'login',expect:{op:'paper_plugin',plugin:'TickbridgeStudio'}}))})
  const pose=async player=>(await call('snapshot',{player,include:['pose']})).pose.server
  const p=await pose(a),q=await pose(b)
  const [x,y,z]=p.map((v,k)=>Math.floor((v+q[k])/2))
  const volume=async (player,dy,rows,block,w=64)=>{
    const origin=[x-32,y+4+dy,z-32],size=[w,rows,w]
    const plan=await call('model',{player,origin,size,summary:true,live:true,waitMs:9500,
      pieces:[{block,from:[0,0,0],to:size.map(n=>n-1)}]})
    assert.equal(plan.unknown,0)
    return {player,...plan}
  }
  const empty=async(plan)=>{
    const air=await call('model',{player:a,origin:plan.origin,size:plan.size,summary:true,pieces:[{block:'air',from:[0,0,0]}]})
    for(const reader of [a,b]){
      const r=await call('compare',{player:a,ref:air.ref,reader,waitMs:4000,limit:2})
      assert.equal(r.equal,true,JSON.stringify(r.changes))
      assert.equal(r.compared,plan.known)
    }
  }
  const first=await volume(a,0,16,'stone')
  const bulk=await write('apply',first,65536)
  assert.equal(bulk.parts,16)
  const next=await volume(b,16,15,'stone_bricks')
  await write('apply',next,61440)
  const excess=await volume(b,31,2,'dirt')
  for(const checkOnly of [true,false]){
    const over=await edit('apply',excess,{checkOnly},'REVISION_BUDGET')
    assert.deepEqual([over.changed,over.newClaims,over.freeClaims,over.phase],[0,8192,4096,'check'])
  }
  await empty(excess)
  proof.pass('both readers confirm no partial write when only the first of two parts fits')
  const last=await volume(b,31,1,'dirt')
  const fit=await edit('apply',last,{checkOnly:true})
  assert.deepEqual([fit.newClaims,fit.freeClaims],[4096,4096])
  await write('apply',last,4096)
  assert.equal((await history(a)).length,16)
  const trim=await volume(b,31,1,'gold_block',1)
  const reusing=await edit('revise',trim,{checkOnly:true})
  assert.deepEqual([reusing.newClaims,reusing.freeClaims],[0,0])
  await write('revise',trim,1)
  const retained=await history(a)
  assert.equal(retained.length,15)
  assert(!retained.some(r=>r.ref===bulk.receipts[0]))
  const partial=await edit('undo',first,{},'INCOMPLETE_GROUP')
  assert.equal(partial.remaining.length,15)
  proof.pass('a full ledger allows replacements and retires only the evicted receipt across players')
  for(const plan of [trim,last,next])assert((await edit('undo',plan)).synced)
  await empty(next)
  await empty(excess)
  const clear=await volume(a,0,16,'air')
  await write('revise',clear,65536)
  await empty(first)
  proof.pass('all 131072 claimed cells cleared and confirmed by both readers')
}finally{
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
proof.finish()
