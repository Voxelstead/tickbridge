// Read back the entire bounding cuboid, including the negative space.
// Every cell must be known. Exports are create-only files fixed by the
// operator before the sessions. No plugin reads its own data into this map.
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {readSchematic,schematic} from '../../src/schematic.mjs'
import {work,write,read,sha,users,connect} from './mcp.mjs'
import {post,begin} from './lab.mjs'
import {data,volume,grid,Y,xyz,key,state} from './canvas.mjs'
import {compose,metrics} from './map.mjs'

const anchors=[['koi3','red','koi0'],['lime','sol','blue'],['koi2','yellow','koi1']]
const chunks=(start,count,n)=>Array.from({length:Math.ceil(count/n)},(_,i)=>[start+i*n,Math.min(n,count-i*n)])
function scan(origin,size){
  const [a,b,c]=origin,[w,h,d]=size
  const boxes=[]
  for(const [i,[z,D]]of chunks(c,d,61).entries())for(const [j,[x,W]]of chunks(a,w,61).entries()){
    const post=anchors[i][j]
    for(const [y,H]of chunks(b,h,17)){
      const name='t'+boxes.length
      boxes.push({post,origin:[x,y+Y,z],size:[W,H,D],name})
    }
  }
  return boxes
}
export function readAtlas(label='atlas'){
  const base=join(work,label)
  const {folder}=read(join(base,'files.local.json'))
  const report=read(join(base,'proof.json'))
  assert.equal(report.status,'pass')
  const cells=new Map()
  for(const t of report.tiles){
    if(!t.file)continue
    const bytes=readFileSync(join(folder,t.name+'.schem'))
    assert.equal(sha(bytes),t.file)
    const v=readSchematic(data,bytes)
    const [w,,d]=v.size,[x,y,z]=v.origin
    v.ids.forEach((id,i)=>{
      if(id)cells.set(key(x+i%w,y-Y+Math.floor(i/(w*d)),z+Math.floor(i/w)%d),id)
    })
  }
  assert.equal(cells.size,report.blocks)
  return cells
}
export async function collect(name='build',label='atlas'){
  assert(/^[a-z0-9_-]+$/i.test(name)&&/^[a-z0-9_-]+$/i.test(label))
  const {manifest}=read(join(work,name,'run.local.json'))
  const cfg=read(manifest)
  const base=join(work,label)
  mkdirSync(base,{recursive:true})
  const folder=mkdtempSync(join(base,'readback-'))
  write(join(base,'files.local.json'),{folder})
  const scene=compose(),entire=metrics(scene.cells)
  const boxes=scan(entire.origin,entire.size)
  assert.equal(boxes.reduce((s,b)=>s+volume(b.size),0),entire.volume)
  const audit={status:'partial',boxes:boxes.length,volume:entire.volume,known:0,blocks:0,differences:0,tiles:[]}
  const lab=await begin(label+'/owner',manifest)
  const clients=[]
  const checkpoint=()=>write(join(base,'proof.json'),audit)
  try{
    // Commands are a closed subset of fixture positions. Both readers use
    // fresh, non-overlapping aliases and the exact loopback lab marker.
    for(const [i,who]of users.slice(2,4).entries()){
      const list=boxes.slice(i*25,i*25+25)
      const aliases=Object.fromEntries(list.map(b=>[b.name,join(folder,b.name+'.schem')]))
      const file=join(folder,'reader'+i+'.local.json')
      const {auth,host,marker,version,port}=cfg
      const commands=[...new Set(list.map(b=>'/tbaf '+b.post))]
      assert(commands.every(cmd=>cfg.commands.includes(cmd)))
      write(file,{version,auth,host,port,marker,players:[who],commands,allow:[],schematics:{write:aliases}})
      const m=await connect(label+'/reader'+i,'--attach',file)
      clients.push(m)
      assert.equal(m.status.mode,'attach')
      await m.call('session',{op:'join',player:who})
      let prior
      for(const b of list){
        if(prior!==b.post){
          prior=b.post
          m.phase('station')
          const a=await m.call('act',post(b.post,who))
          assert.equal(a.effect.status,'observed')
        }
        m.phase('survey')
        const {origin,size}=b
        const seen=await m.call('survey',{origin,size,player:who,waitMs:4500,limit:1})
        const row={...b,known:seen.known,unknown:seen.unknown,states:seen.total}
        audit.known+=seen.known
        audit.tiles.push(row)
        if(seen.unknown){console.log('missing',row);checkpoint();continue}
        const before=grid(scene.cells,[origin[0],origin[1]-Y,origin[2]],size)
        if(seen.total===1&&seen.palette[0][0]==='air'){
          assert(before.ids.every(id=>id===0))
          row.air=true
        }else{
          m.phase('export')
          await m.call('schematic',{op:'save',player:who,ref:seen.ref,name:b.name,offset:origin})
          const bytes=readFileSync(aliases[b.name])
          row.file=sha(bytes)
          const actual=readSchematic(data,bytes)
          assert.deepEqual(actual.size,size)
          assert.deepEqual(actual.origin,origin)
          row.blocks=0;row.changed=0
          actual.ids.forEach((v,index)=>{
            if(v)row.blocks++
            if(v!==before.ids[index]){
              row.changed++
              row.first??=[index,state(before.ids[index]).key,state(v).key]
            }
          })
          audit.blocks+=row.blocks
          audit.differences+=row.changed
        }
        checkpoint()
      }
    }
    assert.equal(audit.known,entire.volume)
    assert.equal(audit.differences,0)
    assert.equal(audit.blocks,entire.blocks)
    audit.status='pass'
    checkpoint()
    const source=readAtlas(label)
    const result=schematic(data,grid(source,entire.origin,entire.size),[0,Y,0])
    writeFileSync(join(base,'Asterfall-26.3.schem'),result)
    audit.digest=sha(result)
    assert.equal(audit.digest,sha(readFileSync(join(work,'asterfall.schem'))))
    console.log('PASS',audit.known,'known,',audit.differences,'changed,',audit.blocks,'non-air,',audit.tiles.filter(b=>b.file).length,'files',audit.digest)
  }finally{
    checkpoint()
    for(const m of clients)await m.close()
    await lab.close()
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await collect(...process.argv.slice(2))
