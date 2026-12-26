// Harness for an ordinary client, identical for a Studio or a bundled arena.
// All game operations go through the public native MCP catalog and /af.
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {read,write,work,users} from './mcp.mjs'
import {begin,prepare,command} from './lab.mjs'

export const [a,b]=users
export const ticks=count=>({op:'ticks',count,source:'paper'})
export const inventory=(item,count)=>({op:'paper_inventory',item,count})
export const block=(at,expected)=>({op:'paper_block',at,expected})
export const position=([x,y,z])=>({op:'paper_position',at:[x+.5,y,z+.5],radius:.34})
export const go=(player,x,z,y=96)=>({player,action:{op:'goto',at:[x,y,z],radius:0},expect:position([x,y,z]),timeoutMs:10000})
export const hold=(player,slot)=>({player,action:{op:'hotbar',slot}})
export const place=(player,item,at,against='down')=>({player,action:{op:'place',item,at,against},expect:block(at,item)})
export const dig=(player,expected,at,ms=550)=>({player,action:{op:'dig',at,expected,ms},expect:block(at,'air')})
export const cmd=(player,verb,match)=>command('/af '+verb,match,player)
export const wait=(player,expect,timeoutMs=5000)=>({player,expect,timeoutMs})
export const parallel=(label,steps)=>steps.map(s=>({...s,together:label}))
export const market=(player,item,slot,upgrade=false)=>({player,action:{op:'command',text:upgrade?'/af upgrades':'/af shop'},expect:{op:'menu',item,slot}})
export const buy=(player,item,slot,expect)=>({player,action:{op:'click',expected:item,slot,ref:'$menu'},expect})
export const wool=(player,color,n)=>[
  market(player,color+'_wool',10),buy(player,color+'_wool',10,{op:'closed'}),wait(player,inventory(color+'_wool',n))
]
export async function play(label,n=2,from,probe=false,sight=false){
  assert(/^[a-z0-9_-]+$/i.test(label)&&(!from||/^[a-z0-9_-]+$/i.test(from)))
  const crew=users.slice(0,n)
  const manifest=from?read(join(work,from,'run.local.json')).manifest:
    prepare({game:true,probe,sight,studio:false,players:crew,build:!process.argv.includes('--reuse')})
  const m=await begin(label,manifest,crew,'Asterfall')
  write(join(m.out,'run.local.json'),{manifest})
  const {call,out,phase}=m
  const compact=process.argv.includes('--compact')
  const report={n,compact,steps:[]}
  const run=async (id,steps,options={})=>{
    phase(id)
    const request={steps,...!compact&&{details:true},...options.args}
    const result=await call('scenario',request,{probe:true,save:id})
    if(result.ok){
      assert.equal(result.completed,steps.length)
      if(id.startsWith('bridges-')){
        const effects=result.steps.map(v=>typeof v==='string'?v:v.effect.status)
        assert(effects.every(e=>e==='serverObserved'))
      }
    }
    const row={id,steps:steps.length,success:result.ok,...result.error&&{error:result.error,step:result.step}}
    report.steps.push(row)
    console.log(id,steps.length,result.ok?'ok':JSON.stringify(result).slice(0,600))
    if(!result.ok){
      phase('reconcile')
      await call('status',{metrics:true},{save:'status-'+id,probe:true})
      for(const player of new Set(steps.map(s=>s.player))){
        const suffix=id+'-'+crew.indexOf(player)
        await call('observe',{player,fields:['health','position','inventory','menu','metrics','entities','hud']},{save:'seen-'+suffix,probe:true})
        await call('snapshot',{player,include:['inventory','pose','vitals','events']},{save:'tick-'+suffix,probe:true})
      }
      if(!options.probe)throw Object.assign(new Error('Scenario '+id),{result})
    }
    return result
  }
  async function checkBoot(){
    for(let i=0;i<16;i++){
      const log=await call('logs',{contains:'AF_READY'})
      if(log.lines.some(line=>line.text.includes('AF_READY cells='))){
        report.ready=log.lines.at(-1).text.match(/AF_READY.*/)?.[0]
        return
      }
      await call('wait',wait(a,ticks(20)))
    }
    throw Error('Game startup failed')
  }
  async function start(){
    phase('game-ready')
    await checkBoot()
    await call('observe',{player:a,fields:['inventory','metrics']},{save:'pre-lobby'})
    const steps=crew.map(player=>cmd(player,'join','Team '))
    if(n===2)steps.push(cmd(b,'team yellow','Team Gold'))
    await run('lobby',steps)
    await call('observe',{player:a,fields:['inventory','metrics']},{save:'pre-launch'})
    await call('events',{player:a,kinds:['inventoryUnknown','inventory','dimension','reconfigure'],limit:64},{save:'pre-errors'})
    await run('launch',[
      ...parallel('ready',crew.map(player=>cmd(player,'ready',player+' ist bereit'))),
      ...parallel('loadout',crew.map(player=>wait(player,inventory('wooden_sword',1),9500)))
    ])
  }
  async function close(){
    try{
      phase('review')
      await call('logs',{diagnose:true},{save:'diag',probe:true})
      await call('logs',{contains:'AF_'},{save:'milestones',probe:true})
      write(join(out,'audit.json'),report)
    }finally{await m.close()}
  }
  return {...m,crew,report,run,checkBoot,start,close}
}
