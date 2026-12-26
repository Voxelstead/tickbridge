// Differential check of all bundled registries. Compare every state by
// coordinates, not by shape index (interning order may change).
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,realpathSync} from 'node:fs'
import {join,dirname,relative,resolve} from 'node:path'
import {inflateSync} from 'node:zlib'
import {execFileSync} from 'node:child_process'
import {root} from '../../../src/config.mjs'
import {work,write} from '../mcp.mjs'
const [folder,name='shape-diff']=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(folder)&&/^[a-z0-9_-]+$/i.test(name))
const trial=realpathSync(join(work,folder))
assert.equal(dirname(trial),realpathSync(work))
const left=join(root,'native','data')
const right=join(trial,'native','data')
assert.equal(realpathSync(right),resolve(trial,'native','data'))
if(process.argv.includes('--generate')){
  // The generator imports the checkout's pinned readers. Only its output
  // directory belongs to the trial. Refuse an unpatched generator.
  const source=join(trial,'tools','native-data.mjs')
  const generator=readFileSync(source,'utf8')
  assert(generator.includes("const dir=join(import.meta.dirname,'..','native','data')"))
  assert(generator.includes('shape_scale:32'))
  const here=join(trial,'tools')
  const prefix=relative(here,join(root,'src')).replaceAll('\\','/')+'/'
  const local=join(here,'local.mjs')
  writeFileSync(local,generator.replaceAll('../src/',prefix))
  for(const arg of [[],['--check']])
    execFileSync(process.execPath,[local,...arg],{stdio:['ignore','ignore','inherit'],windowsHide:true})
}
const releases=dir=>readFileSync(join(dir,'releases.rs'),'utf8').replaceAll('\r\n','\n')
assert.equal(releases(left),releases(right))
const index=[...releases(left).matchAll(/include_bytes!\("([^"]+\.zlib)"\)/g)].map(v=>v[1])
const report={versions:index.length,tables:new Set(index).size,bytesOld:0,bytesNew:0,totalStates:0,newStates:0,retained:0,detail:[]}
const shape=(db,b,j)=>db.shapes[(b[9][b[9].length===1?0:j]??0)-1]??null
for(const file of new Set(index)){
  const a=readFileSync(join(left,file)),b=readFileSync(join(right,file))
  report.bytesOld+=a.length;report.bytesNew+=b.length
  const old=JSON.parse(inflateSync(a)),test=JSON.parse(inflateSync(b))
  assert.equal(test.shape_scale,32)
  for(const [k,v] of Object.entries(old))if(k!=='blocks'&&k!=='shapes')assert.deepEqual(test[k],v)
  assert.equal(old.blocks.length,test.blocks.length)
  const ticket={table:file,states:old.states,newStates:0,names:{}}
  for(const [i,x] of old.blocks.entries()){
    const y=test.blocks[i]
    assert.deepEqual(x.filter((_,k)=>k!==9),y.filter((_,k)=>k!==9))
    const count=(old.blocks[i+1]?.[1]??old.states)-x[1]
    for(let n=0;n<count;n++){
      const before=shape(old,x,n),after=shape(test,y,n)
      if(before){
        assert.deepEqual(after,before.map(box=>box.map(v=>v*2)),x[0])
        report.retained++
      }else if(after){
        assert(after.flat().some(p=>p%2===1),x[0])
        ticket.names[x[0]]=(ticket.names[x[0]]??0)+1
        ticket.newStates++
      }
    }
  }
  report.detail.push(ticket)
  report.totalStates+=ticket.states
  report.newStates+=ticket.newStates
}
assert.equal(report.detail.find(d=>d.table==='777.zlib').names.iron_chain,6)
write(join(work,name+'.json'),report)
console.log({...report,detail:report.detail.find(t=>t.table==='777.zlib')})
