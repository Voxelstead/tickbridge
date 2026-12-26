// A complete, offline MCP client. The design focus has no join or action
// tools. Run after cargo build --release --locked and npm ci --ignore-scripts.
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {headland} from './headland.mjs'
import {silkport} from './silkport.mjs'
import {whale} from './whale.mjs'
import {compass,showcase} from './compass.mjs'

const [name='silkport',file=name+'.png',mode='day',...extra]=process.argv.slice(2)
if(!['silkport','headland','whale','compass'].includes(name)||!file.endsWith('.png')||
  !['day','night'].includes(mode)||extra.length){
  throw Error('node examples/preview.mjs [silkport|headland|whale|compass] [new.png] [day|night]')
}
const local=path=>fileURLToPath(new URL(path,import.meta.url))
const client=new Client({name:'tickbridge-preview',version:'1.0'})
const command=local('../target/release/tickbridge'+(process.platform==='win32'?'.exe':''))
const args=['--attach',local('native-attach.json'),'--focus','design','--structured-only']
async function invoke(tool,input={}){
  const reply=await client.callTool({name:'mc_'+tool,arguments:input},undefined,{timeout:tool==='view'?180000:60000})
  if(reply.isError||!reply.structuredContent?.ok)throw Error(tool+' '+JSON.stringify(reply.structuredContent))
  return reply
}
const call=async(...params)=>(await invoke(...params)).structuredContent

try{
  await client.connect(new StdioClientTransport({command,args}))
  const status=await call('status')
  const player=status.players[0].name
  const scene=name==='silkport'?(await silkport(call,player)).result:
    name==='headland'?(await headland(call,player)).plan:
    name==='compass'?(await compass(call,player)).plan:await call('model',{player,...whale})
  const angle={silkport:[32,24],headland:[150,23],whale:[205,25]}[name]
  const camera=name==='compass'?showcase:{mode:'iso',angle,fit:true,
    width:name==='silkport'?960:768,cutouts:name==='headland',glass:name==='headland'}
  const reply=await invoke('view',{player,ref:scene.ref,...camera,image:true,samples:4,
    studioLight:mode==='night'?'night':true})
  const png=reply.content.find(block=>block.type==='image'&&block.mimeType==='image/png')
  writeFileSync(file,Buffer.from(png.data,'base64'),{flag:'wx'})
  console.log(file,scene.size.join(' × '),(scene.plan??scene.draft).targeted,'model cells')
}finally{
  await client.close()
}
