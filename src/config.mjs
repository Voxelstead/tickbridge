import { register264,releases } from '../drivers/264/index.mjs'
import { createRequire } from 'node:module'
import { existsSync,readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { requireThat } from './core.mjs'
import manifest from '../package.json' with {type:'json'}

export const root = dirname(dirname(fileURLToPath(import.meta.url)))
export const userAgent = 'Tickbridge/'+manifest.version+' (https://github.com/Voxelstead/tickbridge)'
export const profiles = JSON.parse(readFileSync(join(root, 'profiles.json'), 'utf8'))
export const permissions = ['move', 'chat', 'inventory', 'interact', 'build', 'craft']
const name = z.string().regex(/^[A-Za-z0-9_]{3,16}$/)
const users = z.array(name).min(1).max(8).refine(a => new Set(a.map(n => n.toLowerCase())).size === a.length)
const command = z.string().regex(/^\/[a-zA-Z0-9_.:-]+(?: [a-zA-Z0-9_.:-]+)*$/).max(128)
const commands = z.array(command).max(64).default([])
const permissionList = z.array(z.enum(permissions)).default([])
const baseConnection = z.object({
  host: z.string().max(253).regex(/^[A-Za-z0-9._:-]+$/),
  port: z.number().int().min(1).max(65535).default(25565),
  auth: z.enum(['offline','microsoft']),
  players: users,
  allow: permissionList,
  commands,
  observer: z.boolean().default(false)
}).strict()
const local = c => c.auth === 'microsoft' || ['127.0.0.1','::1'].includes(c.host)
export const connection = baseConnection.refine(local,'Offline sessions require a literal loopback address.')
export const modern = Object.freeze({
  '1.20.5':766,'1.20.6':766,'1.21':767,'1.21.1':767,'1.21.2':768,'1.21.3':768,
  '1.21.4':769,'1.21.5':770,'1.21.6':771,'1.21.7':772,'1.21.8':772,'1.21.9':773,'1.21.10':773,'1.21.11':774,
  '26.1':775,'26.1.1':775,'26.1.2':775,'26.2':776,'26.3':777,
  ...Object.fromEntries(Object.entries(releases).map(([v,[protocol]])=>[v,protocol]))
})
export const protocols = Object.freeze({
  '1.8.8':47,'1.8.9':47,'1.12.2':340,'1.16.5':754,'1.18.2':758,'1.19.4':762,
  '1.20.1':763,'1.20.4':765,...modern
})
export const driverVersion=version=>({
  '1.20.5':'1.20.6','1.21':'1.21.1','1.21.2':'1.21.3',
  '1.8.9':'1.8.8','1.21.7':'1.21.8','1.21.10':'1.21.9','26.1.1':'26.1','26.1.2':'26.1'
})[version]??version
// The shared client speaks the same wire protocol. Files still belong to
// the selected release. native-data.mjs checks this against each bundle.
const patchDataVersions=new Map([['1.20.5',3837],['1.21',3953],['1.21.2',4080],
  ['1.21.7',4438],['1.21.10',4556],['26.1.1',4788],['26.1.2',4790]])
const attach = baseConnection.extend({
  version:z.enum(Object.keys(protocols)),
  driver:z.enum(['261','263','264']).optional(),
  route:z.enum(['direct','via']).default('direct'),
  backend:z.enum(Object.keys(protocols)).optional(),
  marker:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  observer:z.literal(false).default(false)
}).refine(local,'Offline sessions require a literal loopback address.')

export function attachConfig(input){
  const {version,driver:choice,...options}=attach.parse(input)
  requireThat(options.route==='via'?!!options.backend&&options.backend!==version:!options.backend,'INVALID_ROUTE')
  const client=driverVersion(version)
  const id=Object.hasOwn(releases,version)?'264':protocols[version]>775?'263':'261'
  requireThat(!choice||choice===id,'DRIVER_MISMATCH','Use the tested driver for this protocol.')
  if(id==='264')requireThat(options.auth==='offline'&&options.allow.every(a=>a==='move')&&
    !options.commands.length,'DRIVER_MISMATCH','This adapter supports local movement and observation only.')
  const cfg={...options,id,server:version,client,protocol:protocols[version],managed:false,attach:true,shop:false}
  return cfg
}
const extras = z.object({
  players: users.default(['LabAlice','LabBob']),
  plugins: z.array(z.object({
    name: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
    file: z.string().min(1), sha256: z.string().regex(/^[a-f0-9]{64}$/)
  }).strict()).max(24).default([]),
  commands,
  shop: z.boolean().default(true)
}).strict()
export function parseArgs(args,options) {
  const studio=args.includes('--studio')
  const staticPlot=args.includes('--static-plot')
  const revisions=args.includes('--revisions')
  args=args.filter(s=>s!=='--studio'&&s!=='--static-plot'&&s!=='--revisions')
  const values = {}
  for (let i=0; i<args.length; i+=2) {
    const key = args[i]
    requireThat(['--profile','--target','--project','--attach'].includes(key) && args[i+1] && !values[key], 'BAD_ARGUMENT', key)
    values[key] = args[i+1]
  }
  const file=values['--attach']
  requireThat(!file||Object.keys(values).length===1,'CONFLICTING_MODES')
  const cfg=file?attachConfig(configFile(file,attach)):loadConfig(values['--profile'], values['--target'], values['--project'],options)
  requireThat(!studio||cfg.managed,'NOT_MANAGED','Studio requires a local lab.')
  requireThat(!studio||!cfg.plugins.some(p=>p.name.toLowerCase()==='tickbridgestudio'),'DUPLICATE_PLUGIN')
  requireThat(!staticPlot||studio,'STUDIO_REQUIRED')
  requireThat(!revisions||(options?.native&&staticPlot&&studio&&cfg.managed),'REVISIONS_REQUIRE_STATIC_STUDIO')
  return {...cfg,studio,staticPlot,revisions}
}

function configFile(file, schema) {
  const parsed = schema.safeParse(JSON.parse(readFileSync(resolve(file), 'utf8').replace(/^\uFEFF/,'')))
  if (!parsed.success) throw new Error('Invalid settings: '+parsed.error.issues.map(i=>i.path.join('.')+' '+i.message).join(', '))
  return parsed.data
}

export function loadConfig(id = '263', targetPath, projectPath, {native=false}={}) {
  requireThat(Object.hasOwn(profiles,id)&&(!profiles[id].nativeOnly||native&&!targetPath), 'BAD_PROFILE')
  requireThat(!(targetPath && projectPath), 'CONFLICTING_MODES')
  const profile = profiles[id]
  const home = join(root, 'runtime', 'paper'+id)
  const marker = 'MCP-LAB-' + id + '-' + profile.build
  const common = {id, home, marker, ...profile}
  if (targetPath) return {
    ...common, managed:false, shop:false,
    ...configFile(targetPath,connection)
  }
  const extra = projectPath ? configFile(projectPath, extras) : extras.parse({})
  requireThat(!extra.shop||extra.players.every(n=>/^Lab[A-Za-z0-9_]{1,13}$/.test(n)),
    'SHOP_PLAYER_NAME','Use Lab-prefixed names with the sample shop or disable shop.')
  const plugins = extra.plugins.map(p => ({...p, file:resolve(dirname(resolve(projectPath)),p.file)}))
  const names=['AgentObserver',...(extra.shop?['LabShop']:[]),...plugins.map(p=>p.name)].map(n=>n.toLowerCase())
  requireThat(new Set(names).size===names.length,'DUPLICATE_PLUGIN')
  return {
    ...common, managed:true, host:'127.0.0.1', auth:'offline', observer:true, shop:extra.shop,
    players:extra.players, plugins, allow:permissions,
    commands:[...(extra.shop ? ['/labhome','/labshop','/labbalance'] : []),...extra.commands]
  }
}

export function driver(conf) {
  requireThat(['261','263','264'].includes(conf.id),'BAD_DRIVER')
  const dir = conf.id === '261' ? join(root,'drivers/261') : root
  requireThat(existsSync(join(dir,'node_modules/mineflayer/package.json')),'MISSING_DRIVER','Run npm ci in the driver directory.')
  const load = createRequire(join(dir,'package.json'))
  if(conf.id==='264')register264(load,conf.client)
  const mineflayer = load('mineflayer')
  const protocol = load('minecraft-protocol')
  const data = load('minecraft-data')(conf.client)
  const candidate=conf.id==='264'&&releases[conf.client]?.[0]===conf.protocol||
    conf.id==='263'&&conf.client==='26.2'&&conf.protocol===776
  requireThat(data?.version.version === conf.protocol && data.version.minecraftVersion===conf.client &&
    (candidate || mineflayer.testedVersions.includes(conf.client) && protocol.supportedVersions.includes(conf.client)),
    'DRIVER_MISMATCH', 'Install the matching lockfile or choose a compatible protocol.')
  const world=patchDataVersions.get(conf.server)
  const registry=world?{...data,version:{...data.version,dataVersion:world}}:data
  return {mineflayer,protocol,data:registry,Vec3:load('vec3').Vec3,...load('mineflayer-pathfinder')}
}
