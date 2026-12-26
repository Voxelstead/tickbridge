// Isolate camera coverage from surface shading. Use only mc_view PNGs of
// verified cells at the same lens. No need to modify the native renderer.
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {root} from '../../../src/config.mjs'
import {schematic} from '../../../src/schematic.mjs'
import {work,player,offline,read,sha,write,totals} from '../mcp.mjs'
import {data,grid,Y} from '../canvas.mjs'
import {readAtlas} from '../atlas.mjs'
import {pixels} from './rgb.mjs'
import {png} from './render.mjs'

const [label='atlas',walk='walk',name='fusion']=process.argv.slice(2)
for(const v of [label,walk,name])assert(/^[a-z0-9_-]+$/i.test(v))
const W=512,H=288,SKY=0xe2eaf0
const home=join(work,label),out=join(work,name)
mkdirSync(out,{recursive:true})
const scene=readAtlas(label)
const {folder}=read(join(home,'files.local.json'))
const audit=read(join(home,'proof.json'))
assert.equal(audit.status,'pass')
const {origin,size,pose,unknown}=read(join(work,walk,'audit.json')).views.find(e=>e.id==='gate')
assert.equal(unknown,0)
const eye=[pose[0],pose[1]+1.62,pose[2]]
const cam={player,eye,focus:[eye[0],eye[1],0],width:W,mode:'camera',fov:82,pick:[.5,.5]}
const file=join(out,'bounded.schem')
writeFileSync(file,schematic(data,grid(scene,[origin[0],origin[1]-Y,origin[2]],size),[0,0,0]))

// Exact for this camera renderer and palette only. If the empty colour
// could be a face colour, refuse to composite. Unknown was already rejected.
const {blocks}=JSON.parse(inflateSync(readFileSync(join(root,'native','data','777.zlib'))))
assert.equal(blocks[0][0],'air')
for(const [,,,rgb] of blocks)for(const factor of [.58,.72,.88,1.08]){
  const shade=rgb.reduce((s,n)=>s*256+Math.min(255,Math.trunc(Math.fround(n*Math.fround(factor)))),0)
  assert.notEqual(shade,SKY)
}

// For an axis-aligned lattice a ray is monotonic on all three tile indices.
// Distance from the eye tile in grid steps strictly increases at each crossing.
const axes=[0,1,2].map(axis=>[...new Set(audit.tiles.map(t=>t.origin[axis]))].sort((a,b)=>a-b))
const rank=(t)=>axes.reduce((s,v,i)=>s+Math.abs(v.indexOf(t.origin[i])-v.findLastIndex(x=>x<=eye[i])),0)
const tiles=audit.tiles.filter(t=>t.file).sort((a,b)=>rank(a)-rank(b))
const channels=[]
const merged=Buffer.alloc(W*H*3)
for(let i=0;i<merged.length;i+=3)merged.writeUIntBE(SKY,i,3)
const contributions=[]
let centre=null,crop
const calls=[]
for(let j=0;j<tiles.length;j+=25){
  const batch=tiles.slice(j,j+25)
  const inputs=Object.fromEntries(batch.map(t=>[t.name,join(folder,t.name+'.schem')]))
  if(!j)Object.assign(inputs,{bounded:file,entire:join(home,'Asterfall-26.3.schem')})
  const m=await offline(name+'/reader'+j,{read:inputs})
  const one=async(alias,origin)=>{
    const {ref,offset}=await m.call('schematic',{op:'load',player,name:alias})
    assert.deepEqual(offset,origin)
    const v=await m.call('view',{...cam,ref},{image:alias})
    return {image:pixels(join(m.out,alias+'.png')),hit:v.render.probe.hit}
  }
  try{
    if(!j){
      m.phase('control')
      crop=await one('bounded',origin)
      assert(crop.image.equals(pixels(join(work,walk,'gate.png'))),'camera cannot be compared')
      assert.equal(crop.hit,null)
      await m.call('schematic',{op:'load',name:'entire',player},{expect:'INVALID_SCHEMATIC'})
    }
    m.phase('compose')
    for(const t of batch){
      assert.equal(sha(readFileSync(inputs[t.name])),t.file)
      const {image,hit}=await one(t.name,t.origin)
      if(!centre&&hit)centre=hit
      let extra=0
      for(let i=0;i<merged.length;i+=3)if(merged.readUIntBE(i,3)===SKY&&image.readUIntBE(i,3)!==SKY){
        merged.writeUIntBE(image.readUIntBE(i,3),i,3);extra++
      }
      if(extra)contributions.push([t.name,rank(t),extra])
    }
  }finally{
    await m.close()
    calls.push(...m.rows.filter(r=>r.phase==='compose'))
    channels.push(m.meta.executable)
  }
}
let retained=0,added=0,different=0,empty=0
const mask=Buffer.alloc(W*H*3)
for(let i=0;i<merged.length;i+=3){
  const was=crop.image.readUIntBE(i,3),now=merged.readUIntBE(i,3)
  if(was===SKY){
    if(now!==SKY)added++
    else empty++
  }else if(was===now)retained++
  else different++
  mask.writeUIntBE(was===SKY?now===SKY?0x17232e:0xfcb94c:was===now?0x436d74:0xb42345,i,3)
}
assert.equal(different,0)
assert(centre&&added>0)
const report={eye,fov:cam.fov,pixels:W*H,channels,tiles:tiles.length,contributions,baseline:crop.hit,centre,
  retained,added,different,empty,identicalControl:true,totals:totals(calls)}
write(join(out,'audit.json'),report)
writeFileSync(join(out,'joined.rgb'),merged)
writeFileSync(join(out,'joined.png'),png(W,H,merged))
writeFileSync(join(out,'mask.png'),png(W,H,mask))
console.log(JSON.stringify(report))
