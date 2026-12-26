import { fileURLToPath } from 'node:url'
import { isAbsolute,resolve } from 'node:path'
import { parseArgs } from 'node:util'

// Print one client entry. Never read or edit an existing client configuration.
const formats = new Map([
  ['claude', 'json'], ['claude-code', 'json'], ['claude-desktop', 'json'],
  ['cursor', 'json'], ['gemini', 'json'], ['json', 'json'],
  ['copilot', 'copilot'], ['vscode', 'vscode'], ['codex', 'toml'], ['stdio', 'stdio']
])
const usage = [
  'Usage: node tools/mcp-config.mjs <client> [--profile 263|261]',
  '       node tools/mcp-config.mjs <client> --native (--attach FILE | --target FILE | --lab FILE) [--binary FILE] [--focus design|play] [--structured-only] [--swatches FILE]',
  'Clients: ' + [...formats.keys()].join(', '),
  'Use copilot for native mcpServers or vscode for editor-managed servers.',
  'The default profile is 263. This command only prints settings.'
].join('\n')

function render(format, profile, native) {
  const script = fileURLToPath(new URL('../server.mjs', import.meta.url))
  const home = !native && process.env.JAVA_HOME
  if (home && !isAbsolute(home)) throw new Error('JAVA_HOME must be an absolute JDK directory.')
  if (!home && !native) console.error('JAVA_HOME is unset. Make sure the client can find JDK 25 on PATH.')
  const server = native ?? {
    command: process.execPath,
    args: [script, '--profile', profile, '--compact'],
    ...(home ? { env: { JAVA_HOME: home } } : {})
  }
  if (format === 'toml') {
    // Use escaped basic strings so spaces and Windows paths survive a paste.
    const string = s => JSON.stringify(s).replaceAll('\u007f', '\\u007f')
    const lines = [
      '[mcp_servers.tickbridge]',
      'command = ' + string(server.command),
      'args = [' + server.args.map(string).join(', ') + ']',
      'tool_timeout_sec = 180'
    ]
    if (home) lines.push('', '[mcp_servers.tickbridge.env]', 'JAVA_HOME = ' + string(home))
    return lines.join('\n')
  }
  if (format === 'stdio') return JSON.stringify(server, null, 2)
  const key = format === 'vscode' ? 'servers' : 'mcpServers'
  const entry = format === 'json' ? server : { type: 'stdio', ...server }
  return JSON.stringify({ [key]: { tickbridge: entry } }, null, 2)
}

try {
  const { values, positionals } = parseArgs({
    options: { profile: { type: 'string' }, help: { type: 'boolean', short: 'h' },
      native:{type:'boolean'}, attach:{type:'string'}, target:{type:'string'}, lab:{type:'string'}, binary:{type:'string'}, focus:{type:'string'}, swatches:{type:'string'}, 'structured-only':{type:'boolean'} },
    allowPositionals: true
  })
  if (values.help) console.log(usage)
  else {
    const format = formats.get(positionals[0])
    const profile=values.profile??'263'
    if (!format || positionals.length !== 1 || !['261', '263'].includes(profile)) throw new Error(usage)
    let launch
    if(values.native){
      const modes=['attach','target','lab'].filter(mode=>values[mode])
      if(values.profile||modes.length!==1||(values.focus!==undefined&&!['design','play'].includes(values.focus)))throw new Error(usage)
      const binary=fileURLToPath(new URL('../target/release/tickbridge'+(process.platform==='win32'?'.exe':''),import.meta.url))
      launch={command:resolve(values.binary??binary),args:['--'+modes[0],resolve(values[modes[0]])]}
      if(values.focus)launch.args.push('--focus',values.focus)
      if(values.swatches!==undefined){
        if(!values.swatches)throw new Error(usage)
        launch.args.push('--swatches',resolve(values.swatches))
      }
      if(values['structured-only'])launch.args.push('--structured-only')
    }else if(values['structured-only']||values.attach||values.target||values.lab||values.binary||values.focus!==undefined||values.swatches!==undefined)throw new Error(usage)
    console.log(render(format, profile, launch))
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
