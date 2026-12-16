import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from './client.mjs'
import { root } from '../src/config.mjs'

const id=process.argv[2]??'263'
const {client,call}=await connect('--compact','--studio','--static-plot','--profile',id)
const player='LabAlice'
const passed=[]
let blocks=0,batches=0
async function probe(group){
  const steps=group.map(({name},i)=>({op:'point',at:[(i%12)*2,0,Math.floor(i/12)*3],paint:name}))
  let m
  try{
    m=await call('model',{player,at:[3,-60,-5],spec:{steps}})
    assert.ok(m.diff.ready&&m.diff.totals.match===0,JSON.stringify(m.diff.items))
    const result=await call('construct',{player,op:'apply',ref:m.ref})
    assert.equal(result.verified,m.blocks)
    assert.equal(result.changed,m.blocks)
    assert.ok(result.synced,'Mineflayer desynchronized')
    const compare=await call('compare',{player,ref:m.ref})
    assert.equal(compare.differences,0,JSON.stringify(compare.items))
    const restored=await call('construct',{player,op:'undo',ref:m.ref})
    assert.equal(restored.changed,m.blocks)
    assert.ok(restored.synced,'Undo desynchronized')
    passed.push(...group.map(c=>c.name))
    blocks+=m.blocks;batches++
  }catch(e){
    const msg=e.message.slice(0,240)
    console.error('Probe failed',group.length,group[0].name,msg)
    throw e
  }
}

try{
  const catalog=[]
  let next=0
  do{
    const page=await call('palette',{studioOnly:true,limit:64,offset:next})
    catalog.push(...page.results)
    next=page.next
  }while(next!==undefined)
  assert.ok(catalog.length>1000&&new Set(catalog.map(c=>c.name)).size===catalog.length)
  await call('lab',{op:'start'})
  await call('session',{op:'join',player})
  await call('act',{player,action:{op:'home'}})
  const q=await call('survey',{player,origin:[3,-61,-6],size:[23,4,18],waitMs:6000})
  assert.equal(q.unknown,0)
  for(let i=0;i<catalog.length;i+=48)await probe(catalog.slice(i,i+48))
  assert.equal(passed.length,catalog.length)
  console.log('PASS',id,passed.length,'materials,',blocks,'verified cells,',batches,'reversible batches')
} catch(error){
  console.error(error)
  console.error((await call('logs',{limit:5})).lines.map(l=>l.text))
  process.exitCode=1
} finally{
  try{await call('lab',{op:'stop'})}finally{await client.close()}
}
if(!process.exitCode)writeFileSync(join(root,'runtime','palette-'+id+'.json'),
  JSON.stringify({profile:id,materials:passed.length,blocks,batches,passed,finished:new Date().toISOString()},null,2)+'\n')
