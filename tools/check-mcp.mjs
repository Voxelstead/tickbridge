import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

// Check the same local launch definition that the configuration helper prints.
// Discovery and mc_status require neither a running game nor EULA acceptance.
const [profile = '263', ...rest] = process.argv.slice(2)
if (!['263', '261'].includes(profile) || rest.length) {
  console.error('Usage: node tools/check-mcp.mjs [263|261]')
  process.exit(1)
}

const client = new Client({ name: 'tickbridge-setup', version: '1.0.0' })
const timeout = { timeout: 15000 }
try {
  const helper = fileURLToPath(new URL('./mcp-config.mjs', import.meta.url))
  const config = JSON.parse(execFileSync(process.execPath, [helper, 'stdio', '--profile', profile], {
    encoding: 'utf8', windowsHide: true, timeout: 10000
  }))
  const transport = new StdioClientTransport({ ...config, stderr: 'inherit' })
  await client.connect(transport, timeout)
  const { tools } = await client.listTools({}, timeout)
  const names = new Set(tools.map(tool => tool.name))
  for (const name of ['mc_status', 'mc_lab', 'mc_session', 'mc_observe', 'mc_purchase']) {
    if (!names.has(name)) throw new Error('Missing tool ' + name)
  }
  const reply = await client.callTool({ name: 'mc_status', arguments: {} }, undefined, timeout)
  const status = reply.structuredContent
  if (reply.isError || !status?.ok || status.project !== 'voxelstead/tickbridge' ||
      status.mode !== 'lab' || status.profile !== profile || typeof status.paper?.prepared !== 'boolean') {
    throw new Error('Unexpected mc_status response for profile ' + profile)
  }
  console.log(JSON.stringify({
    stdio: 'pass', profile, protocol: status.protocol, tools: names.size,
    paper: { version: status.paper.version, prepared: status.paper.prepared }
  }))
} catch (error) {
  console.error('Tickbridge MCP check failed:', error.message)
  process.exitCode = 1
} finally {
  await client.close()
}
