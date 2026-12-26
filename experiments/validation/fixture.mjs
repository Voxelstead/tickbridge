// Stage a new private world. Compile game and probe from source each run.
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {basename,dirname,join} from 'node:path'
import {digest} from '../../src/fixtures.mjs'
import {inputs} from './input.mjs'
import {stage} from '../../tools/native-prepare.mjs'
import {appCommands,begin,compileJar,post} from '../asterfall/lab.mjs'
import {dir,home,users,write} from '../asterfall/mcp.mjs'

import {generate} from '../asterfall/tiles.mjs'
import {cmd,inventory,parallel,wait} from '../asterfall/match.mjs'

const stations=['koi3','red','koi0','lime','sol','blue','koi2','yellow','koi1']
export const pads={gate:[0,96,-76],eastgate:[76,96,0],southgate:[0,96,76],westgate:[-76,96,0]}

// For the revision exercise only, extend the probe's fixed test stations
// by the other three gates. This changes neither game nor Studio code.
// The client must walk to each suggested worksite from the nearest gate.
function posts(out,source){
  const needle='Map.ofEntries('
  const lines=readFileSync(source,'utf8').split(needle)
  assert.equal(lines.length,2)
  const extra=Object.entries(pads).slice(1).map(([name,at])=>
    'Map.entry("'+name+'",new int[]{'+at.join(',')+'}),').join('\n')
  const file=join(out,'Probe.java')
  writeFileSync(file,lines.join(needle+'\n'+extra),{flag:'wx'})
  return file
}

export async function fresh(mode='integrated',wayfinding=false){
  const counter=mode==='counter',game=counter||mode==='integrated',revise=mode==='revisions'
  assert(game||revise||['layers','templates','whole'].includes(mode))
  assert.equal(readFileSync(join(home,'eula.txt'),'utf8').trim(),'eula=true','Use an approved, prepared profile 263')
  assert(!existsSync(join(home,'owner.lock')),'Use an idle lab')
  const {out,files,parts,cells}=await inputs(mode,revise?['first','review']:['play'])
  const sources=[['probe','AsterProbe']]
  if(game)sources.push(['game','Asterfall'])
  const plugins=sources.map(([folder,name])=>{
    const src=join(dir,folder),file=join(out,name+'.jar')
    const files=readdirSync(src).filter(s=>s.endsWith('.java')).sort().map(f=>
      revise&&f==='Probe.java'?posts(out,join(src,f)):join(src,f))
    compileJar(src,[join(dir,'common','Blueprint.java'),...files],file,['-C',out,'arena.af'])
    return {name,file:basename(file),sha256:digest(file)}
  })
  const crew=game&&!counter?users:users.slice(0,4)
  const project=join(out,'project.json')
  const extra=counter?['sight']:game?[]:revise?Object.keys(pads):['stage','stair','aux']
  if(wayfinding)extra.push('gem')
  write(project,{shop:false,players:crew,plugins,commands:[...game?appCommands:[],
    ...[...stations,...extra,'verify'].map(s=>'/tbaf '+s)]})
  const chosen=mode==='templates'?parts.play.filter(p=>p.turn===0):revise?parts.first:parts.play
  const layers=game||mode==='whole'?null:generate(join(out,'layers'),chosen)
  const allow={whole:revise?files.review:files.play,...revise?{initial:files.first}:{},...layers?.read}
  const permissions=counter?[]:game?['--combat']:['--studio','--static-plot','--revisions']
  const manifest=stage(['--profile','263','--project',project,...permissions,
    ...wayfinding?['--export','capture='+join(out,'capture.schem')]:[],
    ...Object.entries(allow).flatMap(([key,file])=>['--scene',key+'='+file])])
  if(game){
    const config=join(dirname(manifest),'plugins','Asterfall')
    mkdirSync(config)
    writeFileSync(join(config,'config.yml'),'dedicated: true\nlab: true\n',{flag:'wx'})
  }
  const m=await begin(basename(out),manifest,game?crew:crew.slice(0,2),game?'Asterfall':'AsterProbe')
  return {...m,crew,tiles:layers?.tiles,cells}
}

export async function launch({phase,crew,call,run}){
  phase('open')
  const ready=await call('logs',{after:0,contains:'AF_READY cells=',waitMs:29000})
  assert(ready.lines.some(v=>v.text.includes('AF_READY cells=')))
  await run('lobby',crew.map(player=>cmd(player,'join','Team ')))
  await run('launch',[
    ...parallel('ready',crew.map(player=>cmd(player,'ready',player+' ist bereit'))),
    ...parallel('loadout',crew.map(player=>wait(player,{...inventory('wooden_sword',1),sync:true},9500)))
  ])
}

export async function fullScan({call,phase},reader,complete){
  let prior
  phase('full-scan')
  const tile=k=>{
    const i=k%3,j=Math.floor(k/3)
    return {origin:[61*i-90,67,61*j-90],size:[Math.min(61,181-i*61),79,Math.min(61,181-j*61)]}
  }
  if(process.argv.includes('--separate')||process.argv.includes('--grouped')){
    for(const [k,id] of stations.entries()){
      await call('act',post(id,reader))
      const read=await call('survey',{player:reader,scene:true,...tile(k),format:'brief',waitMs:9900,ref:prior})
      assert(!read.timedOut)
      prior=read.ref
    }
  }else{
    const visit=await call('scenario',{summary:true,steps:stations.flatMap((id,k)=>[
      post(id,reader),{player:reader,timeoutMs:9900,capture:tile(k)}
    ])})
    assert(!visit.unconfirmed)
    assert.equal(visit.completed,18)
    const scene=visit.scenes[reader]
    assert.equal(scene.known,2588119)
    assert.equal(scene.unknown,0)
    assert.equal(scene.atomic,false)
    assert.deepEqual(scene.steps,stations.map((_,k)=>2*k+1))
    prior=scene.ref
  }
  const expected=await call('survey',{player:reader,scene:'whole',origin:[-90,67,-90],format:'brief'})
  const end=await call('compare',{player:reader,ref:expected.ref,against:prior,limit:4},{save:'final-grid'})
  assert.equal(end.compared,2588119)
  assert.equal(end.equal,true)
  assert.deepEqual(end.assumedAir,[0,0])
  assert.equal(end.unknown,0)
  if(complete)await complete(prior)
  return end.compared
}
