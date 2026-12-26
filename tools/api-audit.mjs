
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { before,baseline } from '../fixtures/baseline.mjs'
import { root } from '../src/config.mjs'
import { sha } from '../src/core.mjs'

// Run after the matched load test has extracted the private baseline.
// This probe performs MCP discovery and status reads only.
const git=(...args)=>execFileSync('git',args,{cwd:process.env.TICKBRIDGE_BASE_REPO||root,windowsHide:true})
for(const path of git('ls-tree','-r','--name-only',baseline).toString().trim().split('\n')){
  if(!/^(?:src\/.*\.mjs|server\.mjs|package(?:-lock)?\.json|profiles\.json|examples\/.*\.json)$/.test(path))continue
  assert.equal(sha(readFileSync(join(before,path))),sha(git('show',baseline+':'+path)),path)
}

async function catalog(cwd,args){
  const client=new Client({name:'tickbridge-catalog',version:'2.0.0'})
  const transport=new StdioClientTransport({command:process.execPath,cwd,args:['server.mjs',...args],stderr:'inherit'})
  try{
    await client.connect(transport)
    const {tools}=await client.listTools()
    const {resources}=await client.listResources()
    const {prompts}=await client.listPrompts()
    const status=await client.callTool({name:'mc_status',arguments:{}})
    assert(!status.isError&&status.structuredContent.ok)
    return {
      tools:Object.fromEntries(tools.map(t=>[t.name,t.inputSchema])),
      resources:resources.map(r=>r.uri).sort(),
      prompts:prompts.map(p=>[p.name,p.arguments]).sort(([a],[b])=>a.localeCompare(b)),
      status:Object.keys(status.structuredContent).sort()
    }
  }finally{await client.close()}
}
const checks=[]
for(const profile of ['261','263']){
  for(const options of [[],['--target','examples/target.json'],['--studio','--suite','examples/suite.json'],
    ['--compact','--studio','--suite','examples/suite.json']]){
    const args=['--profile',profile,...options]
    const prev=await catalog(before,args)
    const next=await catalog(root,args)
    // The pinned inputs only gained these optional fields. Compare the rest
    // exactly, including required keys, constraints and all other alternatives.
    const extended=[]
    for(const [name,schema] of Object.entries(prev.tools)){
      const fields=schema.properties
      if(name==='mc_model'){
        fields.detached={type:'boolean'}
        fields.links={type:'string',enum:['auto','preserve']}
        extended.push(name)
      }
      if(!options.includes('--compact')&&(name==='mc_wait'||name==='mc_scenario')){
        const expect=name==='mc_wait'?fields.expect:fields.steps.items.anyOf
          .find(step=>step.properties.expect).properties.expect.anyOf.find(option=>option.oneOf)
        for(const op of ['inventory','paper_inventory']){
          const {properties}=expect.oneOf.find(item=>item.properties.op.const===op)
          properties.atLeast={type:'boolean'}
        }
        extended.push(name)
      }
      assert.deepEqual(next.tools[name],schema,name)
    }
    assert.deepEqual(next.resources,prev.resources)
    assert.deepEqual(next.prompts,prev.prompts)
    for(const name of prev.status)assert(next.status.includes(name),'Missing status field '+name)
    const checked=Object.keys(prev.tools).length
    checks.push({args,checked,extended,added:Object.keys(next.tools).filter(key=>!Object.hasOwn(prev.tools,key))})
    console.log('PASS',args.join(' '),checked,'compatible input schemas, extensions:',extended.join(', '))
  }
}
writeFileSync(join(root,'runtime/api-audit.json'),JSON.stringify({baseline,checks},null,2)+'\n')
