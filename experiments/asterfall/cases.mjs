// Isolate differences observed on the map in an empty test world.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {player,users,write} from './mcp.mjs'
import {begin,post,prepare} from './lab.mjs'
import {place,compare} from './build.mjs'
const [label='cases']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(label))
const witness=users[1]
const m=await begin(label,prepare({players:[player,witness]}),[player,witness])
const {call,out,phase}=m
const report={routes:[],bounds:[],revision:[]}
const site={origin:[-1,95,30],size:[3,5,11]}
const live=(pieces,box=site)=>call('model',{player,live:true,...box,waitMs:9500,pieces})
const box=(block,from,to=from)=>({block,from,to})
const f='smooth_sandstone'
const single=block=>box(block,[1,1,7])
const edit=(op,p,args={})=>call('construct',{player,op,ref:p.ref,...args},{probe:true})
const observe=async(p)=>call('snapshot',{player:p,include:['blocks'],blocks:[[0,96,37]]})
try{
  await call('scenario',{steps:[player,witness].map(w=>({...post('plot',w),together:'arrive'}))})
  for(const kind of ['stairs','slabs','full']){
    phase('rise-'+kind)
    const pieces=[box(f,[0,0,8],[2,0,10]),box(f,[0,0,0],[2,3,1])]
    for(let i=0;i<6;i++){
      const n=Math.floor(i/2),z=7-i
      const surface=i%2===0&&kind!=='full'
      pieces.push(box(f,[0,0,z],[2,n+(surface?0:1),z]))
      if(surface)pieces.push(box(kind==='stairs'?f+'_stairs[facing=north]':f+'_slab',[0,n+1,z],[2,n+1,z]))
    }
    const p=await live(pieces)
    assert.equal(p.plan.diff.missing,p.plan.targeted)
    await call('view',{player,ref:p.ref,mode:'slice',x:0,width:440},{image:kind})
    await place(m,p)
    await call('act',post('feet',witness))
    await call('wait',{player:witness,expect:{op:'ticks',count:3,source:'paper'}})
    const at=[0,99,31]
    const path=await call('path',{player:witness,at,radius:0},{probe:true})
    const row={kind,plan:p.plan,route:path.error??'path',waypoints:path.waypoints,expanded:path.expanded}
    if(path.ok){
      const step=await call('act',{player:witness,action:{op:'goto',at,radius:0},expect:{op:'paper_position',at:[.5,99,31.5],radius:.26},timeoutMs:10000},{probe:true})
      row.result=step.error??step.effect.status
      row.feet=(await call('snapshot',{player:witness,include:['pose']})).pose
    }
    report.routes.push(row);console.log(JSON.stringify(row))
    await call('act',post('plot',witness))
    await place(m,p,'undo')
  }
  phase('orientation')
  for(const face of ['north','south']){
    const p=await live([single(f+'_stairs[facing='+face+']')])
    await place(m,p)
    const evidence=(await observe(player)).blocks[0]
    const states=(await call('survey',{player,points:[[0,96,37]]})).states
    const row={face,evidence,states}
    console.log(JSON.stringify(row));report.revision.push(row)
    await place(m,p,'undo')
  }
  phase('bounds')
  const tests=[
    ['count',[17,16,16],[box('stone',[0,0,0],[16,15,15])]],
    ['axis',[65,1,1],[box('stone',[0,0,0],[1,0,0])]],
    ['palette',[10,1,10],Array.from({length:97},(_,i)=>
      box('oak_stairs[facing='+['north','south','east','west'][i%4]+',half='+(i%8<4?'top':'bottom')+
        ',shape='+['inner_left','inner_right','outer_left','outer_right','straight'][i%5]+']',[i%10,0,Math.floor(i/10)]))]
  ]
  // 97 distinct, valid full states with one cell each.
  const woods=['oak','spruce','dark_oak']
  tests[2][2].forEach((p,i)=>{p.block=p.block.replace('oak_stairs',woods[Math.floor(i/40)]+'_stairs')})
  assert.equal(new Set(tests[2][2].map(p=>p.block)).size,97)
  for(const [cause,size,pieces] of tests){
    const p=await live(pieces,{origin:[-30,102,24],size})
    assert.equal(p.plan.outsideStudioPalette,0)
    assert.equal(p.plan.diff.unknown,0)
    const r=await edit('apply',p)
    assert.equal(r.error,'STUDIO_LIMIT')
    const row={cause,size,plan:p.plan,result:r.error}
    console.log(JSON.stringify(row));report.bounds.push(row)
  }
  phase('undo')
  const a=await live([single('gold_block')])
  const requestId='precise-edit'
  const first=await edit('apply',a,{requestId})
  const replay=await edit('apply',a,{requestId})
  assert.equal(replay.replayed,true)
  const replacement=await live([single('copper_block')])
  assert.equal(replacement.plan.diff.conflicts,1)
  const conflict=await edit('apply',replacement)
  assert.equal(conflict.error,'STALE_EDIT')
  const cut=await live([single('air')])
  const refusal=await edit('apply',cut)
  const b=await live([box('stone',[1,0,3])])
  const second=await place(m,b)
  const undoFirst=await edit('undo',a)
  assert.equal(undoFirst.error,'NO_UNDO')
  await place(m,b,'undo')
  const after=await edit('undo',a)
  const sample=(await observe(player)).blocks[0]
  assert.equal(sample.server,'minecraft:gold_block')
  report.undo={first:first.undoable,replay:replay.replayed,conflict:conflict.error,cut:cut.plan,refusal:refusal.error,
    second:second.undoable,undoFirst:undoFirst.error,afterUndoSecond:after.error,sample}
  console.log(report.undo)
  phase('ambiguous')
  const at=[-3,95,39]
  const readOnly=await call('survey',{player,points:[at]})
  report.noOp={request:'Can I safely place the first bridge block here?',state:readOnly.states[0],writes:0}
}finally{write(join(out,'audit.json'),report);await m.close()}
