import {join} from 'node:path'
import assert from 'node:assert/strict'
import {read,work} from '../mcp.mjs'
import {rotate,wool,lane} from '../lanes.mjs'
import {readAtlas} from '../atlas.mjs'
import {key,state,Y} from '../canvas.mjs'
import {scene} from './scene.mjs'

export function pack(label,previous,game,review){
  for(const name of [label,previous,game,review])assert(/^[a-z0-9_-]+$/i.test(name))
  const {origin,size,palette,ids}=scene(label)
  const old=readAtlas(previous),designed=readAtlas(review)
  const replay=read(join(work,game,'audit.json'))
  const proof=read(join(work,label,'proof.json'))
  assert.equal(replay.placed,200)
  assert.equal(palette.length,208)
  assert.equal(proof.differences,0)
  const [w,,d]=size
  const body=[],history={},repairs={},bridges=[]
  for(const [index,id] of ids.entries())if(id!==0){
    const x=index%w,z=Math.floor(index/w)%d,y=Math.floor(index/(w*d))
    const addr=key(x+origin[0],y+origin[1],z+origin[2])
    const before=old.get(addr)??0
    const draft=designed.get(addr)
    assert(draft)
    if(draft!==before)history[body.length/4]=state(before).key
    if(palette[id].id!==draft){
      assert.equal(draft,before)
      repairs[body.length/4]=state(draft).key
    }
    designed.delete(addr)
    old.delete(addr)
    body.push(x,y,z,id)
  }
  assert.equal(old.size,0)
  assert.equal(designed.size,0)
  assert.equal(Object.keys(repairs).length,44)
  assert.equal(Object.keys(history).length,3051)
  assert.equal(body.length,82088*4)
  const seen=new Set()
  for(let t=1;t<=26;t+=2){
    const turn=read(join(work,game,'bridges-'+t+'.json'))
    const n=t===25?4:8
    assert.equal(turn.completed,3*n)
    assert(turn.steps.every(s=>(typeof s==='string'?s:s.effect.status)==='serverObserved'))
    for(let k=t;k<=t+1;k++)for(let i=8-n;i<8;i++){
      const [x,z]=rotate(i,lane(i,k)),id=palette.findIndex(p=>p.key===wool(i))
      assert(id>0&&id<256)
      const xx=x-origin[0],yy=-1-origin[1],zz=z-origin[2]
      const idx=(yy*d+zz)*w+xx
      assert.equal(ids[idx],0)
      assert(!seen.has(idx))
      seen.add(idx)
      bridges.push(xx,yy,zz,id)
    }
  }
  assert.equal(bridges.length,800)
  const positions=Buffer.from([...body,...bridges])
  const entries=palette.map(p=>[p.key,p.boxes,state(p.id).swatch.source==='measured'])
  return {origin:[origin[0],origin[1]+Y,origin[2]],size,entries,total:body.length/4,history,repairs,
    positions:positions.toString('base64'),sha:proof.digest}
}
