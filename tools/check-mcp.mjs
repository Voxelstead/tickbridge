import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

// Check the same local launch definition that the configuration helper prints.
// Discovery and mc_status require neither a running game nor EULA acceptance.
const [profile = '263', ...rest] = process.argv.slice(2)
const native=profile==='--native'
if (!native && (!['263', '261'].includes(profile) || rest.length)) {
  console.error('Usage: node tools/check-mcp.mjs [263|261] or --native (--attach FILE | --target FILE | --lab FILE) [--binary FILE] [--focus design|play] [--structured-only] [--swatches FILE]')
  process.exit(1)
}

const client = new Client({ name: 'tickbridge-setup', version: '1.0.0' })
const timeout = { timeout: 15000 }
try {
  const helper = fileURLToPath(new URL('./mcp-config.mjs', import.meta.url))
  const launch=native?[profile,...rest]:['--profile',profile]
  const config = JSON.parse(execFileSync(process.execPath, [helper, 'stdio', ...launch], {
    encoding: 'utf8', windowsHide: true, timeout: 10000
  }))
  const transport = new StdioClientTransport({ ...config, stderr: 'inherit' })
  await client.connect(transport, timeout)
  const { tools } = await client.listTools({}, timeout)
  const names = new Set(tools.map(tool => tool.name))
  const mode=native?config.args[0].slice(2):'lab'
  const focus=native&&config.args[2]==='--focus'?config.args[3]:undefined
  const design=focus==='design'
  for (const name of design?['mc_status','mc_model','mc_compare','mc_survey','mc_view']:['mc_status','mc_session','mc_observe','mc_scenario']) {
    if (!names.has(name)) throw new Error('Missing tool ' + name)
  }
  if(names.has('mc_lab')!==(mode==='lab'&&!design))throw new Error('Unexpected lifecycle grants')
  const reply = await client.callTool({ name: 'mc_status', arguments: {} }, undefined, timeout)
  const status = reply.structuredContent
  if (reply.isError || !status?.ok || status.mode!==mode)throw new Error('Unexpected mc_status response')
  if(native){
    const lean=config.args.includes('--structured-only')
    if(Boolean(status.swatches)!==config.args.includes('--swatches'))throw new Error('Unexpected swatch profile')
    if(Boolean(status.structuredOnly)!==lean||reply.content.some(v=>v.type==='text')===lean)throw new Error('Unexpected content encoding')
    if(status.driver!=='native'||!Number.isInteger(status.protocol)||!status.players?.length||
      status.players.some(p=>p.connected)||names.has('mc_snapshot')!==(mode!=='attach'&&!design)||
      status.focus!==focus||names.has('mc_model')!==(focus!=='play')||
      (design&&names.has('mc_session'))||(mode==='lab'&&!design&&status.lab?.phase!=='stopped'))throw new Error('Unexpected native readiness or grants')
    const resource=await client.readResource({uri:'tickbridge://status'},timeout)
    if(JSON.parse(resource.contents[0].text).mode!==mode)throw new Error('Unexpected status resource')
    console.log(JSON.stringify({stdio:'pass',driver:status.driver,mode,version:status.version,protocol:status.protocol,
      tools:names.size,focus,swatches:status.swatches,structuredOnly:status.structuredOnly,players:status.players.length,labPhase:status.lab?.phase}))
  }else{
    if (status.project !== 'voxelstead/tickbridge' || status.profile !== profile || typeof status.paper?.prepared !== 'boolean') {
      throw new Error('Unexpected mc_status response for profile ' + profile)
    }
    console.log(JSON.stringify({
      stdio: 'pass', profile, protocol: status.protocol, tools: names.size,
      paper: { version: status.paper.version, prepared: status.paper.prepared }
    }))
  }
} catch (error) {
  console.error('Tickbridge MCP check failed:', error.message)
  process.exitCode = 1
} finally {
  await client.close()
}
