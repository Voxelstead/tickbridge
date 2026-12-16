import { gzipSync,gunzipSync } from 'node:zlib'
import { readFileSync,statSync } from 'node:fs'
import nbt from 'prismarine-nbt'
import { checkBounds,compile,design } from './model.mjs'
import { stateOf,parseState } from './materials.mjs'
import { requireThat } from './core.mjs'
import { modelGrid,voxels } from './terrain.mjs'

// Sponge v3 uses an unnamed outer compound and x-fastest, z-next, y-last
// VarInts. Only block geometry crosses this boundary. No entity or tile data.
export function schematic(data,g,anchor=g.origin){
  requireThat(!g.ids.includes(-1),'INCOMPLETE_SOURCE')
  const [width,height,length]=g.size
  const indices=new Map([['minecraft:air',0]]),bytes=[]
  for(const id of g.ids){
    const state=stateOf(data,id)
    const key=state&&!state.air?'minecraft:'+state.key:'minecraft:air'
    if(!indices.has(key))indices.set(key,indices.size)
    let n=indices.get(key)
    while(n>=128){bytes.push((n&127)-128);n>>>=7}
    bytes.push(n)
  }
  const palette=Object.fromEntries([...indices].map(([key,index])=>[key,nbt.int(index)]))
  const root=nbt.comp({Schematic:nbt.comp({
    Version:nbt.int(3),DataVersion:nbt.int(data.version.dataVersion),
    Width:nbt.short(width),Height:nbt.short(height),Length:nbt.short(length),
    Offset:nbt.intArray(g.origin.map((x,i)=>x-anchor[i])),
    Blocks:nbt.comp({Palette:nbt.comp(palette),Data:nbt.byteArray(bytes)})
  })})
  return gzipSync(nbt.writeUncompressed(root))
}

// Only an operator-selected file is read. Refuse silent version conversion,
// unsupported world metadata and ambiguous or truncated palette indices.
export function readSchematic(data,bytes){
  requireThat(bytes.length<=4194304,'FILE_LIMIT')
  const raw=gunzipSync(bytes,{maxOutputLength:8388608})
  const obj=nbt.simplify(nbt.parseUncompressed(raw)).Schematic
  requireThat(obj?.Version===3&&obj.Blocks,'SPONGE_V3_REQUIRED')
  requireThat(obj.DataVersion===data.version.dataVersion,'DATA_VERSION_MISMATCH')
  requireThat(!obj.Entities?.length&&!obj.Blocks.BlockEntities?.length&&!obj.Biomes,'UNSUPPORTED_SCHEMATIC_DATA')
  const size=[obj.Width,obj.Height,obj.Length],origin=obj.Offset??[0,0,0]
  requireThat(size.every(v=>Number.isSafeInteger(v)&&v>0)&&origin.length===3&&
    origin.every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=2048),'INVALID_BOUNDS')
  checkBounds({size,origin})
  const palette=new Map()
  for(const [text,n] of Object.entries(obj.Blocks.Palette)){
    requireThat(!palette.has(n)&&Number.isSafeInteger(n)&&n>=0&&n<=65536,'INVALID_PALETTE')
    palette.set(n,parseState(data,text).id)
  }
  const stream=obj.Blocks.Data,ids=new Int32Array(size.reduce((a,b)=>a*b))
  let cursor=0
  for(let i=0;i<ids.length;i++){
    let value=0,shift=0,octet
    do{
      requireThat(cursor<stream.length&&shift<=14,'INVALID_VARINT')
      octet=stream[cursor++]&255
      value|=(octet&127)<<shift
      shift+=7
    }while(octet&128)
    requireThat(palette.has(value),'UNKNOWN_PALETTE_INDEX')
    ids[i]=palette.get(value)
  }
  requireThat(cursor===stream.length,'TRAILING_DATA')
  return {size,origin,ids,kind:'model'}
}

export function readDesign(data,path){
  requireThat(statSync(path).size<=4194304,'FILE_LIMIT')
  const bytes=readFileSync(path)
  if(path.endsWith('.schem'))return readSchematic(data,bytes)
  const spec=design.parse(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')))
  return modelGrid(compile(data,{spec,at:[0,0,0]}))
}

export function localCopy(data,g){
  const cells=Array.from(voxels(data,g))
  requireThat(cells.length>0&&cells.length<=16384,'MODEL_LIMIT')
  return cells
}
