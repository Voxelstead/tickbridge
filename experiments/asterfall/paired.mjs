// Same 311 real cells, same empty site, same negotiated release, validation
// and cleanup for each sample. Measure the deploy operation and its readback.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {arch} from './arch.mjs'
import {work,write,player,quant,totals,users} from './mcp.mjs'
import {prepare,begin,post} from './lab.mjs'
import {compare,place,validate} from './build.mjs'
const [label='paired',count='10']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(label)&&/^(?:[1-9]|10)$/.test(count))
const schema=join(work,'arch.schem')
const m=await begin(label,prepare({players:users.slice(0,2),schematics:{read:{gate:schema}}}))
const {out,call,phase}=m
const {size,pieces}=arch()
const site={player,origin:[-7,96,24],size,waitMs:9500}
const log=[]
async function cycle(kind,i){
  const before=await call('survey',{...site,limit:1})
  assert.equal(before.unknown,0)
  assert.deepEqual(before.palette,[['air',1470]])
  const start=m.rows.length
  phase(i<0?'warm':kind)
  const t0=performance.now()
  let draft
  if(kind==='A'){
    draft=await call('model',{...site,pieces,live:true})
  }else{
    const target=await call('survey',{...site,limit:1})
    draft=await call('schematic',{op:'load',player,ref:target.ref,name:'gate'})
  }
  validate(draft,311)
  const receipt=await place(m,draft)
  await compare(m,draft.ref,0)
  const us=Math.round(1000*(performance.now()-t0))
  const end=m.rows.length
  phase('reset')
  await compare(m,before.ref,311)
  await place(m,draft,'undo')
  await compare(m,before.ref,0)
  if(i>=0)log.push({kind,i,start,end,serverUs:receipt.serverMicros,us})
}
try{
  await call('act',post('plot'))
  for(const kind of 'ABBA')await cycle(kind,-1)
  for(const [i,kind] of [...'ABBA'.repeat(Number(count))].entries())await cycle(kind,i)
}finally{
  await m.close()
  for(const r of log){
    const t=totals(m.rows.slice(r.start,r.end))
    Object.assign(r,{calls:t.calls,inB:t.inB,outB:t.outB,argT:t.argT,bodyT:t.bodyT})
  }
  const metrics={}
  for(const key of ['A','B']){
    const rows=log.filter(r=>r.kind===key)
    const stat=k=>[.5,.95].map(p=>quant(rows.map(r=>r[k]),p))
    metrics[key]={n:rows.length,us:stat('us'),serverUs:stat('serverUs'),calls:stat('calls'),argT:stat('argT'),bodyT:stat('bodyT'),outB:stat('outB')}
  }
  write(join(out,'audit.json'),{metrics,log})
  console.log(metrics)
}
