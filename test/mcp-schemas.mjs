// Optional cross-check against the two published protocol schemas. Use
// only the validator packages already installed by the locked JS SDK.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import Ajv from 'ajv/dist/2020.js'
import formats from 'ajv-formats'

const releases={
  '2025-11-25':['38c84e9f93ad191d9eb26d92b945d17bd0efcaf3','1ffe4c5577974012f5fa02af14ea88df4b7146679df1abaaad497c8d9230ca8a'],
  '2026-07-28':['5f5440bb26a62e2cf3440b92da5a667efa03b267','ef70b61f99b6d2e5e3b46863822eab08dff6a45bedc7a08914e0e5b133f40203']
}
const types={
  'initialize':'Initialize', 'server/discover':'Discover',
  'tools/list':'ListTools', 'tools/call':'CallTool',
  'resources/list':'ListResources', 'resources/read':'ReadResource',
  'prompts/list':'ListPrompts', 'prompts/get':'GetPrompt'
}
export function checkInputs(tools){
  const ajv=new Ajv({strict:false})
  const checks=new Map(tools.map(({name,inputSchema})=>{
    assert(ajv.validateSchema(inputSchema),name)
    return [name,ajv.compile(inputSchema)]
  }))
  return request=>{
    const valid=checks.get(request.name)
    assert(valid,request.name+' absent from discovery')
    // Omit JS undefined properties just as the JSON transport does.
    const wire=JSON.parse(JSON.stringify(request.arguments??{}))
    assert(valid(wire),request.name+' '+ajv.errorsText(valid.errors))
  }
}

export async function validator(version){
  const [commit,sha]=releases[version]
  const url='https://raw.githubusercontent.com/modelcontextprotocol/modelcontextprotocol/'+commit+'/schema/'+version+'/schema.json'
  const response=await fetch(url,{signal:AbortSignal.timeout(15000)})
  assert(response.ok,'Could not fetch schema for '+version)
  const raw=Buffer.from(await response.arrayBuffer())
  assert.equal(createHash('sha256').update(raw).digest('hex'),sha)
  const ajv=new Ajv({strict:false})
  formats(ajv)
  ajv.addSchema(JSON.parse(raw),'mcp')
  const check=(name,value)=>{
    const valid=ajv.getSchema('mcp#/$defs/'+name)
    assert(valid,name)
    assert(valid(value),version+' '+name+' '+ajv.errorsText(valid.errors))
  }
  let checkInput
  return (method,row,params)=>{
    const name=types[method]
    assert(name,method)
    if(row.error)return check('JSONRPCErrorResponse',row)
    check('JSONRPCResultResponse',row)
    check(name+'Result',row.result)
    if(method==='tools/list')checkInput=checkInputs(row.result.tools)
    if(method==='tools/call'&&!row.result.isError)checkInput(params)
  }
}
