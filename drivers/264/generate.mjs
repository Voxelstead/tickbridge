// Derive a small registry delta from the two pinned Vanilla data reports.
// Run with --reports using net.minecraft.data.Main for both server bundles.
import { readFileSync,writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { root } from '../../src/config.mjs'

const read=(release,key)=>JSON.parse(readFileSync(join(root,'runtime/data'+release+'/generated/reports/'+key+'.json')))
const names=entries=>Object.entries(entries).sort((a,b)=>a[1].protocol_id-b[1].protocol_id).map(([k])=>k.slice(10))
const report={}
const [a,b]=[263,264].map(v=>read(v,'registries'))
for(const key of ['block','item','entity_type','data_component_type','particle_type','menu','mob_effect']){
  const [before,after]=[a,b].map(r=>names(r['minecraft:'+key].entries))
  assert.deepEqual(before.filter(k=>after.includes(k)),after.filter(k=>before.includes(k)))
  report[key]={remove:before.filter(k=>!after.includes(k)),
    insert:after.flatMap((name,id)=>before.includes(name)?[]:[{name,id}])}
}
const blocks=read(264,'blocks')
for(const block of [...report.block.insert,{name:'jukebox'}]){
  const data=blocks['minecraft:'+block.name]
  const states=Object.entries(data.properties??{}).map(([name,values])=>{
    const bool=values.join()==='true,false'
    return {name,type:bool?'bool':values.every(x=>/^\d+$/.test(x))?'int':'enum',num_values:values.length,...(bool?{}:{values})}
  })
  report[block.name]={states,count:data.states.length,offset:data.states.findIndex(s=>s.default)}
}
const [pa,pb]=[263,264].map(v=>read(v,'packets'))
for(const [state,directions] of Object.entries(pb))for(const [dir,packets] of Object.entries(directions)){
  const [old,next]=[names(pa[state][dir]),names(packets)]
  const normalized=old.map(n=>state==='login'&&dir==='clientbound'?({hello:'key',login_compression:'setup_compression'}[n]??n):n)
  assert.deepEqual(normalized,next.filter(n=>normalized.includes(n)))
  for(const [id,n] of next.entries())if(!normalized.includes(n))
    (report.packets??=[]).push({state,side:dir==='clientbound'?'toClient':'toServer',id,name:n})
}
writeFileSync(new URL('./delta.json',import.meta.url),JSON.stringify(report,null,2)+'\n')
