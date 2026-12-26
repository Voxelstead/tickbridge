// Isolate Codex from user settings and accounts. No model turn. Only
// --lab starts a server, using the operator's prepared test profile.
import assert from 'node:assert/strict'
import { execFileSync,spawn } from 'node:child_process'
import { mkdirSync,mkdtempSync,readdirSync,writeFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const flags=process.argv.slice(2)
const live=flags.includes('--lab'),lean=flags.includes('--structured-only')
assert(flags.length===Number(live)+Number(lean),'Usage: node test/codex.mjs [--lab] [--structured-only]')
const codex=process.env.TICKBRIDGE_CODEX??'codex'
const bin=resolve(process.env.TICKBRIDGE_TEST_EXE??join(root,'target','release','tickbridge'+(process.platform==='win32'?'.exe':'')))
mkdirSync(join(root,'runtime'),{recursive:true})
const home=mkdtempSync(join(root,'runtime','codex-'))
const env={CODEX_HOME:home}
for(const [k,v] of Object.entries(process.env)){
  if(/^(path|home|userprofile|systemroot|windir|systemdrive|comspec|pathext|temp|tmp|tmpdir|localappdata|appdata|lang)$/i.test(k))env[k]=v
}
const options={cwd:root,windowsHide:true,env}
const mode=live?['--lab',execFileSync(process.execPath,
  ['tools/native-prepare.mjs','--profile','263','--studio','--static-plot'],
  {cwd:root,windowsHide:true,encoding:'utf8'}).trim()]:['--attach','examples/native-attach.json']
const entry=execFileSync(process.execPath,['tools/mcp-config.mjs','codex','--native',...mode,'--binary',bin,...lean?['--structured-only']:[]],options)
const toml='check_for_update_on_startup = false\n[analytics]\nenabled = false\n'+
  '[projects.'+JSON.stringify(resolve(root))+']\ntrust_level = "trusted"\n'+entry
writeFileSync(join(home,'config.toml'),toml,{flag:'wx'})
console.log(execFileSync(codex,['--version'],options).toString().trim())
const child=spawn(codex,['app-server','--listen','stdio://'],{...options,stdio:['pipe','pipe','inherit']})
const closed=once(child,'exit')
const queue=new Map()
let seq=0
function send(packet){child.stdin.write(JSON.stringify(packet)+'\n')}
function request(method,params){
  return new Promise((ok,fail)=>{
    const id=++seq
    const timer=setTimeout(()=>fail(Error('Timeout '+method)),method==='mcpServer/tool/call'&&live?180000:30000)
    queue.set(id,packet=>{
      clearTimeout(timer)
      if(packet.error)fail(Error(method+': '+packet.error.message))
      else ok(packet.result)
    })
    send({id,method,params})
  })
}
createInterface({input:child.stdout}).on('line',line=>{
  const msg=JSON.parse(line)
  if(msg.method){
    if(msg.id!=null)send({id:msg.id,error:{code:-32601,message:'Unexpected client request'}})
    return
  }
  queue.get(msg.id)?.(msg)
  queue.delete(msg.id)
})
try{
  await request('initialize',{clientInfo:{name:'tickbridge_probe',title:'Tickbridge local check',version:'1.0'},
    capabilities:{experimentalApi:true,requestAttestation:false}})
  send({method:'initialized'})
  const result=await request('skills/list',{cwds:[root],forceReload:true})
  const {skills,errors}=result.data[0]
  assert.deepEqual(errors,[])
  const installed=readdirSync(join(root,'.agents','skills'),{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name)
  for(const name of installed)assert.equal(skills.filter(s=>s.name===name&&s.enabled&&s.scope==='repo').length,1,name)
  console.log('PASS',installed.length,'enabled repository skills')
  const {thread}=await request('thread/start',{cwd:root,ephemeral:true})
  const threadId=thread.id,server='tickbridge'
  const {data}=await request('mcpServerStatus/list',{threadId,serverName:server,detail:'full'})
  const status=data.find(s=>s.name===server)
  assert.ok(status?.tools.mc_status,status?.toolsError??'No Tickbridge tools')
  console.log('PASS',Object.keys(status.tools).length,'tools discovered by Codex')
  const read=await request('mcpServer/resource/read',{threadId,server,uri:'tickbridge://status'})
  assert.equal(JSON.parse(read.contents[0].text).mode,live?'lab':'attach')
  const guide=await request('mcpServer/resource/read',{threadId,server,uri:'tickbridge://guide/view'})
  assert.match(guide.contents[0].text,/isolatedPixels/)
  const call=(tool,args)=>request('mcpServer/tool/call',{threadId,server,tool:'mc_'+tool,arguments:args})
  const first=await call('status',{})
  assert.equal(first.content.some(c=>c.type==='text'),!lean)
  const launch=first.structuredContent
  assert.equal(Boolean(launch.structuredOnly),lean)
  assert.equal(launch.driver,'native')
  assert.ok(launch.players.every(p=>!p.connected))
  const player=launch.players[0].name
  const scene=await call('model',{player,size:[3,3,3],pieces:[
    {block:['stone','oak_planks'],from:[0,0,0],to:[2,2,2],shape:'shell'}]})
  assert.equal(scene.structuredContent.plan.targeted,26)
  const image=await call('view',{player,ref:scene.structuredContent.ref,mode:'iso',width:128})
  assert.equal(image.structuredContent.render.clientPixels,false)
  assert.equal(image.content.some(v=>v.type==='text'),!lean)
  const bad=await call('view',{player,ref:scene.structuredContent.ref,mode:'iso',width:1})
  assert.equal(bad.isError,true)
  assert.equal(bad.structuredContent.error,'INVALID_WIDTH')
  assert.ok(image.content.some(v=>v.type==='image'&&v.mimeType==='image/png'&&v.data.startsWith('iVBOR')))
  console.log('PASS status resource, tool call, structured model and PNG via Codex')
  if(live)await play(call,launch,player)
}finally{
  child.stdin.end()
  const timer=setTimeout(()=>child.kill(),5000)
  await closed
  clearTimeout(timer)
}

async function play(call,launch,player){
  const invoke=async (tool,args)=>{
    const data=(await call(tool,args)).structuredContent
    assert(data?.ok,tool+' '+data?.error)
    return data
  }
  assert.equal(launch.version,'26.3')
  assert.equal(launch.players.length,2)
  const item=launch.grants.orderItem
  const verify={op:'paper_plugin',plugin:'LabShop'}
  const started=performance.now()
  try{
    await invoke('lab',{requestId:'boot',op:'start'})
    const ready=await invoke('scenario',{requestId:'ready',join:true,steps:launch.players.map(({name})=>({player:name,together:'live',expect:verify}))})
    assert.equal(ready.completed,launch.players.length)
    console.log('PASS isolated gameplay started in Codex',Object.keys(ready.markers).length,'players')
    const menu={op:'menu',title:'Lab Shop',slot:4,item,count:4}
    await invoke('act',{player,requestId:'open',action:{op:'command',text:'/labshop'},expect:menu})
    const slots=await call('view',{player,mode:'slots',pick:[.5,.07]})
    assert.equal(slots.structuredContent.render.probe.slot,4)
    assert.equal(slots.structuredContent.render.clientPixels,false)
    const grid=slots.content.find(c=>c.type==='image')
    assert.equal(grid.mimeType,'image/png')
    writeFileSync(join(home,'shop-slots.png'),Buffer.from(grid.data,'base64'))
    const purchase={requestId:'shop',details:true,steps:[
      {player,expect:menu},
      {player,action:{op:'click',ref:'$menu',expected:item},expect:{op:'paper_all',checks:[
        {op:'paper_event',action:'click',target:'4:LEFT',cancelled:true},
        {op:'paper_inventory',item,count:4}]}},
      {player,action:{op:'command',text:'/labbalance'},expect:{op:'response',contains:'LAB STATE balance=80 count=4'}}]}
    const proof=await invoke('scenario',purchase)
    assert.equal(proof.completed,3)
    assert.equal(proof.steps[1].effect.status,'serverObserved')
    assert.equal((await invoke('scenario',purchase)).replayed,true)
    const end=await invoke('snapshot',{player,include:['inventory']})
    assert.equal(end.inventory.server['minecraft:'+item],4)
    assert(end.inventory.matches)
    console.log('PASS menu pick, guarded action, inventory, balance and exact replay through Codex')
  }finally{await invoke('lab',{op:'stop',requestId:'stop'})}
  assert.ok((await invoke('status',{})).players.every(p=>!p.connected))
  console.log('PASS clean local shutdown',Math.round(performance.now()-started),'ms',home.split(/[\\/]/).at(-1))
}
