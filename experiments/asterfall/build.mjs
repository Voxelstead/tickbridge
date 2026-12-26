// Build and verify the whole arena over MCP. The independent Probe jar
// can only read expected cells or move an authorized lab player to a named post.
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdirSync,mkdtempSync,readFileSync} from 'node:fs'
import {performance} from 'node:perf_hooks'
import {readSchematic} from '../../src/schematic.mjs'
import {work,write,sha,read,player,users,totals,sum} from './mcp.mjs'
import {volume,data,grid,xyz,Y,key,mat,state,rotate} from './canvas.mjs'
import {generate,recipe,slices} from './tiles.mjs'
import {compose,encodeMap} from './map.mjs'
import {prepare,begin,post,verify,joinPlayers,command} from './lab.mjs'
import {sequence} from './prototypes/sequence.mjs'
const witness=users[1]
const opts={waitMs:9500,limit:1}

export async function paperSample(m,t,who=player){
  const pose=await m.call('snapshot',{player:who,include:['pose']})
  assert.equal(pose.source,'paper')
  const [a,b,c]=pose.pose.server
  const samples=[],near=[]
  for(const [k,id]of t.cells){
    const [x,y,z]=xyz(k)
    const candidate={at:[x,y+Y,z],block:state(id).name}
    const corner=Math.hypot(x-a,y+Y-b,z-c)
    const center=Math.hypot(x+.5-a,y+Y+.5-b,z+.5-c)
    if(corner<=8&&samples.length<32)samples.push(candidate)
    if(center<=8&&corner>8&&near.length<32)near.push(candidate)
  }
  if(near.length){
    const edge=await m.call('snapshot',{player:who,include:['blocks'],blocks:near.map(s=>s.at)})
    write(join(m.out,'edge-'+t.name+'.json'),{pose:[a,b,c],observations:edge.blocks})
    assert(edge.blocks.every(b=>b.server===null&&b.matches===null&&b.client))
  }
  if(samples.length){
    const snap=await m.call('snapshot',{player:who,include:['blocks'],blocks:samples.map(s=>s.at)})
    for(const [i,s]of samples.entries()){
      assert.equal(snap.blocks[i].matches,true)
      assert.equal(snap.blocks[i].server,'minecraft:'+s.block)
    }
  }
  return samples.length
}

export function validate(plan,target){
  assert.equal(plan.source,'simulation')
  assert.equal(plan.unknown,0)
  assert.equal(plan.plan.outsideStudioPalette,0)
  assert.equal(plan.plan.targeted,target)
  assert.equal(plan.plan.diff.unknown,0)
  assert.equal(plan.plan.diff.conflicts,0)
  assert.equal(plan.plan.diff.missing,target)
}

export async function place(m,plan,op='apply'){
  const result=await m.call('construct',{player,ref:plan.ref,op})
  assert.equal(result.effect.status,'serverObserved')
  assert.equal(result.verified,plan.plan.targeted)
  assert.equal(result.changed,plan.plan.targeted)
  assert.equal(result.synced,true,'read back before further changes')
  return result
}
export async function compare(m,ref,n,who=player){
  let diff=await m.call('compare',{player:who,ref,limit:4})
  // Studio synchronizes the builder only. Wait on the second connection.
  for(let i=0;who===witness&&i<8&&(diff.unknown||diff.changed<n);i++){
    await m.call('wait',{player:who,expect:{op:'ticks',count:1}})
    diff=await m.call('compare',{player:who,ref,limit:4})
  }
  assert.equal(diff.unknown,0)
  assert.equal(diff.changed,n,JSON.stringify(diff.changes))
  assert.equal(diff.equal,n===0)
  return diff
}

// Paper's player message and the stdout reader reach MCP independently.
// The action has already run. Retry only the bounded read, never the build.
export async function stageLog(call,prefix){
  for(let retry=0;retry<=5;retry++){
    if(retry)await call('wait',{player,expect:{op:'ticks',count:1}})
    const log=await call('logs',{contains:prefix})
    const matched=log.lines.at(-1)?.text.match(/unsupported=(\d+) done/)
    if(matched)return {observed:+matched[1],retry}
  }
  throw Error('Missing Paper corroboration for '+prefix)
}

