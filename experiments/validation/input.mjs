// Build fixed inputs from the published recipes. No server, original worlds,
// dist archives or study binaries are necessary. Never replace a prior arch.
import assert from 'node:assert/strict'
import {gunzipSync} from 'node:zlib'
import nbt from 'prismarine-nbt'
import {parseState} from '../../src/materials.mjs'
import {constants,copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {basename,join,relative} from 'node:path'
import {root} from '../../src/config.mjs'
import {readSchematic,schematic} from '../../src/schematic.mjs'
import {dir,offline,player,read,sha,work} from '../asterfall/mcp.mjs'
import {data,grid,Y} from '../asterfall/canvas.mjs'
import {arch} from '../asterfall/arch.mjs'
import {compose,encodeMap,metrics} from '../asterfall/map.mjs'

export const study=read(join(dir,'evidence','study.json'))
export const origin=[-90,67,-90]
export const blueprintHash='210d3a693bd163ad24563d334053e528f8471e08c7c844fa7bbe913579e87dba'
const variants={first:[true,false,'atlas1'],review:[false,false,'atlas2'],play:[false,true,'atlas5']}

export async function inputs(name,labels=['play']){
  mkdirSync(work,{recursive:true})
  const out=mkdtempSync(join(work,name+'-'))
  console.log(relative(root,out))
  const gate=join(out,'gate.schem')
  const client=await offline(basename(out)+'-gate',{write:{gate}})
  try{
    const plan=await client.call('model',{player,...arch()})
    assert.equal(plan.plan.targeted,311)
    await client.call('schematic',{op:'save',name:'gate',player,ref:plan.ref,offset:[-7,0,-3]})
  }finally{await client.close()}
  // The study composer reads exactly this filename. Re-use an identical
  // geometry even when compressed bytes differ across builds.
  const source=join(work,'arch.schem')
  const decode=f=>readSchematic(data,readFileSync(f))
  if(!existsSync(source))copyFileSync(gate,source,constants.COPYFILE_EXCL)
  assert.deepEqual(decode(gate),decode(source),'Use a fresh work directory or the original arch')
  const files={},parts={},cells={}
  for(const label of labels){
    const [a,c,id]=variants[label]
    const map=compose(a,c)
    const b=metrics(map.cells)
    const bytes=schematic(data,grid(map.cells,b.origin,b.size),[0,Y,0])
    assert.equal(sha(bytes),study.readback[id].digest,label)
    files[label]=join(out,label+'.schem')
    parts[label]=map.parts
    cells[label]=map.cells
    writeFileSync(files[label],bytes,{flag:'wx'})
    if(label===labels.at(-1)){
      const arena=encodeMap(map.cells)
      if(c)assert.equal(sha(bytes),blueprintHash)
      assert.equal(sha(arena),c?study.arena.playable.sha:study.arena.sha)
      writeFileSync(join(out,'arena.af'),arena,{flag:'wx'})
    }
  }
  return {out,files,parts,cells}
}

// Decode the native export with an independent NBT parser and the JS
// edition's state resolver. Compare XZY cells, not gzip stream choices.
export function checkExport(file,cells){
  const packed=readFileSync(file)
  const raw=gunzipSync(packed,{maxOutputLength:16<<20})
  const obj=nbt.simplify(nbt.parseUncompressed(raw)).Schematic
  const size=[obj.Width,obj.Height,obj.Length]
  const offset=origin.map((v,k)=>k===1?v-Y:v)
  assert.deepEqual(size,[181,79,181])
  assert.deepEqual(obj.Offset,offset)
  assert.equal(obj.DataVersion,data.version.dataVersion)
  assert.equal(obj.Version,3)
  const palette=new Map(Object.entries(obj.Blocks.Palette).map(([v,i])=>[i,parseState(data,v).id]))
  const expected=grid(cells,offset,size).ids
  const stream=obj.Blocks.Data
  let cursor=0
  for(const [i,state] of expected.entries()){
    let key=0,shift=0,octet
    do{
      if(cursor>=stream.length||shift>14)assert.fail('malformed exported palette stream')
      octet=stream[cursor++]&255
      key|=(octet&127)<<shift
      shift+=7
    }while(octet&128)
    if(palette.get(key)!==state)assert.fail('export mismatch at XZY index '+i)
  }
  assert.equal(cursor,stream.length)
  return {states:palette.size,bytes:packed.length,cells:expected.length}
}
