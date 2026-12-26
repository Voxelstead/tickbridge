// Operator-only numeric colour calibration, including the actual CLI and
// local MCP launch helpers. No client installation or textures are needed.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {writeFileSync,unlinkSync} from 'node:fs'
import {execFileSync,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {root} from '../src/config.mjs'
import {connectNative,executable} from './client.mjs'
import {rgb} from './rgb.mjs'

export async function calibrated(config,folder,player){
  const file=join(folder,'swatches.json')
  const side=[90,160,50],top=[238,16,185],bottom=[7,54,231]
  const blocks=[{id:'spruce_log',top,side,bottom,noise:4.51},
    {id:'stone',side},{id:'command_block',side}]
  const encoded=JSON.stringify({version:'26.3',blocks})
  const sha256=createHash('sha256').update(encoded).digest('hex')
  try{
    writeFileSync(file,JSON.stringify({version:'1.21.1',blocks}))
    const reject=spawnSync(executable,['--check',config,'--swatches',file],{encoding:'utf8',windowsHide:true})
    assert.notEqual(reject.status,0)
    assert.match(reject.stderr,/swatch version mismatch/)
    writeFileSync(file,encoded)
    const bare=['--attach',config,'--swatches',file,'--focus','design']
    const check=JSON.parse(execFileSync(process.execPath,[join(root,'tools/check-mcp.mjs'),
      '--native','--binary',executable,...bare,'--structured-only'],{windowsHide:true,encoding:'utf8'}))
    assert.deepEqual(check.swatches,{blocks:3,sha256})
    const {call,client}=await connectNative(...bare)
    try{
      const status=await call('status')
      assert.deepEqual(status.swatches,check.swatches)
      assert(!JSON.stringify(status).includes(file))
      assert.equal((await call('registry',{kind:'block',query:'command_block'})).exact.studio,false)
      const args={kind:'palette',query:'spruce_log',color:side,face:'side',form:'log',preview:true,limit:1}
      const reply=await client.callTool({name:'mc_registry',arguments:args})
      const {matches,source}=reply.structuredContent
      assert.equal(source,'customizedSwatches')
      assert.deepEqual(matches,[['spruce_log',side,'wood','log','custom',4.51,0]])
      const pixels=rgb(Buffer.from(reply.content.find(v=>v.type==='image').data,'base64'),80,96)
      const chip=x=>[...pixels.subarray(3*(88*80+x),3*(88*80+x+1))]
      assert.deepEqual([chip(8),chip(32),chip(70)],[top,side,bottom])
      const endCap=await call('registry',{...args,face:'bottom',color:bottom,preview:false})
      assert.deepEqual(endCap.matches[0].slice(0,2),['spruce_log',bottom])
      const front=async axis=>{
        const {ref}=await call('model',{player,size:[7,5,1],summary:true,pieces:[
          {from:[0,0,0],to:[6,4,0],block:'stone'},
          {from:[2,1,0],to:[4,3,0],block:'spruce_log[axis='+axis+']'}]})
        const row=await call('survey',{player,ref,format:'materials'})
        assert.deepEqual(row.materials.bySource,{custom:{types:2,blocks:35}})
        const {render:{coverage:c}}=await call('view',{player,ref,mode:'camera',eye:[3.5,2.5,-4],
          focus:[3.5,2.5,.5],width:192,coverage:[[[2,1,0],[4,3,0]]],contrast:true,materials:2})
        assert.equal(c.materials.bySource.custom.firstHitPixels,c.surface)
        return c.areas[0]
      }
      const bark=await front('y'),end=await front('z')
      assert.equal(bark.pixels,end.pixels)
      assert.equal(bark.contrast.meanOklab100,0)
      assert(end.contrast.meanOklab100>20)
      return [bark.contrast.meanOklab100,end.contrast.meanOklab100]
    }finally{await client.close()}
  }finally{unlinkSync(file)}
}
