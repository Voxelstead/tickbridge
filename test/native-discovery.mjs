// Time the full local MCP handshake through first status. Four balanced
// orders put every arm in every position and after every other arm once.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {writeFileSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {root} from '../src/config.mjs'
import {digest,scratch} from '../src/fixtures.mjs'
import {connectCommand,executable} from './client.mjs'
import {sampler} from './process-sample.mjs'

assert.notEqual(process.env.TICKBRIDGE_CHECK_INPUT,'1','Disable schema instrumentation for timing')
const version='26.3',player='Inspector'
const folder=scratch('discovery'),config=join(folder,'attach.json'),report=join(folder,'report.json')
writeFileSync(config,JSON.stringify({version,host:'127.0.0.1',players:[player],auth:'offline'}))
console.log(relative(root,report))
const control=process.env.TICKBRIDGE_RENDER_CONTROL??executable
const order=['ABDC','BCAD','CDBA','DACB']
const arms={A:{binary:digest(control)},B:{binary:digest(executable)},C:{focus:'design'},D:{focus:'play'}}
const sample=sampler(),catalog={},measurements=[]
const cycles=process.argv.includes('--quick')?1:5
try{
  await sample.read(process.pid)
  for(const key of 'ABCD'+order.join('').repeat(cycles)){
    const command=key==='A'?control:executable
    const focus=arms[key].focus
    const args=['--attach',config,...focus?['--focus',focus]:[]]
    const start=performance.now()
    const {call,client,transport}=await connectCommand(command,args)
    try{
      const list=await client.listTools()
      const state=await call('status')
      const us=Math.round(1000*(performance.now()-start))
      const processSample=await sample.read(transport.pid)
      assert.equal(state.focus,focus)
      assert.equal(state.mode,'attach')
      assert.equal(state.version,version)
      assert.deepEqual(state.players.map(p=>[p.name,p.connected]),[[player,false]])
      assert(list.tools.some(t=>t.name==='mc_status'))
      const body=JSON.stringify(list)
      if(!catalog[key]){
        arms[key].tools=list.tools.length
        arms[key].bytes=Buffer.byteLength(body)
        catalog[key]=body
      }else{
        assert.equal(body,catalog[key])
        measurements.push({key,us,rss:processSample?.rss})
      }
    }finally{await client.close()}
  }
}finally{sample.close()}

const location=process.env.TICKBRIDGE_TOKENIZER
const tokenizer=location&&createRequire(join(resolve(location),'package.json'))('gpt-tokenizer/encoding/o200k_base')
for(const [key,arm] of Object.entries(arms)){
  arm.tokens=tokenizer?.countTokens(catalog[key])
  const rows=measurements.filter(m=>m.key===key)
  assert.equal(rows.length,cycles*4)
  for(const field of ['us','rss']){
    const values=rows.map(r=>r[field]).sort((a,b)=>a-b)
    if(values[0]!=null)arm[field]=[.5,.95].map(q=>values[Math.ceil(q*values.length)-1])
  }
  console.log('PASS',key,JSON.stringify(arm))
}
writeFileSync(report,JSON.stringify({version,binary:arms.B.binary,platform:process.platform,arch:process.arch,
  status:'pass',cycles,order,arms,measurements},null,2)+'\n')
