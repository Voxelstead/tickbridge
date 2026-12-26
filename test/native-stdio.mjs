// Dependency-free by default. --schemas additionally checks published MCP schemas.
// No Minecraft installation, credentials or other server required.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { setImmediate } from 'node:timers/promises'
import { join,resolve } from 'node:path'
import { createInterface } from 'node:readline'

const exe=process.env.TICKBRIDGE_TEST_EXE??resolve('target',process.argv.includes('--debug')?'debug':'release','tickbridge'+(process.platform==='win32'?'.exe':''))
const tmp=mkdtempSync(join(tmpdir(),'tickbridge-stdio-')), file=join(tmp,'client.json')
const design=join(tmp,'design.schem')
const player='AgentA',cfg={version:'26.4.1',players:[player,'AgentB'],host:'127.0.0.1',auth:'offline',allow:['move']}
const set=data=>writeFileSync(file,JSON.stringify(data))
const version='2026-07-28'
const stall=createServer(socket=>{socket.on('error',()=>{});socket.resume()})
const meta={'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientInfo':{name:'tickbridge-contract',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}}

async function probe(modern,focus,lean=false){
  const revision=modern?version:'2025-11-25'
  const validate=process.argv.includes('--schemas')?await (await import('./mcp-schemas.mjs')).validator(revision):null
  const child=spawn(exe,['--attach',file,...lean?['--structured-only']:[],...focus?['--focus',focus]:[]],{cwd:tmp,windowsHide:true,stdio:['pipe','pipe','inherit']})
  const done=once(child,'exit')
  const timer=setTimeout(()=>child.kill(),20000)
  try {
    let seq=0
    const input=createInterface({input:child.stdout})[Symbol.asyncIterator]()
    const line=message=>JSON.stringify({jsonrpc:'2.0',...message})+'\n'
    const write=message=>child.stdin.write(line(message))
    const paramsFor=params=>modern?{_meta:meta,...params}:params
    async function read(){
      const {value}=await input.next()
      assert.ok(value,'unexpected EOF')
      const row=JSON.parse(value)
      assert.equal(row.jsonrpc,'2.0')
      return row
    }
    async function rpc(method,params={}){
      const id=++seq
      write({id,method,params:paramsFor(params)})
      let row=await read()
      // The protocol lets an already cancelled request finish racing the notification.
      if(row.id==='slow-join')row=await read()
      assert.equal(row.id,id)
      validate?.(method,row,params)
      if(row.result&&['tools/list','prompts/list','resources/list','resources/read'].includes(method)){
        assert.equal(row.result.cacheScope,modern?'private':undefined)
        assert.equal(row.result.ttlMs,modern?(params.uri==='tickbridge://status'?0:60000):undefined)
      }
      return row
    }
    const call=async(name,args={})=>{
      const {result,error}=await rpc('tools/call',{name:'mc_'+name,arguments:args})
      assert.ifError(error)
      if(lean)assert(!result.content.some(c=>c.type==='text'))
      else assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent)
      assert.equal(Boolean(result.isError),!result.structuredContent.ok)
      return result
    }
    if(modern){
      const {result}=await rpc('server/discover')
      assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name,'tickbridge')
      assert.ok(result.supportedVersions.includes(version))
      const bad=await rpc('tools/list',{_meta:{...meta,'io.modelcontextprotocol/protocolVersion':'2099-01-01'}})
      assert.equal(bad.error.code,-32022)
    }else{
      const {result}=await rpc('initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'tb-test',version:'1'},capabilities:{}})
      assert.equal(result.serverInfo.name,'tickbridge')
      assert.equal(result.protocolVersion,'2025-11-25')
      write({method:'notifications/initialized'})
    }
    const {tools}=(await rpc('tools/list')).result
    const uri='tickbridge://status'
    const assets=(await rpc('resources/list')).result.resources
    for(const t of tools){
      const writes=['mc_session','mc_act','mc_scenario','mc_cancel',...modern?['mc_schematic']:[]]
      assert.equal(t.annotations?.readOnlyHint??false,!writes.includes(t.name),t.name)
      assert.equal(t.inputSchema.type,'object')
      assert.equal(t.inputSchema.additionalProperties,false)
      for(const field of t.inputSchema.required)assert.ok(field in t.inputSchema.properties)
      // Local references are resolved inside each advertised tool schema.
      JSON.stringify(t.inputSchema,(key,value)=>{
        if(key==='$ref'){
          assert(value.startsWith('#/'))
          const path=value.slice(2).split('/').map(k=>k.replaceAll('~1','/').replaceAll('~0','~'))
          assert(path.reduce((node,k)=>Object.hasOwn(node,k)?node[k]:false,t.inputSchema),t.name+' '+value)
        }
        return value
      })
    }
    const sourceTypes=name=>{
      const scene=tools.find(t=>t.name===name).inputSchema.properties.scene
      return (scene?.anyOf??(scene?[scene]:[])).map(s=>s.type)
    }
    const canRead=modern||Boolean(focus)
    const layer=focus==='play'?[]:['array']
    assert.deepEqual(sourceTypes('mc_view'),[...canRead?['string']:[],...layer])
    assert.deepEqual(sourceTypes('mc_survey'),[...focus==='design'?[]:['boolean'],
      ...canRead?['string']:[],...layer,...focus==='play'?[]:['object']])
    if(focus){
      const design=focus==='design'
      const names=tools.map(t=>t.name)
      const status=(await call('status')).structuredContent
      assert.equal(status.focus,focus)
      assert.equal(Boolean(status.structuredOnly),lean)
      const bad=await call('view',{player,mode:'camera',width:1})
      assert.equal(bad.structuredContent.error,'INVALID_WIDTH')
      assert.deepEqual(status.grants.allow,design?[]:['move'])
      const hidden=design?'mc_session':'mc_model'
      assert.equal(names.includes(hidden),false)
      assert.equal((await rpc('tools/call',{name:hidden,arguments:{}})).error.code,-32602)
      assert.deepEqual(assets.map(r=>r.uri),[uri,...(design?['design','view','refit']:['view','play']).map(n=>'tickbridge://guide/'+n)])
      const prompts=(await rpc('prompts/list')).result.prompts
      assert.deepEqual(prompts.map(p=>p.name),[design?'design-build':'verify-plugin'])
      const hiddenPrompt=design?'verify-plugin':'design-build'
      assert((await rpc('prompts/get',{name:hiddenPrompt,arguments:{goal:'Review'}})).error)
      const registry=tools.find(t=>t.name==='mc_registry').inputSchema.properties
      assert.equal('color' in registry,design)
      const kind=design?'recipe':'palette'
      assert(!registry.kind.enum.includes(kind))
      for(const [name,args] of [['mc_registry',{kind}],['mc_survey',{player,scene:design?true:[]}],
                                 [design?'mc_model':'mc_path',design?{player,live:true}:{player,ref:'missing'}]]){
        assert.equal((await rpc('tools/call',{name,arguments:args})).error.code,-32602)
      }
      if(design){
        assert.deepEqual(names,['mc_status','mc_path','mc_registry','mc_model','mc_schematic','mc_survey','mc_compare','mc_view'])
        const model=tools.find(t=>t.name==='mc_model')
        assert(!Object.hasOwn(model.inputSchema.properties,'live'))
        const preview=await call('model',{player,size:[1,1,1],pieces:[{from:[0,0,0],block:'glass'}]})
        assert.equal(preview.structuredContent.plan.targeted,1)
        const picture=await call('view',{player,mode:'iso',width:96,ref:preview.structuredContent.ref})
        assert.equal(picture.content.at(-1).mimeType,'image/png')
      }else{
        const fields=tools.find(t=>t.name==='mc_view').inputSchema.properties
        assert(fields.picks&&fields.eye&&!fields.shots&&!fields.coverage&&!fields.extract&&!fields.walk)
        assert(!fields.mode.enum.includes('iso'))
        for(const extra of [{mode:'iso'},{walk:{}},{coverage:[]},{marksFrom:'x'},{image:'changes'}]){
          assert.equal((await rpc('tools/call',{name:'mc_view',arguments:{player,...extra}})).error.code,-32602)
        }
        const guide=(await rpc('resources/read',{uri:'tickbridge://guide/view'})).result.contents[0]
        assert(guide.text.includes('aimAt')&&!guide.text.includes('marksFrom'))
        assert(!names.includes('mc_schematic')&&names.includes('mc_act'))
        assert.deepEqual(status.grants.schematics,{read:['input'],write:[]})
      }
      console.log('PASS',revision,'focus',focus,names.length,'tools, dispatch, prompts, resources and cache hints')
      return
    }
    const guides=['design','view','refit',...modern?['play']:[]].map(n=>'tickbridge://guide/'+n)
    assert.deepEqual(assets.map(r=>r.uri),[uri,...guides])
    for(const guide of guides){
      const [entry]=(await rpc('resources/read',{uri:guide})).result.contents
      assert.equal(entry.uri,guide)
      assert.equal(entry.mimeType,'text/markdown')
      assert(entry.text.includes('mc_')&&entry.text.length<3200)
    }
    assert((await rpc('resources/read',{uri:'tickbridge://guide/revisions'})).error)
    assert.equal(JSON.parse((await rpc('resources/read',{uri})).result.contents[0].text).driver,'native')
    // SEP-2164 maps a missing resource to invalid params for 2026-07-28.
    assert.equal((await rpc('resources/read',{uri:'file:///ignored'})).error.code,modern?-32602:-32002)
    const prompts=(await rpc('prompts/list')).result.prompts
    assert.deepEqual(prompts.map(p=>p.name),['verify-plugin','design-build'])
    for (const {name} of prompts){
      assert.equal((await rpc('prompts/get',{name,arguments:{}})).error.code,-32602)
      const {messages}=(await rpc('prompts/get',{name,arguments:{goal:'Review a lab'}})).result
      assert.equal(messages[0].role,'user')
      assert.match(messages[0].content.text,/Review a lab.*mc_status/s)
    }
    const names=new Set(tools.map(t=>t.name))
    assert.equal(names.size,tools.length)
    assert.ok(!['mc_snapshot','mc_construct','mc_lab','mc_logs'].some(n=>names.has(n)))
    assert.equal(names.has('mc_act'),modern)
    assert.equal(names.has('mc_schematic'),modern)
    assert.equal((await rpc('tools/call',{name:'mc_lab',arguments:{}})).error.code,-32602)
    assert.equal((await call('status')).structuredContent.mode,'attach')
    assert.equal((await call('status',{extra:1})).structuredContent.error,'INVALID_ARGUMENTS')
    assert.equal((await call('session',{op:'join',player})).structuredContent.error,'REQUEST_ID_REQUIRED')
    const invalid={player,requestId:'s',action:{op:'command',text:'/list'}}
    assert.equal((await call('scenario',{join:true,requestId:'deny',steps:[{player,action:invalid.action}]})).structuredContent.error,'NOT_ALLOWED')
    if(modern){
      assert.equal((await call('act',invalid)).structuredContent.error,'NOT_ALLOWED')
      assert.equal((await call('act',invalid)).structuredContent.replayed,true)
      assert.equal((await call('act',{...invalid,player:'AgentB'})).structuredContent.error,'REQUEST_ID_CONFLICT')
    }
    assert.equal((await call('registry',{query:'oak_log'})).structuredContent.exact.state,'oak_log[axis=y]')
    const palette=(await call('registry',{kind:'palette',query:'concrete',color:[0,0,0],
      toColor:[255,255,255],steps:5,limit:2})).structuredContent
    assert.equal(palette.gradient.length,5)
    assert.equal(palette.gradient[0],'black_concrete')
    assert.equal(palette.gradient.at(-1),'white_concrete')
    assert.equal(palette.next,2)
    const gradient={player,size:[1,5,1],pieces:[{from:[0,0,0],to:[0,4,0],block:palette.gradient}]}
    const wall=(await call('model',gradient)).structuredContent
    assert.equal(wall.plan.outsideStudioPalette,0)
    assert.equal(wall.plan.targeted,5)
    assert.equal((await call('model',{...gradient,waitMs:55})).structuredContent.error,'WAIT_REQUIRES_LIVE')
    assert.equal((await call('model',{player,size:[1,1,1],
      pieces:[{from:[0,0,0],block:'oak_slab[waterlogged=true]'}]})).structuredContent.plan.outsideStudioPalette,1)
    const modelCall=async args=>(await call('model',{player,...args})).structuredContent
    const base=await modelCall({size:[5,2,3],keep:true,summary:true,pieces:[
      {from:[1,0,1],block:'oak_log[axis=x]'}, {from:[2,0,1],block:'stone'},
      {from:[3,0,1],block:'air'}, {from:[3,1,1],block:'oak_stairs[shape=inner_left,facing=north]'}
    ]})
    assert.equal(base.kept,true)
    assert.equal(base.plan.requiresRevision,undefined)
    assert.equal(base.plan.targetAir,1)
    assert.equal(base.plan.targeted,4)
    assert.equal(base.plan.outsideStudioPalette,0)
    for(let i=0;i<10;i++)await modelCall(gradient)
    const template={ref:base.ref,at:[20,91,-7],pivot:[2,0,1],mirror:true,rotate:90}
    const instance=await modelCall({template})
    assert.deepEqual(instance.origin,[19,91,-9])
    assert.deepEqual(instance.size,[3,2,5])
    assert.equal(instance.plan.targeted,4)
    assert.ok(instance.palette.some(([v])=>v==='oak_log[axis=z]'))
    assert.ok(instance.palette.some(([v])=>v.includes('shape=inner_right')&&v.includes('facing=east')))
    const swapped=await modelCall({template:{...template,replace:[['oak_log[axis=x]','stone'],['stone','gold_block']]}})
    assert.deepEqual(swapped.palette.filter(([v])=>['stone','gold_block'].includes(v)).map(v=>v[1]),[1,1])
    const twin=await modelCall({size:[6,2,5],stamps:[{...template,at:[1,0,2]},{...template,at:[4,0,2]}]})
    assert.equal(twin.plan.targeted,8)
    assert.equal((await modelCall({size:[2,2,1],stamps:[{...template,at:[1,0,0]}]})).error,'OUTSIDE_MODEL')
    assert.equal((await modelCall({template:{...template,rotate:91}})).error,'INVALID_TRANSFORM')
    assert.equal((await modelCall({template:{...template,replace:[['stone','cake[bites=1]']]}})).error,'UNSUPPORTED_ORIENTATION')
    assert.deepEqual((await modelCall({library:'list'})).templates.map(t=>t.ref),[base.ref])
    assert.equal((await modelCall({library:base.ref})).released,true)
    assert.equal((await modelCall({template})).error,'STALE_REGION')
    const profile=(await call('model',{player,size:[2,1,1],pieces:[
      {from:[0,0,0],block:'oak_slab[type=bottom]'}, {from:[1,0,0],block:'gold_block'}
    ]})).structuredContent
    for (const [height,expected] of [[.25,0],[.75,1]]){
      const {render}=(await call('view',{player,mode:'camera',ref:profile.ref,width:99,
        eye:[-1,height,.5],focus:[1,height,.5],pick:[.5,.5]})).structuredContent
      assert.equal(render.geometry,'approximateBoxes')
      assert.deepEqual(render.probe.hit.at,[expected,0,0])
    }
    const model={player,size:[6,5,4],pieces:[{shape:'shell',from:[0,0,0],to:[5,4,3],block:'stone'}]}
    const first=(await call('model',model)).structuredContent
    assert.equal(first.source,'simulation')
    assert.equal(first.plan.targeted,96)
    assert.deepEqual(first.palette,[['stone',96],['air',24]])
    const ref=first.ref
    if(modern) {
      const request={requestId:'export',op:'save',name:'proof',player,ref,offset:[1,-2,3]}
      const saved=(await call('schematic',request)).structuredContent
      assert.equal(saved.dataVersion,5141)
      assert.ok(saved.bytes>0)
      assert.equal((await call('schematic',request)).structuredContent.replayed,true)
      assert.equal((await call('schematic',{...request,requestId:'another'})).structuredContent.error,'OUTPUT_EXISTS')
      assert.equal((await call('schematic',{...request,requestId:'denied',name:'../other'})).structuredContent.error,'NOT_ALLOWED')
      const load=(await call('schematic',{player,op:'load',name:'input',requestId:'read'})).structuredContent
      assert.equal(load.source,'simulation')
      assert.deepEqual(load.palette,first.palette)
      assert.deepEqual(load.offset,[1,-2,3])
    }
    assert.equal((await call('survey',{player:'AgentB',ref})).structuredContent.error,'STALE_REGION')
    const page=(await call('survey',{player,ref,format:'runs',limit:1})).structuredContent
    assert.equal(page.next,1)
    assert.equal(page.source,'simulation')
    const view=await call('view',{player,ref,mode:'iso',width:128})
    assert.equal(view.structuredContent.render.clientPixels,false)
    const image=view.content.find(c=>c.type==='image')
    assert.equal(image.mimeType,'image/png')
    assert.equal(Buffer.from(image.data,'base64').subarray(1,4).toString(),'PNG')
    const camera={player,ref,mode:'camera',eye:[2.5,2.5,2.5],focus:[2.5,2.5,4],width:96,pick:[0.5,0.5]}
    const probe=async args=>(await call('view',{...camera,...args})).structuredContent
    assert.deepEqual((await probe({})).render.probe,{pixel:[48,27],hit:{at:[2,2,3],state:'stone'}})
    assert.deepEqual((await probe({eye:[2.5,2.5,7],focus:[2.5,2.5,2],fov:36})).render.probe.hit.at,[2,2,3])
    for (const bad of [{mode:'iso'},{fov:120},{focus:camera.eye},{eye:null},{pick:[-0.01,0.5]}]){
      assert.equal((await probe(bad)).error,'INVALID_CAMERA')
    }
    const slice=async args=>(await call('view',{player,ref,mode:'slice',width:120,...args})).structuredContent
    for (const [plane,w,h] of [[{x:1},96,120],[{z:1},120,100],[{y:1},120,80]]) {
      const {render}=await slice(plane)
      assert.deepEqual([render.width,render.height],[w,h])
    }
    assert.equal((await slice({x:1,y:2})).error,'SLICE_REQUIRES_ONE_AXIS')
    assert.equal((await slice({x:-1})).error,'INVALID_SLICE')
    assert.deepEqual((await slice({x:1,pick:[0.5,0.5]})).render.probe.hit,{at:[1,2,2],state:'air'})
    assert.deepEqual((await slice({y:1,pick:[1,1]})).render.probe.hit,{at:[5,1,3],state:'stone'})
    assert.deepEqual((await slice({z:1,pick:[0,0]})).render.probe.hit,{at:[0,4,1],state:'stone'})
    for (const mode of ['map','height']) {
      const {render}=(await call('view',{player,ref,mode,pick:[0.5,0.5]})).structuredContent
      assert.deepEqual(render.probe.hit,{at:[3,4,2],state:'stone'})
    }
    assert.equal((await call('compare',{player,ref,against:ref})).structuredContent.equal,true)
    assert.equal((await call('model',{...model,size:[128,128,128]})).structuredContent.error,'MODEL_BOUNDS')
    for(let i=0;i<16;i++){
      const against=(await call('model',model)).structuredContent.ref
      assert.equal((await call('compare',{player,ref,against})).structuredContent.equal,true)
    }
    for(let i=0;i<8;i++)await call('model',model)
    assert.equal((await call('view',{player,ref})).structuredContent.error,'STALE_REGION')
    const {metrics}=(await call('status',{metrics:true})).structuredContent
    assert.ok(metrics.requestIdsRemaining>16000 && metrics.requestIdsRemaining<16384)
    assert.ok(metrics.tools.mc_view.errors>=3)
    assert.ok(metrics.tools.mc_view.calls>metrics.tools.mc_view.errors)
    assert.ok(metrics.tools.mc_view.textBytes>0 && metrics.tools.mc_view.imageBase64Bytes>100)
    assert.ok(metrics.tools.mc_view.totalUs>=metrics.tools.mc_view.maxUs)
    assert.ok(!JSON.stringify(metrics).includes(ref))
    // Stall a login at the loopback status request. Exercise out-of-order
    // results, an incomplete UTF-8 code point and two lines in one write.
    const signal=AbortSignal.timeout(4500)
    const accepted=once(stall,'connection',{signal})
    const args={player,op:'join',requestId:'operation'}
    write({id:'slow-join',method:'tools/call',params:paramsFor({name:'mc_session',arguments:args})})
    const [socket]=await accepted
    const goal='Schnee ❄'
    const prompt=Buffer.from(line({id:'utf',method:'prompts/get',params:paramsFor({name:'verify-plugin',arguments:{goal}})}))
    const split=prompt.indexOf('❄')+1
    assert(split>0)
    child.stdin.write(prompt.subarray(0,split))
    await setImmediate()
    const request={name:'mc_status'}
    const status=Buffer.from(line({id:++seq,method:'tools/call',params:paramsFor(request)}))
    child.stdin.write(Buffer.concat([prompt.subarray(split),status]))
    const replies=new Map()
    for(let i=0;i<2;i++){
      const row=await read()
      validate?.(row.id==='utf'?'prompts/get':'tools/call',row,request)
      replies.set(row.id,row.result)
    }
    assert(replies.get('utf').messages[0].content.text.includes(goal))
    assert.equal(replies.get(seq).structuredContent.players[0].busy,true)
    const closed=once(socket,'close',{signal})
    write({method:'notifications/cancelled',params:{requestId:'slow-join'}})
    await closed
    assert.equal((await call('status')).structuredContent.players[0].busy,false)
    const retry=(await call('session',args)).structuredContent
    assert.equal(retry.replayed,true)
    assert.match(retry.error,/^(INTERRUPTED|CANCELLED)$/)
    console.log('PASS',revision,tools.length,'tools, grants, retries, split frames, cancellation, previews, PNG, eviction'+(validate?', published schemas':''))
  }finally{
    child.stdin.end()
    const [code]=await done
    clearTimeout(timer)
    assert.equal(code,0)
  }
}

try{
  for(const mutation of [{host:'localhost'},{host:'192.0.2.1'},{extra:'secret-test'},{auth:'microsoft'},{version:'latest'},{players:['One','ONE']}]){
    set({...cfg,...mutation})
    const r=spawnSync(exe,['--check',file],{encoding:'utf8',timeout:5000,windowsHide:true})
    assert.equal(r.status,1)
    assert.equal(r.stdout,'')
    assert.ok(!r.stderr.includes('secret-test'))
  }
  stall.listen(0,cfg.host)
  await once(stall,'listening')
  cfg.port=stall.address().port
  set({...cfg,schematics:{read:{input:design},write:{proof:design}}})
  await probe(true)
  await probe(true,'design',true)
  await probe(false,'play',true)
  set({...cfg,allow:[]})
  await probe(false)
}finally{
  stall.close()
  if(existsSync(design))unlinkSync(design)
  unlinkSync(file)
  rmdirSync(tmp)
}
