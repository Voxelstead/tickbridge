// Real stdio calls to the pinned Rust executable. The recorder keeps lengths,
// timing and outcomes, never raw packets, logs, credentials or player data.
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {performance} from 'node:perf_hooks'
import assert from 'node:assert/strict'
import {connectNative,executable} from '../../test/client.mjs'
import {root} from '../../src/config.mjs'

export const dir=dirname(fileURLToPath(import.meta.url))
export const work=join(root,'runtime','asterfall')
export const sha=data=>createHash('sha256').update(data).digest('hex')
export const read=file=>JSON.parse(readFileSync(file,'utf8'))
export const write=(file,obj)=>writeFileSync(file,JSON.stringify(obj,null,2)+'\n')
export const users=['LabAlice','LabBob','LabCara','LabDino','LabEmber','LabFinn','LabGrace','LabHugo']
export const player=users[0]
export const home=join(root,'runtime','paper263')
export const sizes=str=>Buffer.byteLength(str)
export const compact=obj=>sizes(JSON.stringify(obj))
export const sum=(rows,k)=>rows.reduce((v,r)=>v+(r[k]??0),0)
export const quant=(xs,p)=>[...xs].sort((a,b)=>a-b)[Math.max(0,Math.ceil(xs.length*p)-1)]
export const totals=rows=>({
  calls:rows.length,errors:rows.filter(r=>r.error).length,
  ...Object.fromEntries(['inB','outB','bodyB','textB','mediaB','argT','bodyT','us'].map(k=>[k,sum(rows,k)])),
  p50us:quant(rows.map(r=>r.us),.5),p95us:quant(rows.map(r=>r.us),.95)
})
const writes=new Set(['session','lab','act','scenario','cancel','case','construct','purchase','schematic'])
const tokenizer=process.env.TICKBRIDGE_TOKENIZER
const counter=tokenizer&&createRequire(join(resolve(tokenizer),'package.json'))('gpt-tokenizer/encoding/o200k_base')
export const tokens=str=>counter?.countTokens(str)

export async function connect(label,mode,file){
  const out=join(work,label)
  mkdirSync(out,{recursive:true})
  const t0=performance.now()
  const {client,transport}=await connectNative(mode,file)
  const initUs=Math.round((performance.now()-t0)*1000)
  const clock=performance.now()
  const catalog=await client.listTools()
  const listUs=Math.round((performance.now()-clock)*1000)
  const config=read(file)
  const meta={
    executable:sha(readFileSync(executable)),mode,version:config.version,profile:config.lab?.profile,
    lock:sha(readFileSync(join(root,'package-lock.json'))),node:process.version,platform:process.platform,
    initUs,listUs,tokenizer:counter?'gpt-tokenizer/o200k_base':null,
    catalog:{bytes:compact(catalog),tokens:tokens(JSON.stringify(catalog)),tools:catalog.tools.map(t=>[t.name,compact(t),tokens(JSON.stringify(t))])}
  }
  write(join(out,'session.json'),meta)
  const rows=[],pending=[]
  let seq=0,phase='setup',stopped=true
  // Sizes refer to compact SDK results (not JSON-RPC envelopes). Defer
  // tokenization so it doesn't delay follow-ups in time-sensitive scenarios.
  function flush(){
    if(counter)for(const [row,input,body] of pending){
      row.argT=tokens(input);row.bodyT=tokens(body)
    }
    pending.length=0
    writeFileSync(join(out,'calls.jsonl'),rows.map(v=>JSON.stringify(v)+'\n').join(''))
    write(join(out,'summary.json'),Object.fromEntries(Object.entries(Object.groupBy(rows,r=>r.phase)).map(([k,v])=>[k,totals(v)])))
  }
  async function call(tool,input={},opt={}){
    const args={...input},name='mc_'+tool,id=++seq
    if(writes.has(tool))args.requestId??='af-'+id
    const arg=JSON.stringify(args)
    const row={id,phase,tool,verb:args.op??args.action?.op??args.mode??args.format,inB:sizes(arg)}
    rows.push(row)
    const t=performance.now()
    const result=await client.callTool({name,arguments:args},undefined,{timeout:180000})
    row.us=Math.round((performance.now()-t)*1000)
    const data=result.structuredContent??{}
    row.outB=compact(result)
    const body=JSON.stringify(data)
    row.bodyB=sizes(body)
    row.textB=0
    for(const part of result.content){
      if(part.type==='text'){
        row.textB+=sizes(part.text)
        if(part.text===body)row.same=true
      }
      if(part.type==='image'){
        assert.equal(part.mimeType,'image/png')
        const bytes=Buffer.from(part.data,'base64')
        row.mediaB=bytes.length
        if(opt.consume)opt.consume(bytes)
        if(opt.image)writeFileSync(join(out,opt.image+'.png'),bytes)
      }
    }
    if(opt.image&&!result.isError&&data.ok)assert(row.mediaB,'missing image '+opt.image)
    if(counter)pending.push([row,arg,body])
    if(data.effect?.status)row.effect=data.effect.status
    if(data.plan)row.targets=data.plan.targeted
    if(data.verified!==undefined){row.verified=data.verified;row.serverUs=data.serverMicros}
    if(data.changed!==undefined)row.changed=data.changed
    if(result.isError||!data.ok)row.error=data.error??'INVALID_REPLY'
    if(tool==='lab'&&!row.error)stopped=args.op==='stop'
    if(opt.expect)assert.equal(row.error,opt.expect,name+' '+body.slice(0,450))
    else if(row.error&&!opt.probe)throw Object.assign(new Error(name+' #'+id+' '+body.slice(0,650)),{data,row})
    if(opt.save)write(join(out,opt.save+'.json'),data)
    return data
  }
  const status=await call('status',{metrics:true})
  assert.equal(status.driver,'native')
  assert.equal(status.version,'26.3')
  assert.ok(status.players.every(p=>!p.connected))
  assert.equal(config.host,'127.0.0.1')
  const close=async()=>{
    phase='close'
    try{if(!stopped)await call('lab',{op:'stop'})}
    finally{await client.close();flush()}
  }
  return {call,client,transport,status,meta,out,rows,flush,close,phase:name=>{phase=name}}
}

export async function offline(label,files={},grants=[]){
  const folder=join(work,label)
  mkdirSync(folder,{recursive:true})
  const file=join(folder,'attach.local.json')
  write(file,{version:'26.3',auth:'offline',host:'127.0.0.1',port:45263,players:users.slice(0,2),
    allow:grants,commands:[],schematics:files})
  return connect(label,'--attach',file)
}

export async function pages(call,ref,format='runs',who=player){
  const rows=[]
  let offset=0
  do{
    const page=await call('survey',{player:who,ref,offset,limit:128,format})
    assert.equal(page.unknown,0)
    rows.push(...page[format])
    offset=page.next
    if(offset!==undefined)assert.equal(offset,rows.length)
  }while(offset!==undefined)
  return rows
}
