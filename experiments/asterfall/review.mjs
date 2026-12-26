// Compare orthographic, eye-level and section evidence for selected areas.
import {join} from 'node:path'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {schematic} from '../../src/schematic.mjs'
import {data,grid,volume,Y} from './canvas.mjs'
import {work,player,offline,write} from './mcp.mjs'
export async function inspect(label,cells,shots){
  const folder=join(work,label)
  mkdirSync(folder,{recursive:true})
  const read={}
  for(const [name,{origin,size}] of Object.entries(shots)){
    assert.ok(volume(size)<=65536)
    const g=grid(cells,origin,size)
    read[name]=join(folder,name+'.schem')
    writeFileSync(read[name],schematic(data,g,[0,0,0]))
  }
  const m=await offline(label,{read})
  const report={}
  try{
    for(const [name,{origin,size,views}] of Object.entries(shots)){
      m.phase(name)
      const model=await m.call('schematic',{player,op:'load',name})
      assert.equal(model.plan.outsideStudioPalette,0)
      assert.equal(model.unknown,0)
      assert.deepEqual(model.origin,[origin[0],Y+origin[1],origin[2]])
      assert.deepEqual(model.size,size)
      const rec=report[name]={origin,size,plan:model.plan,states:model.total,views:{}}
      console.log(name,model.plan.targeted,'targets',model.total,'states incl. air')
      for(const [image,spec] of Object.entries(views)){
        const v=await m.call('view',{player,ref:model.ref,width:512,pick:[.5,.5],...spec},{image})
        rec.views[image]=v.render
      }
    }
    write(join(folder,'shots.json'),report)
    return report
  }finally{await m.close()}
}
export const camera=([a,b,c],[x,y,z],fov=65)=>({mode:'camera',eye:[a,b+Y,c],focus:[x,y+Y,z],fov})
export const portShots={
  port:{origin:[-20,-4,-18],size:[40,40,39],views:{port:{mode:'iso'},arrival:camera([-8,6,46],[1,8,2],74),
    inner:camera([.5,1.62,7.1],[.5,2,-7],85),shop:camera([0,1.62,-2],[-3.4,1.5,-4],81),
    spawn:camera([.5,1.62,-4.5],[.5,1,7],89),cross:{mode:'slice',x:0}}},
  quay:{origin:[-20,-26,-18],size:[40,34,39],views:{keel:{mode:'iso'},plan:{mode:'slice',y:Y-1},collision:{mode:'slice',y:Y}}}
}
