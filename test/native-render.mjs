// Compare projection cost on identical, deterministic grids without a JVM.
// Optional TICKBRIDGE_RENDER_CONTROL points to the earlier native executable.
import assert from 'node:assert/strict'
import { statSync,writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join,relative,resolve } from 'node:path'
import { digest,scratch } from '../src/fixtures.mjs'
import { root } from '../src/config.mjs'
import { connectCommand,executable } from './client.mjs'
import { fingerprint } from '../src/verification.mjs'

const folder=scratch('render'),config=join(folder,'attach.json'),player='LabAlice'
const file=join(folder,'report.json')
console.log(relative(root,file))
writeFileSync(config,JSON.stringify({players:[player],version:'26.4.1',auth:'offline',host:'127.0.0.1'}))
const control=process.env.TICKBRIDGE_RENDER_CONTROL
const profiles=process.argv[2]==='--profiles'
const source=fingerprint()
const size=[40,32,40],floor={block:'stone',from:[0,0,0],to:[39,0,39]}
const models={
  flat:[floor],
  tower:[floor,{block:'bricks',shape:'shell',from:[10,1,16],to:[22,29,25]},
    {block:'glass',from:[10,5,21],to:[22,23,21]},{block:'gold_block',shape:'ellipsoid',from:[2,1,2],to:[11,12,10]}],
  solid:[{...floor,to:[39,31,39]}],
  empty:[{...floor,block:'air'}]
}
if(profiles){
  models.architecture=[floor,
    {block:'quartz_pillar',from:[8,1,6],to:[8,15,32]},
    {block:'red_sandstone_slab',from:[6,16,6],to:[12,16,32]},
    ...Array.from({length:16},(_,i)=>({block:'oak_stairs[facing=west]',from:[24-i,i+1,7],to:[24-i,i+1,28]})),
    {block:'spruce_fence[east=true,west=true]',from:[8,1,4],to:[34,1,4]}]
}
const shots={
  iso:{mode:'iso'},
  side:{mode:'camera',eye:[-2,11,18],focus:[18,5,19]},
  inside:{mode:'camera',eye:[12,3,18],focus:[14,8,21]}
}
const expected=new Map(),outputs=[]
async function run(command,variant){
  const started=performance.now()
  const {client,call}=await connectCommand(command,['--attach',config])
  const row={variant,images:{}}
  try{
    await client.listTools()
    await call('status')
    row.readyMs=+(performance.now()-started).toFixed(4)
    row.binary=digest(command)
    row.bytes=statSync(command).size
    if(profiles)for(let i=0;i<32;i++)await call('model',{player,size,pieces:models.architecture})
    for(const [name,pieces] of Object.entries(models)){
      const {ref}=await call('model',{player,size,pieces})
      for(const [label,shot] of Object.entries(shots)){
        const key=name+'.'+label,times=[]
        for(let i=0;i<11;i++){
          const start=performance.now()
          const result=await client.callTool({name:'mc_view',arguments:{player,ref,...shot,width:320,pick:[.5,.5]}})
          const elapsed=performance.now()-start
          assert(!result.isError)
          const {probe}=result.structuredContent.render
          const data=result.content.find(c=>c.type==='image').data
          const checksum=createHash('sha256').update(data,'base64').update(JSON.stringify(probe)).digest('hex')
          if(!expected.has(key))expected.set(key,checksum)
          assert.equal(checksum,expected.get(key),key+' pixels or probe changed')
          if(i)times.push(+elapsed.toFixed(4))
        }
        row.images[key]={sha256:expected.get(key),samplesMs:times}
      }
    }
    const {metrics}=await call('status',{metrics:true})
    row.cost=metrics.tools.mc_view
    row.model=metrics.tools.mc_model
    outputs.push(row)
    console.log(row.binary.slice(0,12),row.cost.calls,'views',Math.round(row.cost.totalUs/1000),'ms server')
  }finally{await client.close()}
}
if(profiles){
  const binaries=process.argv.slice(3).map(p=>resolve(p))
  assert.equal(binaries.length,3,'--profiles needs three release executable paths')
  for(const order of ['012','120','201','210','102','021']){
    for(const i of order)await run(binaries[i],+i)
  }
}else{
  for(const command of control?[control,executable,executable,control]:[executable])await run(command)
}
writeFileSync(file,JSON.stringify({source,binary:profiles?undefined:digest(executable),outputs,status:'pass',
  finished:new Date().toISOString()},null,2))