export async function build({label='build',withGame=false,style='files',compile=true,order}={}){
  const model=compose()
  const file=encodeMap(model.cells)
  assert.equal(sha(file),sha(readFileSync(join(work,'arena.af'))),'regenerate map')
  const base=join(work,label)
  mkdirSync(base,{recursive:true})
  const folder=mkdtempSync(join(base,'stage-'))
  const {read:aliases,tiles}=generate(folder,model.parts)
  const keep=[tiles[2],tiles.find(t=>t.group==='koi0'),tiles.at(-1)]
  const {sorted,stages}=order?sequence(tiles,order):{sorted:tiles}
  const exports=Object.fromEntries(keep.map(t=>['proof_'+t.name,join(folder,'proof-'+t.name+'.schem')]))
  assert(Object.keys(aliases).length+keep.length<=32)
  const options=withGame?{source:'studio'}:{}
  const manifest=prepare({game:withGame,options,schematics:{read:aliases,write:exports},build:compile})
  write(join(base,'run.local.json'),{manifest,folder})
  const m=await begin(label,manifest,[player,witness])
  const {call,phase,out}=m
  const summary={map:sha(file),style,order,stages,groups:[],tiles:[],status:'partial'}
  const save=()=>write(join(out,'audit.json'),summary)
  try{
    assert.equal(m.status.capabilities.studio,true)
    assert(m.status.grants.allow.includes('build'))
    const ready=await call('snapshot',{player,include:['plugins','pose','performance']})
    assert.equal(ready.plugins.TickbridgeStudio.enabled,true)
    assert.equal(ready.plugins.AsterProbe.enabled,true)
    const start=performance.now()
    for(const island of model.parts){
      const team=[player,witness]
      phase('station')
      await call('scenario',{steps:team.map(w=>({...post(island.name,w),together:'arrive'}))})
      const r=await call('snapshot',{player,include:['pose','performance']})
      const [x,y,z]=r.pose.server.map(Math.floor)
      let samples=0
      for(const t of sorted.filter(t=>t.group===island.name)){
        for(const [i,d]of t.absolute.entries())assert.ok(Math.max(Math.abs(d-[x,y,z][i]),Math.abs(d+t.size[i]-1-[x,y,z][i]))<=48)
        const box={origin:t.absolute,size:t.size}
        phase('second-player')
        const before=await call('survey',{player:witness,...box,...opts})
        assert.equal(before.unknown,0)
        assert.deepEqual(before.palette,[['air',volume(t.size)]])
        phase('per-tile')
        const first=m.rows.length,then=performance.now()
        let result,serverUs=0,applied=0
        if(style==='files'){
          const site=await call('survey',{player,...box,...opts})
          assert.equal(site.unknown,0)
          assert.deepEqual(site.palette,[['air',volume(t.size)]])
          const plan=await call('schematic',{op:'load',player,ref:site.ref,name:t.name})
          validate(plan,t.count)
          if(keep.includes(t)){
            phase('review')
            await call('view',{player,ref:plan.ref,mode:'iso',width:512,pick:[.5,.5]},{image:t.name+'-plan'})
            phase('per-tile')
          }
          result=await place(m,plan)
          serverUs=result.serverMicros
          applied=result.changed
          await compare(m,plan.ref,0)
        }else{
          for(const batch of slices(recipe(t,style))){
            const plan=await call('model',{player,live:true,...box,waitMs:9500,pieces:batch})
            validate(plan,plan.plan.targeted)
            result=await place(m,plan)
            serverUs+=result.serverMicros
            applied+=result.changed
            await compare(m,plan.ref,0)
          }
          assert.equal(applied,t.count)
        }
        const wallMs=+(performance.now()-then).toFixed(2)
        const stats=totals(m.rows.slice(first).filter(a=>a.phase==='per-tile'))
        phase('second-player')
        const seen=await compare(m,before.ref,t.count,witness)
        const entry={name:t.name,cells:seen.compared,targets:t.count,serverUs,wallMs,effect:result.effect.status,synced:result.synced,calls:stats.calls}
        if(keep.includes(t)){
          phase('export')
          const name='proof_'+t.name
          await call('view',{player:witness,ref:seen.against,mode:'iso',width:512,pick:[.5,.5]},{image:t.name+'-world'})
          await call('schematic',{player:witness,ref:seen.against,op:'save',name,offset:t.absolute})
          const copy=readSchematic(data,readFileSync(exports[name])),truth=grid(t.cells,t.origin,t.size)
          assert.deepEqual(copy.origin,truth.origin)
          assert.deepEqual(copy.size,truth.size)
          assert.equal(copy.ids.findIndex((v,i)=>v!==truth.ids[i]),-1)
          entry.exportMatch=true
          if(style==='files'){
            entry.identicalPreview=readFileSync(join(out,t.name+'-world.png')).equals(readFileSync(join(out,t.name+'-plan.png')))
            assert.equal(entry.identicalPreview,true)
          }
        }
        summary.tiles.push(entry)
        save()
        if(stages){
          phase('support')
          const s=stages[summary.tiles.length-1]
          assert.equal(t.name,s.name)
          s.count=sum(summary.tiles,'targets')
          const prefix='AF_STAGE placed='+s.count+' unsupported='
          const check=await call('act',{...command('/tbaf stage',prefix),timeoutMs:10000})
          assert.equal(check.effect.status,'observed')
          Object.assign(s,await stageLog(call,prefix))
          save()
          console.log(s.name,s.count,s.observed,'unsupported')
          assert.equal(s.observed,s.missing)
        }
      }
      phase('sample')
      samples+=await paperSample(m,island)
      summary.groups.push({island:island.name,samples,blocks:island.blocks})
      console.log('verified',island.name,island.blocks,'with',samples,'extra nearby materials')
    }
    summary.throughSecondPlayerMs=+(performance.now()-start).toFixed(1)
    summary.total=sum(summary.tiles,'targets')
    assert.equal(summary.total,model.cells.size)
    phase('oracle')
    await verify(m,summary.total)
    summary.serverBeforeRestart=true
    phase('restart')
    await call('lab',{op:'restart'})
    await joinPlayers(m,[player],'AsterProbe')
    await verify(m,summary.total)
    summary.serverAfterRestart=true
    summary.status='pass'
    console.log('PASS',summary.total,summary.tiles.length,'tiles, persisted on Paper')
  }catch(e){
    summary.failure={tool:e.row?.tool,step:e.row?.id,error:e.row?.error??e.code}
    await call('logs',{diagnose:true},{save:'diagnosis',probe:true}).catch(()=>{})
    throw e
  }finally{save();await m.close()}
  return manifest
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [style='files',label='build',...options]=process.argv.slice(2)
  assert(['files','boxes','ribbons'].includes(style)&&/^[a-z0-9_-]+$/i.test(label))
  assert(options.every(o=>['--game','--layers','--supports'].includes(o)))
  const orders=options.filter(o=>o!=='--game')
  assert(orders.length<=1)
  await build({label,style,withGame:options.includes('--game'),order:orders[0]?.slice(2)})
}
