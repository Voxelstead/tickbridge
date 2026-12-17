import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from './client.mjs'
import { driver,loadConfig,root } from '../src/config.mjs'
import { Paper } from '../src/paper.mjs'
import { Player } from '../src/player.mjs'
import { purchase } from '../src/orders.mjs'
import { sha } from '../src/core.mjs'

const [mode,profile='263']=process.argv.slice(2)
assert(['cli','mcp'].includes(mode),'Choose cli or mcp')
const cfg=loadConfig(profile),[buyer,witness]=cfg.players
const id='proof-one-debit'
const order={player:buyer,requestId:id}
const marker='LAB SALE '+sha(id)+' '+buyer+' units=4'
const session=(player,op='join')=>call('session',{player,op})
const act=(player,action)=>call('act',{player,action})

function cli(){
  const lab=new Paper(cfg)
  const impl=driver(cfg)
  const players=new Map(cfg.players.map(n=>[n,new Player(n,cfg,()=>impl)]))
  async function call(tool,args){
    const p=players.get(args.player)
    switch(tool){
      case 'lab':
        for(const actor of players.values())actor.leave()
        if(args.op!=='start')await lab.stop()
        return args.op==='stop'?lab.status():lab.start()
      case 'session':return args.op==='join'?p.join():p.leave()
      case 'act':return p.act(args.action)
      case 'inspect':return p.inspect()
      case 'events':return p.journal.read(args)
      case 'purchase':return purchase(p,args.requestId)
      case 'wait':return p.wait(args.expect,5000)
      case 'logs':return {lines:lab.log.rows.filter(x=>x.text?.includes(args.contains))}
      default:throw Error(tool)
    }
  }
  return {call}
}
const {client,call,transport}=mode==='mcp'?await connect('--profile',profile):cli()

async function loseReply(){
  if(!transport){
    await call('purchase',order)
    return
  }
  // Drop the matching JSON-RPC result between stdio and the SDK caller.
  const forward=transport.onmessage
  const controller=new AbortController()
  let dropped=false
  transport.onmessage=message=>{
    if(message.result?.structuredContent?.order===id){
      dropped=true
      controller.abort(new Error('Injected reply loss'))
    }else forward(message)
  }
  try{
    await assert.rejects(client.callTool({name:'mc_purchase',arguments:order},undefined,
      {signal:controller.signal,timeout:22000}))
    assert(dropped,'The order never reached the lost-reply boundary')
  }finally{transport.onmessage=forward}
}

try{
  const lab=await call('lab',{op:'start'})
  const [,bob]=await Promise.all([session(buyer),session(witness)])
  const before=(await act(buyer,{op:'balance'})).receipt
  assert.deepEqual([before.balance,before.count],[100,0])
  await loseReply()
  const sale=await call('wait',{player:witness,expect:{op:'message',contains:marker,...bob.marker}})
  assert.equal(sale.actual.text,marker)
  const check=await act(witness,{op:'balance'})
  assert.deepEqual([check.receipt.balance,check.receipt.count],[100,0])
  await session(buyer,'leave')
  await session(buyer)
  const retry=await call('purchase',order)
  assert.deepEqual([retry.paid,retry.reconciled,retry.debits,retry.balance,retry.units],[true,true,1,80,4])
  const inventory=await call('inspect',{player:buyer})
  assert.equal(inventory.inventory['minecraft:'+cfg.item],4)
  assert.deepEqual(inventory.comparison.inventoryDifferences,[])
  const events=await call('events',{player:witness,...bob.marker,limit:64})
  assert.equal(events.events.filter(e=>e.text===marker).length,1)
  const logs=await call('logs',{contains:'LAB BOUGHT'})
  assert.equal(logs.lines.length,1)
  const restarted=await call('lab',{op:'restart'})
  assert.equal(restarted.runId,lab.runId)
  await session(buyer)
  const durable=await call('purchase',order)
  assert.deepEqual([durable.debits,durable.balance,durable.units,durable.reconciled],[1,80,4,true])
  const report={mode,profile,version:cfg.server,build:cfg.build,artifacts:lab.artifacts,run:lab.runId,
    lostReply:true,witness:{observed:sale.actual.text,checkedBalance:check.receipt.balance},retry,durable}
  writeFileSync(join(root,'runtime','shop-'+mode+'-'+profile+'.json'),JSON.stringify(report,null,2))
  console.log(mode,profile,'PASS','one debit, four items, one witnessed sale, durable after restart')
}finally{
  try{await call('lab',{op:'stop'})}finally{await client?.close()}
}
