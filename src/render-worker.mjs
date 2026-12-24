import { parentPort,workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { root } from './config.mjs'
import { register264 } from '../drivers/264/index.mjs'
import { render } from './render.mjs'
import { failure } from './core.mjs'

const load=createRequire(join(root,workerData.id==='261'?'drivers/261/package.json':'package.json'))
if(workerData.id==='264')register264(load,workerData.client)
const registry=load('minecraft-data')(workerData.client)
parentPort.on('message',({grid,args})=>{
  try{
    const result=render(registry,grid,args)
    if(result.image.buffer.byteLength!==result.image.length)result.image=Uint8Array.from(result.image)
    parentPort.postMessage({result},[result.image.buffer])
  }catch(error){parentPort.postMessage({failure:failure(error)})}
})
