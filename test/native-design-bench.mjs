// End-to-end paired measurements via real MCP stdio. No game or network.
// Optional TICKBRIDGE_RENDER_CONTROL may point to a 69c7244 release.
// Optional TICKBRIDGE_TOKENIZER is a directory with gpt-tokenizer installed.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {writeFileSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {silkport} from '../examples/silkport.mjs'
import {rgb as decode} from './rgb.mjs'
import {connectCommand,executable} from './client.mjs'
import {digest,scratch} from '../src/fixtures.mjs'
import {root} from '../src/config.mjs'

const folder=scratch('design'),config=join(folder,'attach.json'),report=join(folder,'report.json')
const player='Inspector',version='26.3',width=256,height=width*9/16
const control=process.env.TICKBRIDGE_RENDER_CONTROL??executable
const location=process.env.TICKBRIDGE_TOKENIZER
const tokenizer=location&&createRequire(join(resolve(location),'package.json'))('gpt-tokenizer/encoding/o200k_base')
const sha=value=>createHash('sha256').update(value).digest('hex')
const rounds=process.argv.includes('--quick')?1:10
writeFileSync(config,JSON.stringify({version,host:'127.0.0.1',players:[player],auth:'offline'}))
console.log(relative(root,report))

function rgb(reply,w,h){
  return decode(Buffer.from(reply.content.find(v=>v.type==='image').data,'base64'),w,h)
}

const box=(block,from,to=from)=>({block,from,to})
// Isotropic swatches only. The control applies top colors on side faces.
const piece=[
  box('polished_tuff',[0,0,1],[14,1,7]),
  box('chiseled_sandstone',[0,2,2],[14,2,6]),
  box('dark_oak_planks',[5,2,0],[9,2,8]),
  ...[1,11].flatMap(x=>[
    box('smooth_sandstone',[x,3,2],[x+2,4,6]),
    box('chiseled_sandstone',[x,5,3],[x+2,5,5]),
    box('dark_oak_planks',[x+1,6,4],[x+1,12,4]),
    box('smooth_sandstone',[x,9,3],[x+2,10,5]),
    box('gold_block',[x+1,9,3]),
    box('ochre_froglight',[x+1,11,3],[x+1,11,5]),
    box('smooth_sandstone',[x,12,3],[x+2,15,5]),
    box('waxed_oxidized_copper',[x-1,15,2],[x+3,15,6]),
    box('waxed_weathered_copper',[x,16,3],[x+2,16,5])
  ]),
  ...[0,1,2].map(n=>box('smooth_sandstone',[3+n,10+n,4],[11-n,12+n,4])),
  box('air',[5,10,4],[9,11,4]),
  box('waxed_oxidized_copper',[3,14,3],[11,14,5]),
  box('gold_block',[7,12,3],[7,14,5]),
  box('ochre_froglight',[7,11,4])
]
const offsets=[0,15,30,45],size=[60,19,9]
const pieces=offsets.flatMap(dx=>piece.map(({block,from:[x,y,z],to:[u,v,w]})=>box(block,[x+dx,y,z],[u+dx,v,w])))
const views=[
  {eye:[14.38,8.26,-14.89],focus:[29,8,4]},
  {eye:[50.5,3.8,24.5],focus:[29,6,4]},
  {eye:[29.3,36.5,-11.2],focus:[30,5,5]},
  {eye:[21.5,6.12,-4.5],focus:[22,11,4]}
]
const picks=Array.from({length:16},(_,i)=>[(i+.5)/16,.4+(i%3)*.125])
const metrics=[],results={}
const stats=rows=>Object.fromEntries(Object.keys(rows[0]).map(k=>{
  const values=rows.map(o=>o[k]).sort((a,b)=>a-b)
  return [k,[.5,.95].map(q=>values[Math.ceil(q*values.length)-1])]
}))
const request=(method,args)=>({name:"mc_"+method,arguments:{player,...args}})

async function start(command,...flags){
  const {client,call}=await connectCommand(command,['--attach',config,...flags])
  const list=JSON.stringify(await client.listTools())
  const info={binary:digest(command),catalogBytes:Buffer.byteLength(list),catalogTokens:tokenizer?.countTokens(list)}
  return {client,call,info}
}
async function query(client,requests){
  const replies=[]
  const start=performance.now()
  for(const request of requests)replies.push(await client.callTool(request))
  const us=Math.round(1000*(performance.now()-start))
  const data=replies.map(reply=>{
    assert.equal(reply.structuredContent.ok,true,JSON.stringify(reply.structuredContent))
    return reply.structuredContent
  })
  const cost={us,calls:requests.length,inputB:0,sdkB:0,pngB:0}
  const text=[]
  for(const [i,item]of data.entries()){
    const args=JSON.stringify(requests[i].arguments)
    cost.inputB+=Buffer.byteLength(args)
    cost.sdkB+=Buffer.byteLength(JSON.stringify(replies[i]))
    for(const v of replies[i].content)if(v.type==='image')cost.pngB+=Buffer.byteLength(v.data,'base64')
    text.push([args,JSON.stringify(item)])
  }
  return {replies,data,cost,text}
}

