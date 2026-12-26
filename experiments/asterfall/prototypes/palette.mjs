// Same OKLab targets as the live catalog. Quantify the price in colour
// error of respecting architectural material families on this particular map.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {work,write,read,offline,player} from '../mcp.mjs'
import {state,mat} from '../canvas.mjs'
import {readAtlas} from '../atlas.mjs'

const [name='palette',label='atlas']=process.argv.slice(2)
for(const v of [name,label])assert(/^[a-z0-9_-]+$/i.test(v))
function lab(rgb){
  const [r,g,b]=rgb.map(v=>v/255).map(t=>t<=.04045?t/12.92:((t+.055)/1.055)**2.4)
  const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b)
  const m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b)
  const s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b)
  return [100*(.2104542553*l+.793617785*m-.0040720468*s),
    100*(1.9779984951*l-2.428592205*m+.4505937099*s),
    100*(.0259040371*l+.7827717662*m-.808675766*s)]
}
const dot=(a,b)=>a.reduce((r,n,i)=>r+n*b[i],0)
const diff=(a,b)=>a.map((v,i)=>v-b[i])
const d2=(a,b)=>dot(diff(a,b),diff(a,b))
const round=v=>Math.round(v*100)/100
function sample(targets,choice){
  const errors=targets.map((v,i)=>Math.sqrt(d2(choice[i].lab,v)))
  return {blocks:choice.map(v=>v.key),groups:choice.map(v=>v.group),colours:choice.map(v=>v.rgb),
    unique:new Set(choice).size,switches:choice.slice(1).filter((v,i)=>v.group!==choice[i].group).length,
    rms:round(Math.hypot(...errors)/Math.sqrt(choice.length)),max:round(Math.max(...errors))}
}
// A strictly increasing projection excludes duplicates and backwards steps.
// Cost in squared OKLab × 100 units. Family changes are worth 4 units here.
function solve(targets,candidates,groups){
  const axis=diff(targets.at(-1),targets[0])
  const choices=candidates.filter(b=>groups.includes(b.group))
  const projection=choices.map(v=>dot(v.lab,axis))
  let paths=choices.map(b=>({score:d2(b.lab,targets[0]),seq:[b]}))
  for(const t of targets.slice(1)){
    paths=choices.map((b,j)=>{
      let best
      for(const [i,p] of paths.entries()){
        if(!p||projection[j]<=projection[i])continue
        const score=p.score+d2(b.lab,t)+(choices[i].group===b.group?0:16)
        if(!best||score<best.score)best={score,seq:[...p.seq,b]}
      }
      return best
    })
  }
  return paths.filter(Boolean).sort((a,b)=>a.score-b.score)[0].seq
}
const ids=[...readAtlas(label).values()],keys=new Set(ids.map(v=>state(v).name))
const m=await offline(name)
const {call,out,phase}=m
try{
  phase('palette')
  const candidates=[]
  let offset=0
  do{
    const v=await call('registry',{kind:'palette',limit:64,color:[64,77,92],offset})
    assert.equal(v.source,'measuredTopSwatches')
    for(const [key,rgb] of v.matches){
      const s=state(mat(key)).swatch
      assert.equal(s.source,'measured')
      candidates.push({key,rgb,lab:lab(rgb),group:s.group})
    }
    offset=v.next
  }while(offset!==undefined)
  const dictionary=new Map(candidates.map(v=>[v.key,v]))
  const used=ids.filter(id=>dictionary.has(state(id).name))
  const report={names:keys.size,eligible:[...keys].filter(k=>dictionary.has(k)).length,all:ids.length,covered:used.length,
    palette:candidates.length,excludedExamples:['spruce_log','grass_block','lantern','smooth_sandstone_stairs','cherry_leaves'].filter(k=>keys.has(k)&&!dictionary.has(k)),ramps:[]}
  const envelopes=[['stone'],['stone','metal'],['wood','stone']]
  const pieces=[]
  for(const [i,{color,toColor,gradient}] of read(join(work,'pilot','findings.json')).gradients.entries()){
    phase('original')
    const native=await call('registry',{kind:'palette',color,toColor,steps:7,limit:1})
    assert.deepEqual(native.gradient,gradient)
    const A=lab(color),B=lab(toColor)
    const targets=gradient.map((_,j)=>A.map((v,k)=>v+(B[k]-v)*j/6))
    const raw=gradient.map(k=>dictionary.get(k))
    const choice=solve(targets,candidates,envelopes[i])
    for(const [k,list] of [raw,choice].entries())for(const [x,b] of list.entries()){
      const y=(2-i)*6+2*(1-k)
      pieces.push({block:b.key,from:[x*2,y,0],to:[x*2+1,y+1,0]})
    }
    const ramp={families:envelopes[i],current:sample(targets,raw),constrained:sample(targets,choice)}
    report.ramps.push(ramp)
    console.log(ramp.current.blocks.join(','),ramp.current.rms,'->',ramp.constrained.blocks.join(','),ramp.constrained.rms)
  }
  phase('compare')
  const panel=await call('model',{player,size:[14,16,1],pieces})
  assert.equal(panel.plan.targeted,168)
  assert.equal(panel.plan.outsideStudioPalette,0)
  await call('view',{player,ref:panel.ref,mode:'slice',z:0,width:504},{image:'comparison'})
  write(join(out,'audit.json'),report)
  console.log('surface palette',report.eligible,report.names,report.covered,ids.length)
}finally{await m.close()}
