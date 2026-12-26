// An operator-side compiler for the *existing* MCP surface. Each result
// meets all Studio limits. It grants no commands, observes no server memory,
// and only proposes geometry. All placement remains with mc_construct.
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {schematic} from '../../src/schematic.mjs'
import {data,state,xyz,key,grid,volume,bounds,mat,add,Y} from './canvas.mjs'
import {work,write,compact,sum,sha} from './mcp.mjs'
import {compose} from './map.mjs'

const labels=new Map()
function short(id){
  if(labels.has(id))return labels.get(id)
  const {name,props}=state(id),defaults=state(data.blocksByName[name].defaultState).props
  const p=Object.entries(props).filter(([k,v])=>v!==defaults[k]).map(([k,v])=>k+'='+v)
  const text=name+(p.length?'['+p.join(',')+']':'')
  assert.equal(mat(text),id)
  labels.set(id,text)
  return text
}

function tile(group,cells){
  const b=bounds([...cells.keys()].map(xyz))
  const states=new Set(cells.values()).size
  return {group,cells,...b,states,count:cells.size}
}
const fits=t=>t.count<=4096&&t.states<=96&&volume(t.size)<=65536&&Math.max(...t.size)<=64
function layers({cells,name}){
  const result=[],bands=new Map()
  for(const [k,id]of cells){
    const y=xyz(k)[1]
    if(!bands.has(y))bands.set(y,[])
    bands.get(y).push([k,id])
  }
  let prev
  for(const y of [...bands.keys()].sort((a,b)=>a-b)){
    const layer=bands.get(y)
    let t=tile(name,new Map([...(prev?.cells??[]),...layer]))
    if(!fits(t)){
      assert(prev)
      result.push(prev)
      t=tile(name,new Map(layer))
      assert(fits(t))
    }
    prev=t
  }
  if(prev)result.push(prev)
  assert.equal(sum(result,'count'),cells.size)
  return result
}

// Cover full solid rectangles once; an optional alternative sends one
// gradient per short heterogeneous span, without interpolating any states.
export function recipe(t,mode='boxes'){
  const {origin,size}=t,src=new Map(t.cells)
  const idx=[1,65536,256]
  const pieces=[]
  function at(k){return xyz(k).map((v,i)=>v-origin[i])}
  for(const k of [...src.keys()].sort((a,b)=>a-b)){
    if(!src.has(k))continue
    const id=src.get(k)
    const from=at(k)
    let best=[k],result={from,block:short(id)}
    for(let i=0;i<3;i++){
      const delta=idx[i],keys=[]
      while(keys.length<32&&src.has(k+keys.length*delta))keys.push(k+keys.length*delta)
      if(mode==='ribbons'&&keys.length>best.length&&keys.length>1){
        const values=keys.map(pos=>short(src.get(pos)))
        best=keys
        result={from,to:at(keys.at(-1)),...(values.every(v=>v===values[0])?
          {block:values[0]}:{axis:'xyz'[i],block:values})}
      }
      const filled=[k]
      for(const stride of [delta,idx[(i+1)%3],idx[(i+2)%3]]){
        const width=filled.length
        let n=1
        while(n<64){
          let match=true
          for(let j=0;j<width;j++)if(src.get(filled[j]+n*stride)!==id){match=false;break}
          if(!match)break
          for(let j=0;j<width;j++)filled.push(filled[j]+n*stride)
          n++
        }
      }
      if(filled.length>best.length||filled.length===best.length&&result.axis){
        best=filled
        result={from,to:at(filled.at(-1)),block:short(id)}
      }
    }
    for(const pos of best)assert(src.delete(pos))
    pieces.push(result)
  }
  assert.equal(src.size,0)
  return pieces
}

export function slices(pieces){
  const groups=[]
  let bytes=0,current=[]
  for(const p of pieces){
    const size=compact(p)+1
    if(bytes+size>15500||current.length===128){groups.push(current);current=[];bytes=0}
    current.push(p);bytes+=size
  }
  if(current.length)groups.push(current)
  return groups
}
export function generate(folder,parts=compose().parts){
  mkdirSync(folder,{recursive:true})
  const tiles=parts.flatMap(layers)
  const read={},meta=[]
  for(const [i,t] of tiles.entries()){
    const name=t.name=t.group+'_'+String(i).padStart(2,'0')
    const g=grid(t.cells,t.origin,t.size)
    const file=read[name]=join(folder,name+'.schem')
    const dataBytes=schematic(data,g,[0,0,0])
    writeFileSync(file,dataBytes)
    const {cells,...summary}=t
    meta.push({...summary,bytes:dataBytes.length,sha:sha(dataBytes)})
    t.absolute=g.origin
  }
  write(join(folder,'tiles.json'),meta)
  return {tiles,read,meta}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {tiles,meta}=generate(join(work,'tiles'))
  for(const [i,t] of tiles.entries()){
    for(const style of ['boxes','ribbons']){
      const p=recipe(t,style),batches=slices(p)
      meta[i][style]={pieces:p.length,bytes:compact(p),batches:batches.length}
    }
  }
  const tally={files:tiles.length,volume:tiles.reduce((v,t)=>v+volume(t.size),0),targets:sum(meta,'count'),fileBytes:sum(meta,'bytes')}
  for(const style of ['boxes','ribbons']){
    const rows=meta.map(t=>t[style])
    tally[style]={pieces:sum(rows,'pieces'),batches:sum(rows,'batches'),bytes:sum(rows,'bytes')}
  }
  write(join(work,'costs.json'),{tally,meta})
  console.log(tally)
  console.table(meta.filter(t=>['red','sol','koi0'].includes(t.group)).map(t=>[t.name,t.size.join('x'),t.count,t.states,t.boxes.batches,t.ribbons.batches]))
}
