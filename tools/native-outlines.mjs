// Developer-only. Probe the same version as the canonical server reports.
// Resolve the classpath exclusively from a hash-checked bundle, never from
// process CLASSPATH or arbitrary jars found in a shared working directory.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {delimiter,dirname,join} from 'node:path'
import {artifact,binary,digest,java,requireEula,vanillaBundle} from '../src/fixtures.mjs'
import {root} from '../src/config.mjs'
import {sha} from '../src/core.mjs'

const source=join(root,'tools','OutlineProbe.java')
const tag=version=>[artifact('vanilla',version).sha256,sha(readFileSync(source,'utf8').replaceAll('\r\n','\n'))].join(' ')

export async function collect(version,protocol,base){
  requireEula(process.env.TICKBRIDGE_EULA_FILE)
  const pin=artifact('vanilla',version)
  const jar=await binary('vanilla-'+version+'.jar',pin)
  const jdk=java(25).path
  await vanillaBundle(jdk,jar,pin)
  const dir=mkdtempSync(join(base,'outlines-'))
  try{
    const run=(cmd,args)=>{
      const r=spawnSync(cmd,args,{cwd:dir,windowsHide:true,encoding:'utf8',timeout:120000})
      assert.equal(r.status,0,version+' '+(r.error??(r.stderr+'\n'+r.stdout).slice(-1800)))
    }
    run(join(dirname(jdk),'jar'+(process.platform==='win32'?'.exe':'')),
      ['xf',jar,'META-INF/versions.list','META-INF/libraries.list'])
    const paths=[]
    for(const kind of ['versions','libraries']){
      const rows=readFileSync(join(dir,'META-INF',kind+'.list'),'utf8').trim().split(/\r?\n/)
      for(const row of rows){
        const [hash,,suffix]=row.split('\t')
        assert(/^[a-zA-Z0-9_./+-]+\.jar$/.test(suffix)&&!suffix.includes('..'))
        const path=join(root,'runtime','bundles',pin.sha256,kind,suffix)
        assert.equal(digest(path),hash)
        paths.push(path)
      }
    }
    const report=JSON.parse(readFileSync(join(base,'generated','reports','blocks.json')))
    const n=Object.values(report).reduce((a,v)=>a+v.states.length,0)
    const temp=join(dir,'out.tsv')
    run(jdk,['-XX:ActiveProcessorCount=2','-Xmx768M','--class-path',paths.join(delimiter),
      source,version,String(protocol),String(n),temp])
    const data=readFileSync(temp,'utf8')
    assert.equal(data.trimEnd().split('\n').length,n)
    writeFileSync(join(base,'outlines.tsv'),tag(version)+' '+sha(data)+'\n'+data)
    console.log('outlines',version,n)
  }finally{rmSync(dir,{recursive:true,force:true})}
}

function boxes(text){
  if(text==='?')return null
  if(text==='')return []
  const a=text.split(' ').map(Number)
  assert(a.length%6===0&&a.length<=96)
  const parts=[]
  for(let i=0;i<a.length;i+=6)parts.push(a.slice(i,i+6))
  return parts
}

export function outlines(version,base){
  const file=readFileSync(join(base,'outlines.tsv'),'utf8')
  const cut=file.indexOf('\n'),data=file.slice(cut+1)
  assert.equal(file.slice(0,cut),tag(version)+' '+sha(data),'regenerate outlines for '+version)
  assert(data.endsWith('\n'))
  const rows=data.slice(0,-1).split('\n')
  return (name,states)=>{
    let friction,speed,bounce
    const shapes=[],motion=[],features=[],occlusion=[],medium=[]
    for(const {id,properties} of states){
      const [n,label,pick,solid,f,s,bits,shade,r,m]=rows[id].split('\t')
      const [,type,props]=label.match(/^Block\{minecraft:([^}]+)\}(?:\[(.+)\])?$/)
      assert.equal(+n,id)
      assert.equal(type,name)
      assert.deepEqual(props?Object.fromEntries(props.split(',').map(p=>p.split('='))):{},properties??{})
      assert(Number.isFinite(+f)&&Number.isFinite(+s))
      assert.equal(friction??=+f,+f)
      assert.equal(speed??=+s,+s)
      // Before 26.2 landing behavior is implemented in block methods.
      const factor=r!==''?+r:name==='slime_block'?1:name.endsWith('_bed') ? .66 : 0
      assert(Number.isFinite(factor)&&factor>=0&&factor<=1)
      assert.equal(bounce??=factor,factor)
      shapes.push(boxes(pick))
      motion.push(boxes(solid))
      assert(Number.isInteger(+bits)&&+bits>=0&&+bits<2**32)
      features.push(+bits)
      assert(/^\d+$/.test(m)&&+m<48&&((+m)&7)<=4)
      medium.push(+m)
      occlusion.push(boxes(shade))
    }
    return {shapes,motion,friction,speed,features,occlusion,bounce,medium}
  }
}
