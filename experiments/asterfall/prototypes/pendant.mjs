// A controlled art-direction decision in the world built by layers.mjs.
// Use only the marked disposable rehearsal world. Both variations are
// returned to air via Studio's own per-player undo before the next test.
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {player,work,read,sha,write} from '../mcp.mjs'
import {post,verify,begin} from '../lab.mjs'
import {place,compare,validate} from '../build.mjs'
import {pixels} from '../visual/rgb.mjs'
const [name='pendant',from='layers']=process.argv.slice(2)
for(const v of [name,from])assert(/^[a-z0-9_-]+$/i.test(v))
const root=join(work,from)
assert(read(join(root,'audit.json')).ok)
const {manifest}=read(join(root,'run.local.json'))
const m=await begin(name,manifest)
const {call,out,phase}=m
const origin=[30,78,-55],size=[26,43,26]
const views=[
  ['north',[18.5,97.62,-62.5],[42.5,103,-41.5],82],
  ['east',[63.5,97.62,-17.5],[42.5,103,-41.5],82],
  ['middle',[14.5,97.62,-13.5],[42.5,103,-41.5],82],
  ['near',[33.5,97.62,-45.5],[42.5,99,-41.5],82],
  ['profile',[12,115,-10],[42,100,-42],52]
]
const coverage=[
  [[42,95,-42],[42,95,-42]], // existing generator
  [[40,100,-44],[44,104,-40]], // tests are the only content of this empty box
  [[30,109,-55],[55,120,-30]] // upper silhouette including ring
]
const visible=({render})=>render.coverage.areas.map(a=>a.pixels)
const report={executable:m.meta.executable,variants:[],ok:false}
const offset=([x,y,z])=>[x+42-origin[0],y+96-origin[1],z-42-origin[2]]
const part=(block,from,to=from)=>({block,from:offset(from),to:offset(to)})
const chain=part('iron_chain',[0,9,0],[0,12,0])
const jewel=[
  part('sea_lantern',[0,5,0],[0,7,0]),
  part('light_blue_stained_glass',[0,4,0]),part('gold_block',[0,8,0]),
  ...[[1,0],[-1,0],[0,1],[0,-1]].flatMap(([x,z])=>[
    part('cyan_stained_glass',[x,5,z]),part('diamond_block',[x,6,z]),part('light_blue_stained_glass',[x,7,z])
  ])
]
const variants=[['base',[]],['single',[chain,part('iron_chain',[0,7,0],[0,8,0]),part('diamond_block',[0,6,0])]],['jewel',[chain,...jewel]]]
try{
  assert(m.status.capabilities.studio)
  await call('act',post('koi0'))
  await verify(m,82088)
  const site=await call('survey',{player,origin,size,waitMs:9500,limit:1})
  assert.equal(site.unknown,0)
  const near=await call('survey',{player,origin:coverage[1][0],size:[5,5,5],limit:1})
  assert.deepEqual(near.palette,[['air',125]])
  for(const [style,pieces] of variants){
    phase(style+'-design')
    const row={style,frames:[]}
    report.variants.push(row)
    const draft=pieces.length?await call('model',{player,ref:site.ref,pieces}):site
    const ref=draft.ref
    if(pieces.length){
      validate(draft,style==='single'?7:21)
      row.targets=draft.plan.targeted
    }
    const planned=[]
    for(const [id,eye,focus,fov] of views){
      const params={player,ref,eye,focus,fov,width:512,mode:'camera'}
      const stats=await call('view',{...params,coverage})
      assert.equal(stats.render.coverage.unknown,0)
      const name=style+'-'+id
      await call('view',params,{image:name})
      const [well,gem,upper]=visible(stats)
      assert.equal(gem>0,style!=='base')
      const digest=sha(pixels(join(out,name+'.png')))
      row.frames.push({id,well,gem,upper,digest})
      planned.push({...params,coverage})
    }
    if(!pieces.length)continue
    phase(style+'-live')
    const done=await place(m,draft)
    assert(done.undoable)
    try{
      const seen=await compare(m,ref,0)
      for(const [j,param] of planned.entries()){
        const {id,well,gem,upper,digest}=row.frames[j]
        const live=await call('view',{...param,ref:seen.against})
        assert.equal(live.source,'client')
        assert.deepEqual(visible(live),[well,gem,upper])
        const {coverage:omit,...photo}=param
        const v=await call('view',{...photo,ref:seen.against},{image:style+'-set-'+id})
        assert.equal(v.source,'client')
        assert.equal(sha(pixels(join(out,style+'-set-'+id+'.png'))),digest)
      }
      row.geometry=done.effect.status
    }finally{
      phase(style+'-restore')
      const undone=await place(m,draft,'undo')
      await compare(m,site.ref,0)
      row.undo=undone.effect.status
    }
    console.log(style,row.frames.map(v=>[v.well,v.gem,v.upper]))
  }
  await verify(m,82088)
  report.ok=true
  console.log('PASS geometry, controlled pair and undo')
}finally{
  write(join(out,'audit.json'),report)
  await m.close()
}
