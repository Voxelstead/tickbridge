import { z } from 'zod'
import { requireThat } from './core.mjs'

export const player = z.string().regex(/^[A-Za-z0-9_]{3,16}$/).describe('One of the configured player names')
export const requestId = z.string().regex(/^[A-Za-z0-9_-]{1,72}$/).describe('Unique per operation. Retry identical parameters with the same ID.')
export const name = z.string().regex(/^[a-z0-9_]{1,96}$/).describe('Registry name without the minecraft: prefix')
const coord = z.number().int().min(-29999984).max(29999984)
export const xyz = z.array(coord).length(3).refine(a=>Math.abs(a[1])<=2048,'Y coordinate out of range')
  .describe('[x,y,z] absolute block coordinates')
export const ref = z.string().min(1).max(100)
export const marker = {session:z.string().uuid(),after:z.number().int().nonnegative()}
const op = (op, shape = {}) => z.object({op:z.literal(op),...shape}).strict()
const slot = z.number().int().min(0).max(120)
const text = z.string().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/u)
const side = z.enum(['up','down','north','south','west','east'])
export const action = z.discriminatedUnion('op',[
  op('walk',{direction:z.enum(['forward','back','left','right']),ms:z.number().int().min(50).max(3000)}),
  op('goto',{at:xyz,radius:z.number().int().min(0).max(4).default(1)}),
  op('look',{at:xyz}),op('jump'),
  op('chat',{text:text.refine(t=>!t.trimStart().startsWith('/'),'Use command for slash commands.')}),
  op('command',{text}),
  op('equip',{item:name,destination:z.enum(['hand','off-hand','head','torso','legs','feet']).default('hand')}),
  op('craft',{item:name,times:z.number().int().min(1).max(8).default(1),table:xyz.optional()}),
  op('activate',{at:xyz,expected:name}),
  op('interact',{entityId:z.number().int().nonnegative(),expected:name}),
  op('place',{at:xyz,item:name,against:side.default('down')}),
  op('dig',{at:xyz,expected:name}),
  op('click',{ref,slot,expected:name,button:z.enum(['left','right','shift_left']).default('left')}),
  op('close',{ref}),
  op('shop'),op('balance'),op('home'),op('buy',{ref,offer:z.enum(['regular','last']).default('regular')})
])
export const condition = z.discriminatedUnion('op',[
  op('position',{at:xyz,radius:z.number().min(0.1).max(8).default(1.5)}),
  op('inventory',{item:name,count:z.number().int().min(0).max(100000)}),
  op('menu',{item:name,slot:slot.optional()}),
  op('closed'),op('block',{at:xyz,expected:name}),
  op('paper_block',{at:xyz,expected:name}),
  op('paper_inventory',{item:name,count:z.number().int().min(0).max(100000)}),
  op('message',{contains:text,...marker}),op('event',{kind:z.string().min(1).max(48),...marker})
])
export const access = {
  walk:'move',goto:'move',look:'move',jump:'move',
  chat:'chat',command:'command',equip:'inventory',click:'inventory',close:'inventory',
  activate:'interact',interact:'interact',place:'build',dig:'build',craft:'craft',
  shop:'shop',balance:'shop',home:'shop',buy:'shop'
}
export function authorize(c,a) {
  const grant=access[a.op]
  const allowed=grant==='command'?c.commands.includes(a.text):
    grant==='shop'?c.managed && c.shop:c.allow.includes(grant)
  requireThat(allowed,'NOT_ALLOWED','This operation is not enabled by the server owner.')
}

export const scenarioStep = z.union([
  z.object({player,action}).strict(),
  z.object({player,expect:condition,timeoutMs:z.number().int().min(100).max(10000).default(3500)}).strict()
])
