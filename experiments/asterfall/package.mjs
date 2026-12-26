// Make a portable artifact only from a successfully tested standalone jar
// and an independently re-read schematic. No recursive project packaging.
import assert from 'node:assert/strict'
import {join,dirname} from 'node:path'
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,copyFileSync} from 'node:fs'
import {work,dir,sha,read} from './mcp.mjs'
const [install='solo4',source='atlas5',cover='atlas5',support='support4',updates='updates4']=process.argv.slice(2)
for(const name of [install,source,cover,support,updates])assert(/^[a-z0-9_-]+$/i.test(name))
const out=join(dir,'dist'),stage=mkdtempSync(join(work,'pack-'))
const check=read(join(work,install,'audit.json')),geometry=read(join(work,'geometry-play.json'))
const scan=read(join(work,support,'audit.json')),test=read(join(work,updates,'audit.json'))
assert(scan.ok&&scan.checked===geometry.blocks&&scan.different===0&&scan.unsupported===0)
assert(test.ok&&test.changes===0&&test.samples.length===2)
assert.equal(scan.blueprint,geometry.sha)
assert.equal(test.blueprint,geometry.sha)
const proof=read(join(work,source,'proof.json'))
assert.equal(proof.status,'pass')
assert.equal(proof.digest,geometry.schematic)
assert.equal(proof.blocks,82088)
assert.equal(proof.known,2588119)
assert.equal(proof.differences,0)
assert.equal(proof.digest,read(join(work,cover,'proof.json')).digest)
assert.equal(check.boots.length,3)
const [guard,...boots]=check.boots
assert(guard.guard&&!guard.ready&&guard.exit===0)
assert(boots.every(t=>t.ready&&t.clean&&t.errors===0&&t.started&&t.result&&t.exit===0))
const jar=(cwd,...args)=>execFileSync(join(process.env.JAVA_HOME,'bin',process.platform==='win32'?'jar.exe':'jar'),args,{cwd,windowsHide:true,encoding:'utf8'})
const list=file=>jar(stage,'--list','--file',file).trim().split(/\r?\n/).filter(v=>!v.endsWith('/')).sort()
const binary=join(work,'Asterfall.jar')
const classes=list(binary)
assert(classes.every(s=>['plugin.yml','arena.af','META-INF/MANIFEST.MF'].includes(s)||/^aster\/(Asterfall|Rules|Arena|Signals|Blueprint|Market)(\$\w+)?\.class$/.test(s)))
for(const entry of ['arena.af','plugin.yml','aster/Asterfall.class'])assert(classes.includes(entry))
const review=mkdtempSync(join(work,'jar-check-'))
jar(review,'--extract','--file',binary,'arena.af','plugin.yml')
assert.equal(sha(readFileSync(join(review,'arena.af'))),geometry.sha)
assert.equal(sha(readFileSync(join(review,'plugin.yml'))),sha(readFileSync(join(dir,'game','plugin.yml'))))
const schematic='Asterfall-26.3.schem'
const entries=[
  ['SPIELEN.md',join(dir,'SPIELEN.md')],
  ['plugins/Asterfall.jar',binary,check.jar],
  ['plugins/Asterfall/config.yml',join(dir,'game','config.yml'),check.config],
  [schematic,join(work,source,schematic),proof.digest]
]
mkdirSync(out,{recursive:true})
const manifest=[]
for(const [name,file,pin] of entries){
  const payload=readFileSync(file),digest=sha(payload)
  if(pin)assert.equal(pin,digest,name)
  manifest.push(digest+'  '+name)
  mkdirSync(dirname(join(stage,name)),{recursive:true})
  writeFileSync(join(stage,name),payload,{flag:'wx'})
}
const checks='SHA256SUMS.txt'
writeFileSync(join(stage,checks),manifest.join('\n')+'\n',{flag:'wx'})
const names=[checks,...entries.map(e=>e[0])].sort()
const file=join(work,'Asterfall-Spielpaket.zip')
jar(stage,'--create','--file',file,'--no-manifest','--date=2026-01-01T00:00:00Z',...names)
assert.deepEqual(list(file),names)
const verify=mkdtempSync(join(work,'pack-check-'))
jar(verify,'--extract','--file',file)
for(const name of names)assert.equal(sha(readFileSync(join(stage,name))),sha(readFileSync(join(verify,name))))
const files={'Asterfall-Spielpaket.zip':file,[schematic]:join(stage,schematic),'Asterfall.png':join(work,cover,'views','hero.png')}
for(const [name,src] of Object.entries(files)){
  copyFileSync(src,join(out,name))
  const packed=readFileSync(join(out,name))
  assert.equal(sha(packed),sha(readFileSync(src)))
  console.log(sha(packed),packed.length,name)
}
