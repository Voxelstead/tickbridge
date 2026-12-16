import { writeFileSync } from 'node:fs'
import { loadConfig,driver } from './src/config.mjs'
import { readDesign,schematic } from './src/schematic.mjs'
import { render } from './src/render.mjs'
import { voxels } from './src/terrain.mjs'

const [input='examples/lodge.json',output='lodge.png',id='263',view='se',cut]=process.argv.slice(2)
const data=driver(loadConfig(id)).data
const g=readDesign(data,input)
const cells=Array.from(voxels(data,g))
const summary={profile:id,size:g.size,blocks:cells.length,materials:new Set(cells.map(c=>c.state.name)).size}
if(output.endsWith('.schem')){
  const bytes=schematic(data,g,[0,0,0])
  writeFileSync(output,bytes,{flag:'wx'})
  console.log(JSON.stringify({...summary,bytes:bytes.length,dataVersion:data.version.dataVersion}))
}else{
  if(!['se','sw','nw','ne','top'].includes(view)||!output.endsWith('.png'))throw Error('Use .schem or .png with se, sw, ne, nw or top.')
  const {image,...info}=render(data,g,{width:1200,view,ceiling:cut===undefined?undefined:Number(cut)})
  writeFileSync(output,image,{flag:'wx'})
  console.log(JSON.stringify({...summary,...info}))
}
