import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { join } from 'node:path'
import { root } from '../src/config.mjs'

export async function connect(...args){
  return connectCommand(process.execPath,[join(root,'server.mjs'),...args])
}

export const executable=process.env.TICKBRIDGE_TEST_EXE??join(root,'target','release','tickbridge'+(process.platform==='win32'?'.exe':''))
export const connectNative=(...args)=>connectCommand(executable,args)

export async function connectCommand(command,args){
  const client=new Client({name:'tickbridge-tests',version:'1.0.0'})
  const transport=new StdioClientTransport({
    command,args,
    env:process.env.JAVA_HOME?{JAVA_HOME:process.env.JAVA_HOME}:{},stderr:'inherit'
  })
  await client.connect(transport)
  if(process.env.TICKBRIDGE_CHECK_INPUT==='1'){
    // Exercise the real published schemas against successful test traffic.
    // Leave this off for timing measurements.
    try{
      const {checkInputs}=await import('./mcp-schemas.mjs')
      const check=checkInputs((await client.listTools()).tools)
      const invoke=client.callTool.bind(client)
      client.callTool=async(request,...rest)=>{
        const result=await invoke(request,...rest)
        if(!result.isError)check(request)
        return result
      }
    }catch(error){await client.close();throw error}
  }
  let seq=0
  async function call(tool,input={},error){
    const args={...input}
    if(['session','lab','act','scenario','cancel','case','construct','purchase','schematic'].includes(tool))args.requestId??='test-'+(++seq)
    const result=await client.callTool({name:'mc_'+tool,arguments:args},undefined,{timeout:180000})
    const data=result.structuredContent
    if(!data || (error?(!result.isError||data.error!==error):(result.isError||!data.ok))){
      throw Error('mc_'+tool+' '+(args.action?.op||args.op||'')+': '+result.content[0]?.text.slice(0,2000))
    }
    return data
  }
  return {client,call,transport}
}
