// Off-line illustrations from the recorded, fully known server atlas.
// Orbit must run first. A scaled preview is useful for camera reviews.
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {work,read} from '../mcp.mjs'
import {render,shots} from './render.mjs'
import {binary} from './scene.mjs'
const [label='atlas',mode='proof',...keys]=process.argv.slice(2)
assert(/^[a-z0-9_-]+$/i.test(label)&&['proof','final'].includes(mode))
const src=binary(label)
const {evaluation}=read(join(work,label,'orbit.json'))
const plan={
  hero:[2304,80,evaluation.frame4.camera],reverse:[1536,48,evaluation.frame3.camera],
  port:[1250,48,shots.ports],koi:[1200,48,shots.koi],sun:[1200,48,shots.sun],
  top:[1440,32,shots.chart],approach:[1280,48,shots.quay],
  gate:[1024,48,shots.gate],shop:[1440,56,shots.shop],foyer:[1280,40,shots.foyer],
  roots:[1120,48,shots.root],crossing:[1120,48,shots.crossing],
  skyline:[1280,40,evaluation.studio.camera],constellation:[1280,40,evaluation.shot0.camera],
  ingress:[1280,40,shots.plaza],sail:[1024,48,shots.sail],
  north:[1250,40,{eye:[24,18,-28],target:[0,7,-73],fov:67,sun:[.49,.77,.42]}],
  eye:[1200,40,{eye:[4.5,7.62,8.5],target:[.5,26,0],fov:97,sun:[.83,.5,.5]}]
}
for(const name of keys.length?keys:Object.keys(plan)){
  assert(Object.hasOwn(plan,name))
  const [width,samples,cam]=plan[name]
  render(src,label,(mode==='proof'?'proof-':'')+name,cam,mode==='proof'?540:width,mode==='proof'?6:samples)
}
