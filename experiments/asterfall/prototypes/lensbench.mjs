// Paired, end-to-end wait for *one* pixel-checked frame. Input is already
// present in both cases. No timing of boot, survey or initial file creation.
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {performance} from 'node:perf_hooks'
import assert from 'node:assert/strict'
import {read,write,offline,player,work,sha,totals,quant} from '../mcp.mjs'
import {pixels} from '../visual/rgb.mjs'
const [name='lens',label='atlas',control='fusion',rounds='10']=process.argv.slice(2)
for(const v of [name,label,control])assert(/^[a-z0-9_-]+$/i.test(v))
assert(Number.isInteger(+rounds)&&+rounds>=1&&+rounds<=25)
const scene=join(work,label),base=join(work,control)
const {folder}=read(join(scene,'files.local.json'))
const audit=read(join(scene,'proof.json'))
assert.equal(audit.status,'pass')
const entire=join(scene,'Asterfall-26.3.schem')
assert.equal(sha(readFileSync(entire)),audit.digest)
const ref=readFileSync(join(base,'joined.rgb'))
const f=read(join(base,'audit.json')),eye=f.eye
assert.equal(f.different,0)
const cam={player,eye,focus:[eye[0],eye[1],0],width:512,mode:'camera',fov:f.fov,pick:[.5,.5]}
const axes=[0,1,2].map(a=>[...new Set(audit.tiles.map(t=>t.origin[a]))].sort((a,b)=>a-b))
const rank=(t)=>axes.reduce((s,v,i)=>s+Math.abs(v.indexOf(t.origin[i])-v.findLastIndex(x=>x<=eye[i])),0)
// Favour the tile path with an oracle: know precisely which tiles contributed
// in the previous matched frame, and keep each one resident. This is possible
// only at the given pose with these inputs. It does not solve general culling.
const resident=process.argv.includes('--resident')
const visible=new Set(f.contributions.map(row=>row[0]))
const tiles=audit.tiles.filter(t=>t.file&&(!resident||visible.has(t.name))).sort((a,b)=>rank(a)-rank(b))
const step=resident?7:25
const parts=[],sessions=[],log=[]
const sky=0xe2eaf0
const one={...cam,scene:'whole',eye:[.5,1.62,-75.5],focus:[.5,1.62,0]}
async function frame(kind,measure){
  const spans=sessions.map(m=>m.rows.length)
  for(const s of sessions)s.phase(measure?kind:'warmup')
  const t0=performance.now()
  let got
  if(kind==='files'){
    got=Buffer.allocUnsafe(ref.length)
    for(let i=0;i<got.length;i+=3)got.writeUIntBE(sky,i,3)
    for(const [m,batch] of parts)for(const t of batch){
      const plan=t.saved??await m.call('schematic',{op:'load',player,name:t.name})
      await m.call('view',{...cam,ref:plan.ref},{consume:bytes=>{
        const local=pixels(bytes)
        for(let i=0;i<got.length;i+=3)if(got.readUIntBE(i,3)===sky)got.writeUIntBE(local.readUIntBE(i,3),i,3)
      }})
    }
  }else{
    await sessions[0].call('view',one,{consume:b=>{got=pixels(b)}})
  }
  const elapsed=Math.round(1000*(performance.now()-t0))
  assert(got.equals(ref))
  if(measure)log.push({kind,elapsed,spans:sessions.map((s,i)=>[spans[i],s.rows.length])})
}
try{
  for(let n=0;n<tiles.length;n+=step){
    const batch=tiles.slice(n,n+step)
    const inputs=Object.fromEntries(batch.map(t=>[t.name,join(folder,t.name+'.schem')]))
    for(const t of batch)assert.equal(sha(readFileSync(inputs[t.name])),t.file)
    if(n===0)inputs.whole=entire
    const m=await offline(name+'/r'+n,{read:inputs})
    sessions.push(m)
    parts.push([m,batch])
    assert.equal(m.meta.executable,f.channels[0])
    if(resident){
      m.phase('pin')
      for(const t of batch)t.saved=await m.call('schematic',{op:'load',player,name:t.name})
    }
  }
  for(const k of 'ABBA')await frame(k==='A'?'files':'scene',false)
  for(const k of 'ABBA'.repeat(+rounds))await frame(k==='A'?'files':'scene',true)
}finally{for(const m of sessions)await m.close()}
for(const r of log){
  const rows=sessions.flatMap((s,i)=>s.rows.slice(...r.spans[i]))
  const {calls,us,argT,bodyT,mediaB,outB}=totals(rows)
  Object.assign(r,{calls,us,argT,bodyT,mediaB,outB})
  delete r.spans
}
const summary={}
for(const [kind,x] of Object.entries(Object.groupBy(log,v=>v.kind))){
  const stats=k=>[.5,.95].map(p=>quant(x.map(v=>v[k]),p))
  summary[kind]={n:x.length,...Object.fromEntries(['calls','elapsed','us','argT','bodyT','mediaB','outB'].map(k=>[k,stats(k)]))}
}
write(join(work,name,'audit.json'),{exe:sessions[0].meta.executable,pixels:sha(ref),resident,tiles:tiles.length,summary,log})
console.log(summary)
