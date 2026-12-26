// Compare the single-call scene reader with a true, unmodified mc_view
// composite. Coordinates here are in schematic space (anchor 0,96,0).
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {work,read,sha,write,offline,player,totals} from '../mcp.mjs'
const [name='panel',label='atlas',control='fusion']=process.argv.slice(2)
for(const v of [name,label,control])assert(/^[a-z0-9_-]+$/i.test(v))
const file=join(work,label,'Asterfall-26.3.schem')
const report=read(join(work,control,'audit.json'))
const audit=read(join(work,label,'proof.json'))
assert.equal(sha(readFileSync(file)),audit.digest)
const cam={player,eye:[.5,1.62,-75.5],focus:[.5,1.62,0],width:512,mode:'camera',fov:82,pick:[.5,.5],scene:'atlas'}
const no=await offline(name+'/denied')
try{
  const catalog=await no.client.listTools()
  assert(!('scene' in catalog.tools.find(v=>v.name==='mc_view').inputSchema.properties))
  await no.call('view',cam,{expect:'NOT_ALLOWED'})
}finally{await no.close()}
const m=await offline(name,{read:{atlas:file}})
try{
  const catalog=await m.client.listTools()
  assert('scene' in catalog.tools.find(v=>v.name==='mc_view').inputSchema.properties)
  m.phase('constraints')
  await m.call('view',{...cam,scene:'other'},{expect:'NOT_ALLOWED'})
  for(const arg of [{origin:[0,0,0]},{size:[2,2,2]},{ref:'stale'},{eye:undefined,focus:undefined},{mode:'slots',eye:undefined,focus:undefined,fov:undefined}])
    await m.call('view',{...cam,...arg},{expect:'FILE_CAMERA_ONLY'})
  await m.call('schematic',{op:'load',player,name:'atlas'},{expect:'INVALID_SCHEMATIC'})
  m.phase('camera')
  const result=await m.call('view',cam,{image:'scene',save:'scene'})
  assert.equal(result.known,audit.known)
  assert.equal(result.source,'file')
  assert.equal(result.live,false)
  assert.equal(result.ref,undefined)
  const {at,state}=result.render.probe.hit
  assert.deepEqual({at:[at[0],at[1]+96,at[2]],state},report.centre)
  const golden=readFileSync(join(work,control,'joined.png'))
  const path=join(m.out,'scene.png')
  // PNG filters differ. Compare the decoded bytes.
  const reference=readFileSync(join(work,control,'joined.rgb'))
  const {pixels}=await import('../visual/rgb.mjs')
  const rgb=pixels(path)
  const differences=[]
  for(let i=0;i<rgb.length;i+=3){
    if(rgb.readUIntBE(i,3)===reference.readUIntBE(i,3))continue
    differences.push([i/3%512,Math.floor(i/1536),rgb.subarray(i,i+3).toString('hex'),reference.subarray(i,i+3).toString('hex')])
  }
  const corner=process.argv.includes('--edge')
  assert.deepEqual(differences,corner?[[218,58,'b19731','e2eaf0'],[293,58,'b19731','e2eaf0']]:[])
  m.phase('corners')
  const edges=[]
  for(const x of [218,293]){
    const v=await m.call('view',{...cam,pick:[(x+.5)/512,58.5/288]})
    const hit=v.render.probe.hit
    edges.push(hit)
    if(corner)assert.equal(hit.state,'gold_block')
    else assert.equal(hit,null)
  }
  m.phase('warmup')
  const repeat=async()=>m.call('view',cam,{image:'repeat'})
  for(let i=0;i<3;i++)await repeat()
  m.phase('hot')
  for(let i=0;i<20;i++){
    await repeat()
    assert(readFileSync(join(m.out,'repeat.png')).equals(readFileSync(path)))
  }
  m.phase('other')
  const other=await m.call('view',{...cam,eye:[-85.40953,104.01722,193.45597],focus:[.5,1,.5],fov:59.62307},{image:'wide'})
  assert.equal(other.ref,undefined)
  m.flush()
  const proof={executable:m.meta.executable,known:audit.known,source:result.source,alias:audit.digest,
    reference:sha(golden),pixels:sha(rgb),matching:report.pixels-differences.length,differences,edges,probe:result.render.probe.hit,
    original:report.totals,hot:totals(m.rows.filter(r=>r.phase==='hot')),single:totals(m.rows.filter(r=>r.phase==='camera'))}
  write(join(m.out,'audit.json'),proof)
  console.log('PASS',proof)
}finally{await m.close()}