// Both runs use the product binary. Compare identical results without
// transient IDs. This measures SDK JSON, not a model's actual context bill.
async function delivery(full){
  const requests=[
    request('registry',{kind:'block',query:'copper',limit:32}),
    request('registry',{kind:'item',query:'oak',limit:32}),
    request('registry',{kind:'palette',color:[118,78,92],expanded:true,details:true,limit:12})
  ]
  const compact=await start(executable,'--structured-only')
  try{
    const a=await query(full,requests),b=await query(compact.client,requests)
    assert.deepEqual(b.data,a.data)
    for(const [i,r] of a.replies.entries()){
      assert.deepEqual(JSON.parse(r.content[0].text),a.data[i])
      assert.deepEqual(b.replies[i].content,[])
    }
    function sizes({replies,data,cost:{sdkB}}){
      const tokens=xs=>tokenizer&&xs.reduce((sum,o)=>sum+tokenizer.countTokens(JSON.stringify(o)),0)
      return {sdkB,sdkT:tokens(replies),bodyT:tokens(data)}
    }
    assert(b.cost.sdkB<a.cost.sdkB)
    return {calls:requests.length,standard:sizes(a),structuredOnly:sizes(b)}
  }finally{await compact.client.close()}
}

async function signature(session,ref){
  const hash=createHash('sha256')
  let offset=0,cells=0
  do{
    const page=await session.call('survey',{player,format:'runs',ref,offset,limit:128})
    for(const [i,n,id]of page.runs){
      assert.equal(i,cells)
      assert(id&&n)
      hash.update(JSON.stringify([i,n,id]))
      cells+=n
    }
    offset=page.next
  }while(offset)
  assert.equal(cells,size.reduce((n,k)=>n*k))
  return hash.digest('hex')
}
async function compare(task,pair,proof){
  let expected
  for(const [i,v]of [...'ABBA'.repeat(rounds+1)].entries()){
    const row=await pair[v]()
    const key=await proof(row,v)
    assert.equal(expected??=key,key,task)
    if(i>=4)metrics.push({task,v,cost:row.cost,text:row.text})
  }
  results[task]={proof:expected}
}
// Both arms run on B. Baseline A uses the same path planner followed by
// the most compact full-frame option, eight cameras per query. Share
// setup, including knowledge of the lamp's location, outside both timers.
async function approach(session){
  const {client,call}=session
  const {result:{ref}}=await silkport(call,player)
  const {marks}=await call('survey',{player,format:'marks',ref,limit:64})
  const walk={from:'hall.dial',to:'south.berth',lookAt:'south.light'}
  const path=request('path',{ref,from:walk.from,at:walk.to})
  const route=await call('path',path.arguments)
  const focus=marks[walk.lookAt].map(v=>v+.5)
  const shots=[route.from,...route.path].map(([x,y,z])=>({eye:[x+.5,y+Math.fround(1.62),z+.5],focus}))
  assert.equal(shots.length,59)
  const lens={ref,mode:'camera',width:128,coverage:[walk.lookAt]}
  const visits=[path]
  for(let i=0;i<shots.length;i+=8){
    visits.push(request('view',{...lens,shots:shots.slice(i,i+8),occlusion:true}))
  }
  const instant=[request('view',{...lens,walk})]
  const fingerprint=({ticks,frames,pixels,blockedPixels,unknownPixels,spans,peak})=>
    sha(JSON.stringify([ticks,frames,pixels,blockedPixels,unknownPixels,spans,peak]))
  await compare('approach',{A:()=>query(client,visits),B:()=>query(client,instant)},({data},v)=>{
    if(v==='B')return fingerprint(data[0].render.walk)
    assert.deepEqual(data[0].path,route.path)
    const rows=data.slice(1).flatMap(r=>r.render.shots.map(s=>s.areas[0]))
    const sum=k=>rows.reduce((n,r)=>n+r[k],0)
    const spans=[],peak=[0,0]
    for(const [i,{pixels}] of rows.entries()){
      if(!pixels)continue
      if(spans.at(-1)?.[1]===i-1)spans.at(-1)[1]=i
      else spans.push([i,i])
      if(pixels>peak[1]){peak[0]=i;peak[1]=pixels}
    }
    assert(sum('blocked')>0&&peak[1]>0)
    return fingerprint({ticks:data[0].ticks,frames:rows.length,pixels:sum('pixels'),blockedPixels:sum('blocked'),
      unknownPixels:sum('isolatedUnknown')+sum('blockedByUnknown'),spans,peak})
  })
  results.approach.bothOnCandidate=true
  results.approach.width=128
}
// No such offline request on the original release. Check every waypoint
// once, then time the normal summary queries. The digest also lets runs
// from two revisions be compared independently of ref allocation.
async function destinations({client,call}){
  const origin=[-128,-10,-128],size=[256,64,256],from=[0,0,0]
  const empty=await call('survey',{player,format:'brief',origin,size,scene:{fill:'air'}})
  const {ref}=await call('model',{player,ref:empty.ref,summary:true,pieces:[
    box('stone',[0,9,0],[255,9,255]),box('stone',[132,10,116],[132,12,140])
  ]})
  const goals=Array.from({length:16},(_,i)=>[-15+i*2,0,-8])
  const routes=(targets,summary)=>query(client,targets.map(at=>request('path',{ref,from,at,summary})))
  function key({data}){
    const paths=data[0].paths??data
    assert.deepEqual(paths.map(p=>p.end),goals)
    return sha(JSON.stringify(paths.map(p=>[p.at,p.path,p.ticks,p.steps])))
  }
  const full=key(await routes(goals,false))
  assert.equal(key(await routes([goals],false)),full)
  await compare('destinations',{A:()=>routes(goals,true),B:()=>routes([goals],true)},key)
  Object.assign(results.destinations,{bothOnCandidate:true,full,size})
}
const a=await start(control)
let b
try{
  b=await start(executable)
  const template=await query(b.client,[request('model',{size:[15,19,9],pieces:piece,summary:true,keep:true})])
  const stamps=offsets.map(x=>({ref:template.data[0].ref,at:[x,0,0]}))
  const buildA=[request('model',{size,pieces})]
  const buildB=[request('model',{size,stamps,summary:true})]
  await compare('fourGates',{A:()=>query(a.client,buildA),B:()=>query(b.client,buildB)},
    (row,v)=>signature(v==='A'?a:b,row.data[0].ref))
  const left=(await query(a.client,buildA)).data[0].ref
  const right=(await query(b.client,buildB)).data[0].ref
  const view=(ref,args)=>request('view',{ref,mode:'camera',width,fov:78,...args})
  const gallery=views.map(shot=>view(left,shot))
  const panel=[view(right,{shots:views,image:true})]
  await compare('fourViews',{A:()=>query(a.client,gallery),B:()=>query(b.client,panel)},row=>{
    if(row.replies.length===1)return sha(rgb(row.replies[0],width*2,height*2))
    const sheet=Buffer.alloc(width*height*12)
    for(const [k,r] of row.replies.entries()){
      const tile=rgb(r,width,height)
      for(let y=0;y<height;y++)tile.copy(sheet,((y+(k>>1)*height)*width*2+(k%2)*width)*3,y*width*3,(y+1)*width*3)
    }
    return sha(sheet)
  })
  const single=picks.map(pick=>view(left,{...views[0],pick}))
  const many=[view(right,{...views[0],picks})]
  await compare('sixteenHits',{A:()=>query(a.client,single),B:()=>query(b.client,many)},row=>{
    const values=row.data.length===1?row.data[0].render.picks:row.data.map(v=>v.render.probe)
    assert(values.some(v=>v.hit)&&values.some(v=>!v.hit))
    return sha(JSON.stringify(values.map(v=>[v.pixel,v.hit?.at,v.hit?.state])))
  })
  await approach(b)
  await destinations(b)
  // Tokenization is outside both timing and the entire paired run.
  function tally({cost,text}){
    if(tokenizer){
      cost.inputT=0
      cost.resultT=0
      for(const [args,data]of text){
        cost.inputT+=tokenizer.countTokens(args)
        cost.resultT+=tokenizer.countTokens(data)
      }
      cost.totalT=cost.inputT+cost.resultT
    }
    return cost
  }
  for(const task of Object.keys(results))for(const v of ['A','B']){
    const rows=metrics.filter(m=>m.task===task&&m.v===v).map(tally)
    assert.equal(rows.length,rounds*2)
    results[task][v]=stats(rows)
  }
  const transport=await delivery(b.client)
  console.log('PASS equal SDK bodies',JSON.stringify(transport))
  const scopes={}
  for(const name of ['design','play']){
    const s=await start(executable,'--focus',name)
    scopes[name]=s.info
    await s.client.close()
  }
  const output={version,width,scopes,transport,order:'ABBA',rounds,warmups:4,A:a.info,B:b.info,setupB:tally(template),results,
    samples:metrics.map(({task,v,cost})=>({task,v,...cost})),status:'pass'}
  writeFileSync(report,JSON.stringify(output,null,2))
  for(const [task,value] of Object.entries(results))console.log('PASS',task,JSON.stringify(value))
}finally{
  await b?.client.close()
  await a.client.close()
}
