// Developer-only geometry validation. Build two generators of D4 for each
// block, deduplicate identical state permutations across materials. Unsupported
// transforms stay explicit, even when the state happens to be reversible.
import assert from 'node:assert/strict'
import {stateOf,orient} from '../src/materials.mjs'

export function transformBox([x,y,z,X,Y,Z],i,unit=1){
  if(i>=4)[x,X]=[unit-X,unit-x]
  for(let n=0;n<i%4;n++)[x,X,z,Z]=[unit-Z,unit-z,x,X]
  return [x,y,z,X,Y,Z]
}

// Equivalent covers may have different box decompositions (e.g. stairs).
// Compare the occupied open intervals induced by *both* sets of faces.
export function sameSolid(a,b){
  if(a.length===b.length&&a.every((box,i)=>box.every((v,k)=>v===b[i][k])))return true
  const samples=[0,1,2].map(i=>{
    const faces=[...new Set([...a,...b].flatMap(box=>[box[i],box[i+3]]))].sort((a,b)=>a-b)
    return faces.slice(1).map((v,i)=>(v+faces[i])/2)
  })
  const hit=(boxes,x,y,z)=>boxes.some(([l,f,n,r,c,s])=>l<x&&x<r&&f<y&&y<c&&n<z&&z<s)
  for(const x of samples[0])for(const y of samples[1])for(const z of samples[2])
    if(hit(a,x,y,z)!==hit(b,x,y,z))return false
  return true
}

export function compact(indices){
  return indices.every(i=>i===indices[0])?indices.slice(0,1):indices
}

function dictionary(){
  const entries=[],map=new Map()
  function intern(value){
    const key=JSON.stringify(value)
    if(!map.has(key))map.set(key,entries.push(value))
    return map.get(key)
  }
  return {entries,intern}
}

export function shapesFor(data){
  const shapes=dictionary(),symmetry=dictionary(),tested=new Map()
  // Zero is unknown. A known empty collision shape is distinct.
  function encode(parts){
    return parts===null?0:shapes.intern(parts)
  }
  function transformedShape(from,to,op){
    const key=from+':'+to+':'+op
    if(!tested.has(key)){
      const a=shapes.entries[from-1],b=shapes.entries[to-1]
      tested.set(key,!!a&&!!b&&sameSolid(a.map(box=>transformBox(box,op,32)),b))
    }
    return tested.get(key)
  }
  function generate(name,states,probe,studio){
    const motion=probe.motion.map(encode),pick=probe.shapes.map(encode)
    const tables=turns=>[compact(motion),turns,pick.every((v,i)=>v===motion[i])?[]:compact(pick)]
    const block=data.blocksByName[name],start=states[0].id
    const skip=symmetry.intern([[0,0,1]])
    if((!studio&&name!=='air')||!block||block.minStateId!==start||block.maxStateId!==states.at(-1).id)
      return tables(skip)
    const permutations=states.map(({id,properties},idx)=>{
      const s=stateOf(data,id)
      assert.equal(s.name,name)
      assert.deepEqual(s.props,properties??{},name+' wire state '+id)
      if(!s.allowed&&!s.air)return
      const orbit=[]
      let valid=1 // Identity never needs a shape proof.
      for(let i=0;i<8;i++){
        const next=orient(data,s,i%4,i>=4)
        assert.equal(next.name,name)
        const offset=next.id-start
        orbit.push(offset)
        if(transformedShape(motion[idx],motion[offset],i)&&
          ((!pick[idx]&&!pick[offset])||transformedShape(pick[idx],pick[offset],i)))valid|=1<<i
      }
      return {orbit,valid}
    })
    // Two permutations suffice to construct any image of the state.
    // Test the requested operation on the *original* state. Intermediate
    // permutations need not be physically representable on their own.
    const turns=permutations.map((entry,idx)=>{
      if(!entry||entry.orbit.some(j=>!permutations[j]))return [0,0,1]
      const {orbit,valid}=entry
      assert.equal(orbit[0],idx)
      for(const [op,next] of orbit.entries()){
        const image=permutations[next]
        assert.equal(image.orbit[1],orbit[(op&4)+((op+1)&3)],name)
        assert.equal(image.orbit[4],orbit[((op^4)&4)+((4-op)&3)],name)
        const inverse=op>=4?op:(4-op)%4
        assert.equal((valid>>op)&1,(image.valid>>inverse)&1,name)
      }
      return [orbit[1],orbit[4],valid]
    })
    if(turns.every(([r,m,v],i)=>r===i&&m===i&&v===255))return tables(0)
    if(turns.every(([,,v])=>v===1))return tables(skip)
    return tables(symmetry.intern(turns))
  }
  return {generate,encode,shapes:shapes.entries,transforms:symmetry.entries}
}
