import { createRequire } from 'node:module'
import { existsSync,readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { requireThat } from './core.mjs'

export const root = dirname(dirname(fileURLToPath(import.meta.url)))
export const profiles = JSON.parse(readFileSync(join(root, 'profiles.json'), 'utf8'))
export const permissions = ['move', 'chat', 'inventory', 'interact', 'build', 'craft']
const name = z.string().regex(/^[A-Za-z0-9_]{3,16}$/)
const users = z.array(name).min(1).max(4).refine(a => new Set(a.map(n => n.toLowerCase())).size === a.length)
const command = z.string().regex(/^\/[a-zA-Z0-9_.:-]+(?: [a-zA-Z0-9_.:-]+)*$/).max(128)
const commands = z.array(command).max(64).default([])
const permissionList = z.array(z.enum(permissions)).default([])
export const connection = z.object({
  host: z.string().max(253).regex(/^[A-Za-z0-9._:-]+$/),
  port: z.number().int().min(1).max(65535).default(25565),
  auth: z.enum(['offline','microsoft']),
  players: users,
  allow: permissionList,
  commands,
  observer: z.boolean().default(false)
}).strict().refine(c => c.auth === 'microsoft' || ['127.0.0.1','::1'].includes(c.host),
  'Offline sessions require a literal loopback address.')
const extras = z.object({
  plugins: z.array(z.object({
    name: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
    file: z.string().min(1), sha256: z.string().regex(/^[a-f0-9]{64}$/)
  }).strict()).max(24).default([]),
  commands,
  shop: z.boolean().default(true)
}).strict()
export function parseArgs(args) {
  const studio=args.includes('--studio')
  const staticPlot=args.includes('--static-plot')
  args=args.filter(s=>s!=='--studio'&&s!=='--static-plot')
  const values = {}
  for (let i=0; i<args.length; i+=2) {
    const key = args[i]
    requireThat(['--profile','--target','--project'].includes(key) && args[i+1] && !values[key], 'BAD_ARGUMENT', key)
    values[key] = args[i+1]
  }
  const cfg=loadConfig(values['--profile'], values['--target'], values['--project'])
  requireThat(!studio||cfg.managed,'NOT_MANAGED','Studio requires a local lab.')
  requireThat(!studio||!cfg.plugins.some(p=>p.name.toLowerCase()==='tickbridgestudio'),'DUPLICATE_PLUGIN')
  requireThat(!staticPlot||studio,'STUDIO_REQUIRED')
  return {...cfg,studio,staticPlot}
}

function configFile(file, schema) {
  const parsed = schema.safeParse(JSON.parse(readFileSync(resolve(file), 'utf8').replace(/^\uFEFF/,'')))
  if (!parsed.success) throw new Error('Invalid settings: '+parsed.error.issues.map(i=>i.path.join('.')+' '+i.message).join(', '))
  return parsed.data
}

export function loadConfig(id = '263', targetPath, projectPath) {
  requireThat(['261','263'].includes(id), 'BAD_PROFILE')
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
  const plugins = extra.plugins.map(p => ({...p, file:resolve(dirname(resolve(projectPath)),p.file)}))
  const names=['AgentObserver',...(extra.shop?['LabShop']:[]),...plugins.map(p=>p.name)].map(n=>n.toLowerCase())
  requireThat(new Set(names).size===names.length,'DUPLICATE_PLUGIN')
  return {
    ...common, managed:true, host:'127.0.0.1', auth:'offline', observer:true, shop:extra.shop,
    players:['LabAlice','LabBob'], plugins, allow:permissions,
    commands:[...(extra.shop ? ['/labhome','/labshop','/labbalance'] : []),...extra.commands]
  }
}

export function driver(conf) {
  const dir = conf.id === '261' ? join(root,'drivers/261') : root
  requireThat(existsSync(join(dir,'node_modules/mineflayer/package.json')),'MISSING_DRIVER','Run npm ci in the driver directory.')
  const load = createRequire(join(dir,'package.json'))
  const mineflayer = load('mineflayer')
  const protocol = load('minecraft-protocol')
  const data = load('minecraft-data')(conf.client)
  requireThat(data && data.version.version === conf.protocol && mineflayer.testedVersions.includes(conf.client)
    && protocol.supportedVersions.includes(conf.client), 'DRIVER_MISMATCH', 'Install the matching lockfile.')
  return {mineflayer,protocol,data,Vec3:load('vec3').Vec3,...load('mineflayer-pathfinder')}
}
