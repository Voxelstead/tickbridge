// Read-only reconciliation after a partial run. Compare two clients to
// each immutable tile, not just to the number of blocks reported at apply.
import {join} from 'node:path'
import {read,work,users,write,player} from './mcp.mjs'
import {post,begin} from './lab.mjs'
import {Y} from './canvas.mjs'
import assert from 'node:assert/strict'
const [name,only]=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(name))
const {manifest,folder}=read(join(work,name,'run.local.json'))
const tiles=read(join(folder,'tiles.json'))
const report=[]
const m=await begin(name+'-readback',manifest,users.slice(0,2))
try{
  let group
  for(const t of tiles.filter(t=>!only||t.group===only)){
    if(t.group!==group){
      group=t.group
      await m.call('scenario',{steps:users.slice(0,2).map(p=>({...post(group,p),together:'arrive'}))})
    }
    m.phase('reconcile')
    for(const who of users.slice(0,2)){
      const origin=t.origin.map((x,i)=>i===1?x+Y:x)
      const live=await m.call('survey',{player:who,origin,size:t.size,waitMs:9500,limit:1})
      const plan=await m.call('schematic',{player:who,op:'load',name:t.name})
      const diff=await m.call('compare',{player:who,ref:plan.ref,against:live.ref,limit:3})
      const row={tile:t.name,who,compared:diff.compared,changed:diff.changed,unknown:diff.unknown,examples:diff.changes}
      report.push(row)
      console.log(JSON.stringify(row))
    }
  }
}finally{write(join(m.out,'readback.json'),report);await m.close()}
