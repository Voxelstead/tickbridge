import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { action, condition, relativeConditions } from './contracts.mjs'
import { requireThat } from './core.mjs'
import { design,primitive } from './model.mjs'

const options={
  action:action.options,
  expect:condition.options,
  scenario:relativeConditions
}
const catalog=Object.fromEntries(Object.entries(options).map(([k,schemas])=>
  [k,new Map(schemas.map(s=>[s.shape.op.value,s]))]))
catalog.model=new Map([['design',design],...primitive.options.map(s=>[s.shape.op.value,s])])

export function describe({kind,op}){
  const entries=catalog[kind]
  if(!op)return {kind,operations:[...entries.keys()]}
  requireThat(entries.has(op),'UNKNOWN_OPERATION','Omit op to list available operations.')
  const schema=zodToJsonSchema(entries.get(op),{$refStrategy:'none'})
  return {kind,op,schema}
}

// Compact discovery changes only the public catalog. All calls still pass
// through the exact same strict runtime validation and authorization path.
export function advertised(key,full){
  const describeOp=kind=>z.object({op:z.enum([...catalog[kind].keys()])}).passthrough()
    .describe('Use mc_describe with kind '+kind+' and op for exact fields.')
  if(key==='act')return {...full,action:describeOp('action')}
  if(key==='model')return {...full,spec:z.object({}).passthrough().optional()
    .describe('Use mc_describe with kind model and op design for the full input schema.')}
  if(key==='wait')return {...full,expect:describeOp('expect')}
  if(key==='scenario')return {...full,steps:z.array(z.object({player:z.string()}).passthrough()).min(1).max(24)
    .describe('Each step has player, optional together, and one of action, expect or checkpoint:true. See mc_describe for action, expect or scenario-specific predicates.')}
  return full
}

export class Metrics {
  rows=new Map()

  record(tool,ms,bytes,failed,cached){
    if(!this.rows.has(tool))this.rows.set(tool,{calls:0,errors:0,cached:0,bytes:0,samples:[]})
    const row=this.rows.get(tool)
    row.calls++
    row.errors+=Number(failed)
    row.cached+=Number(!!cached)
    row.bytes+=bytes
    if(row.samples.length===128)row.samples.shift()
    row.samples.push(ms)
  }

  summary(){
    const tools={}
    for(const [name,{calls,errors,cached,bytes,samples}] of this.rows){
      const sorted=samples.toSorted((a,b)=>a-b)
      const q=p=>+sorted[Math.ceil(p*sorted.length)-1].toFixed(2)
      tools['mc_'+name]={calls,errors,cached,meanBytes:Math.round(bytes/calls),p50Ms:q(.5),p95Ms:q(.95)}
    }
    return {window:128,tools}
  }
}
