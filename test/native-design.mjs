// Portable MCP tests. Isolated temporary files, no game or network.
import {record} from './native-proof.mjs'
import {rgb} from './rgb.mjs'
import {calibrated} from './native-swatches.mjs'
import nbt from 'prismarine-nbt'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,existsSync,unlinkSync,rmdirSync} from 'node:fs'
import {gunzipSync,gzipSync} from 'node:zlib'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {connectNative} from './client.mjs'
import {design,inspectGate,adaptGates} from './garden.mjs'
import {insets} from './instances.mjs'
import {approach} from './approach.mjs'
import {pavilion,patina} from './canopy.mjs'
import {headland} from '../examples/headland.mjs'
import {whale} from '../examples/whale.mjs'
import {compass,showcase} from '../examples/compass.mjs'
import {silkport,livery,deckLivery} from '../examples/silkport.mjs'
const proof=record('design')
const folder=mkdtempSync(join(tmpdir(),'tickbridge-design-'))
const config=join(folder,'attach.json')
const player='Inspector'
const files={atlas:join(folder,'atlas.schem'),library:join(folder,'library.schem'),stale:join(folder,'stale.schem')}
writeFileSync(config,JSON.stringify({host:'127.0.0.1',players:[player],version:'26.3',auth:'offline',allow:[],schematics:{read:files,write:{library:files.library,atlas:files.atlas}}}))
const {client,call}=await connectNative('--attach',config)
const model=(v,e)=>call('model',{player,summary:true,...v},e)
const survey=(v,e)=>call('survey',{player,format:'brief',...v},e)
const compare=(ref,against,opts,e)=>call('compare',{player,ref,against,limit:1,...opts},e)
const view=(args,e)=>call('view',{player,mode:'camera',width:160,...args},e)
const capture=async (args,file)=>{
  const reply=await client.callTool({name:'mc_view',arguments:{player,image:true,...args}})
  const png=reply.content.find(c=>c.type==='image')
  assert.equal(png?.mimeType,'image/png',JSON.stringify(reply.structuredContent))
  const bytes=Buffer.from(png.data,'base64')
  if(file&&process.env.TICKBRIDGE_DESIGN_OUT)writeFileSync(join(process.env.TICKBRIDGE_DESIGN_OUT,file+'.png'),bytes)
  return [reply.structuredContent.render,bytes]
}
async function inspectPixels(request,file){
  const [frame,png]=await capture({mode:'camera',width:160,...request},file)
  const {scope,colors}=frame.legend
  const pixels=rgb(png,frame.width,frame.height)
  const refs=frame.shots??[frame.coverage]
  const counts={}
  for(let i=0;i<pixels.length;i+=3){
    const key=pixels.readUIntBE(i,3)
    counts[key]=(counts[key]??0)+1
  }
  for(const [label,color] of Object.entries(colors)){
    const expected=refs.reduce((sum,s)=>{
      const value=scope==='targetFirstHits'?s.areas[0]:s
      if(request.image==='changes')return sum+value.delta[label]
      return sum+(label==='visible'?value.pixels:label==='blocked'?value.blocked:value.blockedByUnknown+value.isolatedUnknown)
    },0)
    assert.equal(counts[parseInt(color.slice(1),16)]??0,expected,label)
  }
  return frame
}
try{
  const status=await call('status')
  assert(!status.players[0].connected)
  assert.equal(status.swatches,undefined)
  proof.pass('custom face swatches, color-only CLI grant, side/end contrast',await calibrated(config,folder,player))
  assert(!(await client.listTools()).tools.some(t=>t.name==='mc_construct'))
  {
    // A front view must not select hidden cells of a wall. Two
    // disjoint cameras looking at the same material share no cells.
    const wall=await model({origin:[-8,20,11],size:[8,4,3],pieces:[
      {from:[0,0,0],to:[7,3,2],block:'red_wool'}]})
    const straight={ref:wall.ref,mode:'iso',angle:[0,0],fit:true,width:224}
    const left=[[0,0],[.5,1]]
    const read=async opts=>(await view({...straight,extract:{},...opts})).render
    const front=await read({}),back=await read({angle:[180,0]})
    const half=await read({extract:{rect:left}})
    assert.deepEqual(front.extract.origin,[-8,20,11])
    assert.deepEqual(back.extract.origin,[-8,20,13])
    assert.deepEqual(half.extract.origin,[-4,20,11])
    assert.deepEqual(half.extract.size,[4,4,1])
    assert.equal(half.extract.cells,16)
    assert.equal(half.extract.pixels*2,front.coverage.surface)
    const exempt=await read({coverage:[{only:['red_wool']},[[-6,20,11],[-3,23,11]]]})
    assert.equal(exempt.extract.protectedPixels,exempt.coverage.areas[1].pixels)
    assert.equal(exempt.extract.pixels+exempt.extract.protectedPixels,front.coverage.surface)
    const touch=await model({template:{ref:exempt.extract.ref,at:exempt.extract.origin,replace:[['red_wool','gold_block']]}})
    assert.equal(touch.plan.targeted,16)
    const points=[[-8,20,11],[-6,20,11],[-1,20,11]]
    assert.deepEqual((await call('survey',{player,ref:touch.ref,points})).states,['gold_block','air','gold_block'])
    const face={eye:[-4,22,0],focus:[-4,22,12]}
    const other={eye:[-4,22,26],focus:[-4,22,12]}
    const pair=async (shots,extract)=>(await view({ref:wall.ref,shots,extract})).render.extract
    const both=await pair([face,other],{minShots:2})
    assert.equal(both.cells,0)
    assert.equal(both.ref,undefined)
    assert.equal((await pair([face,other],{})).cells,64)
    const veto=await pair([face,face],{protectLast:1,rect:left})
    assert.equal(veto.cells,0)
    assert.equal(veto.excludedCells,16)
    assert.equal((await pair([face,face],{minPixels:1000})).cells,0)
    // At thumbnail resolution a distant voxel can lie between four
    // pixel centres. A magnified version sees the same surface.
    const tip=await model({size:[1,1,1],origin:[0,0,0],pieces:[{from:[0,0,0],block:'copper_block'}]})
    const zoom={ref:tip.ref,shots:[{eye:[.5,.5,-2],focus:[.5,.5,.5]},
      {eye:[.5,.5,90],focus:[.5,.5,.5],fov:96}],extract:{protectLast:1}}
    const fine=(await view({...zoom,width:384})).render
    const coarse=(await view({...zoom,width:96})).render
    assert(fine.shots[1].surface>0)
    assert.equal(coarse.shots[1].surface,0)
    assert.deepEqual(coarse.eyeOutside,[0,1])
    assert.equal(fine.extract.excludedCells,1)
    assert.equal(coarse.extract.unprovenCells,1)
    assert(!fine.extract.ref&&!coarse.extract.ref)
    const chosen=await read({angle:'auto'})
    assert.equal(chosen.extract.pixels,chosen.coverage.surface)
    const high=await read({image:true,samples:4})
    assert.equal(high.extract.pixels,front.extract.pixels)
    for(const extract of [{rect:[[0,.1],[0,.6]]},{minShots:2},{protectLast:1},{minPixels:0}]){
      await view({...straight,extract},'INVALID_SELECTION')
    }
    await view({...straight,extract:{},glass:true},'OPAQUE_VIEW_REQUIRED')
    await view({...straight,extract:{},cutouts:true},'OPAQUE_VIEW_REQUIRED')
    await view({ref:wall.ref,mode:'map',extract:{}},'CAMERA_OR_ISO_REQUIRED')
    const wide=await survey({origin:[-100,11,45],size:[150,3,3],scene:{fill:'stone'}})
    const over=await read({ref:wide.ref})
    assert.equal(over.extract.reason,'MODEL_BOUNDS')
    assert.equal(over.extract.ref,undefined)
    proof.pass('screen selection, full-tile veto, sparse footprint, bounds and edge guards')
  }
  {
    const {base,painted,plan}=await compass(call,player)
    assert.deepEqual(painted,[217,126])
    const diff=await compare(base.ref,plan.ref)
    assert(diff.changed>=painted[0]&&diff.changed<painted[0]+64)
    if(process.env.TICKBRIDGE_DESIGN_OUT){
      await capture({ref:plan.ref,...showcase,studioLight:true,samples:4},'compass-day-hd')
    }
    proof.pass('two-tone inlay, touching contours on a convex shield',painted,diff.changed)
  }
  // Pixel centres on a half-open edge count once. Percentages use
  // each voxel's own projection in each shot, before clipping.
  {
    const {ref}=await model({origin:[0,0,0],size:[1,1,1],pieces:[{block:'blue_wool',from:[0,0,0]}]})
    const a={eye:[.5,.5,-3],focus:[.5,.5,.5]},b={...a,eye:[.5,.5,-6]}
    const polygon=[[0,0],[.5,0],[.5,1],[0,1]]
    const select=async(extract,shots=[a])=>(await view({ref,shots,width:192,extract})).render.extract
    const full=await select({})
    const half=await select({polygon,minFill:50})
    assert.equal(half.cells,1)
    assert.equal(half.pixels*2,full.pixels)
    assert.equal((await select({polygon:polygon.toReversed()})).pixels,half.pixels)
    assert.equal((await select({polygon,minFill:51})).cells,0)
    assert.equal((await select({rect:[[0,0],[.5,1]],minFill:51})).cells,0)
    assert.equal((await select({polygon,rect:[[.5,0],[1,1]]})).cells,0)
    assert.equal((await select({polygon,minFill:50,minShots:2},[a,b])).cells,1)
    assert.equal((await select({polygon,minFill:50,minPixels:half.pixels,minShots:2},[a,b])).cells,0)
    const shifted={...b,focus:[1.5,.5,.5]}
    const side=await select({polygon},[shifted])
    assert.equal(side.cells,0)
    const veto=await select({polygon,protectLast:1},[a,shifted])
    assert.equal(veto.excludedCells,1)
    assert.equal(veto.ref,undefined)
    for(const extract of [{polygon:[]},{polygon:[[0,0],[1,1]]},{polygon:Array(65).fill([.5,.5])},
        {polygon:[[0,0],[1,0],[0,1.1]]},{minFill:0},{minFill:101}]){
      await view({ref,shots:[a],extract},'INVALID_SELECTION')
    }
    proof.pass('screen polygon, competing crop, aperture veto and per-shot area threshold',half.pixels)
  }
  // A geometric cube need not hide a change. Check both kinds of
  // protection against a separate optical view through the same screen.
  {
    const front={eye:[4.5,3.5,.5],focus:[4.5,3.5,4.5]}
    const rear={...front,eye:[4.5,3.5,13.5]}
    const seen={}
    for(const block of ['stone','glass','tinted_glass','red_stained_glass','oak_leaves[persistent=true]','waxed_copper_grate']){
      const part=await model({origin:[0,0,0],size:[9,7,15],pieces:[
        {block:'red_wool',from:[4,3,4]},{block,from:[0,0,10],to:[8,6,10]}
      ]})
      const read=async(shots,opts)=>(await view({ref:part.ref,width:192,coverage:[{only:['red_wool']}],shots,...opts})).render
      const image=await read([rear],{glass:true,cutouts:true})
      const pixels=seen[block]=image.shots[0].areas[0].opticalPixels
      assert.equal(pixels>0,block!=='stone',block)
      for(const [shots,extract] of [
        [[front],{protectFrom:[rear.eye,rear.eye]}],[[front,rear],{protectLast:1}]
      ]){
        const result=(await read(shots,{extract})).extract
        assert.equal(result.cells,pixels?0:1,block)
        assert.equal(result.unprovenCells,pixels?1:0,block)
        assert.equal(Boolean(result.ref),!pixels,block)
      }
    }
    proof.pass('only fully opaque screens certify hidden edits',seen)
  }
  // Three clean thumbnails miss a view through a one-block slit
  // BETWEEN the sampled poses. A continuous eye segment must not.
  {
    const origin=[101,25,-40]
    const world=p=>p.map((a,i)=>a+origin[i])
    const part=await model({origin,size:[19,8,24],pieces:[
      {block:'red_wool',from:[1,3,5]},{block:'red_wool',from:[9,3,5]},
      {block:'stone',from:[0,0,14],to:[18,7,14]},{block:'air',from:[12,3,14]}
    ]})
    const rear=x=>({eye:world([x,3.5,21.5]),focus:world([9.5,3.5,5.5])})
    const front={eye:world([6,3.5,-8]),focus:world([6,3.5,5.5])}
    const request={ref:part.ref,width:240,coverage:[{only:['red_wool']}]}
    const examine=async (shots,extract)=>(await view({...request,shots,extract})).render
    const frames=await examine([front,...[1.5,9.5,17.5].map(rear)],{protectLast:3})
    assert.equal(frames.extract.cells,2)
    assert.deepEqual(frames.shots.slice(1).map(s=>s.areas[0].pixels),[0,0,0])
    const gap=(await examine([rear(14.8)])).shots[0].areas[0].pixels
    assert(gap>0)
    const lo=rear(1.5).eye,hi=rear(17.5).eye
    const {extract}=await examine([front],{protectFrom:[lo,hi]})
    assert.equal(extract.cells,1)
    assert.equal(extract.unprovenCells,1)
    assert.equal(extract.protectFromOutside,undefined)
    const far=(await examine([front],{protectFrom:[lo,world([17.5,3.5,25])]})).extract
    assert.equal(far.protectFromOutside,true)
    assert.deepEqual(extract.origin,world([1,3,5]))
    const mid=rear(9.5).eye
    assert.equal((await examine([front],{protectFrom:[mid,mid]})).extract.cells,2)
    const both=(await examine([front,front],{protectFrom:[lo,hi],protectLast:1})).extract
    assert.equal(both.ref,undefined)
    assert.equal(both.excludedCells,2)
    for(const protectFrom of [[hi,lo],[lo,[30000001,50,50]]]){
      await view({...request,shots:[front],extract:{protectFrom}},'INVALID_SELECTION')
    }
    proof.pass('continuous eye segment, slit, translated coordinates, point and combined veto',gap)
  }
  proof.pass('walk coverage and changes equal independent frames',await approach(call,player))
  // Match the fast single-pass raster to the independent coverage pass
  // on parallel, grazing and interior rays, including fully known sky.
  {
    const size=[13,9,10],from=[0,0,0],to=[12,8,9]
    for(const piece of [
      {block:'air',from,to},{block:'bricks',from,to},
      {block:'cobblestone',from,to:[12,0,9]},
      {block:'quartz_stairs[facing=west]',shape:'shell',from,to}
    ]){
      const {ref}=await model({size,pieces:[piece]})
      for(const shot of [
        {mode:'iso'},{mode:'iso',angle:[90,0]},
        {mode:'camera',eye:[-2,10,7],focus:[5,1,6]},
        {mode:'camera',eye:[6,5,5],focus:[5,7,9]},
        {mode:'camera',eye:[0,0,0],focus:[0,0,5]},
        {mode:'camera',eye:[1e-11,4,0],focus:[0,0,5],studioLight:'night'}
      ]){
        const args={ref,width:97,pick:[.5,.5],...shot}
        const [quick,pixels]=await capture(args)
        const [detailed,image]=await capture({...args,coverage:[[from,to]]})
        const {areas,...rays}=detailed.coverage
        assert.equal(areas[0].pixels,rays.surface)
        assert.equal(rays.surface+rays.unknown+rays.outside+rays.exited,detailed.width*detailed.height)
        assert.deepEqual(quick.coverage,rays)
        assert.deepEqual(quick.probe,detailed.probe)
        assert(pixels.equals(image),JSON.stringify(args))
      }
    }
  }
  {
    const min=[0,0,0,1,1],max=[0,1,0,1,1],rings=[min,max]
    const paint=(piece,error)=>model({size:[2,2,2],pieces:[{block:'stone',shape:'loft',...piece}]},error)
    for(const bad of [undefined,[],[min],[min,min],[max,min],Array(17).fill(min),
      [min,[0,.25,0,1,1]],[min,[1,1,0,0,1]],[min,[1,1,0,1,64.1]]])
      await paint({rings:bad},'INVALID_RINGS')
    await paint({rings,from:[0,0,0]},'INVALID_RINGS')
    await paint({rings},'LOFT_OUTSIDE_MODEL')
    await paint({rings:[[.5,0,.5,.125,.125],max],clip:true},'EMPTY_SECTION')
    await paint({rings,patch:{seed:0,size:3,erode:17}},'INVALID_PATCH')
    assert.equal((await paint({rings,clip:true})).plan.targeted,6)
    const up=[0,1,0]
    await paint({rings,up},'INVALID_LOFT_UP')
    await paint({rings,axis:'y',up},'INVALID_SHAPE_OPTIONS')
    await paint({rings:[min,min],up},'INVALID_RINGS')
    await paint({rings:[min,[1,0,0,1,1],min],up},'FOLDED_LOFT')
    await paint({rings:[min,[1,0,0,1,1]],up},'LOFT_OUTSIDE_MODEL')
    const stone=await model({size:[33,17,33],pieces:[{block:['gold_block','stone_bricks','tuff'],
      shape:'loft',up,rings:[[5,5,4,.2,.3],[10,7,10,3,1.5],[21,12,17,2,2],[28,4,27,.3,.2]]}]})
    assert.equal((await survey({ref:stone.ref,format:'components'})).connectivity.count,1)
    const {plan,template}=await headland(call,player,[-321,35,147])
    const ref=plan.ref
    assert.deepEqual([plan.plan.targeted,plan.plan.outsideStudioPalette,plan.known],[7878,0,64925])
    const {connectivity}=await survey({ref,format:'components'})
    assert.equal(connectivity.count,1)
    assert.equal(connectivity.largest,plan.plan.targeted)
    const {support}=await survey({ref,format:'support'})
    assert.equal(support.unresolved+support.unstable+support.randomTicks+support.noRule,0)
    const at=['entrance','keeper.door','keeper.hall','landing','gallery']
    const outbound=await call('path',{player,ref,from:'jetty',at})
    assert.deepEqual(outbound.paths.map(v=>v.steps),[14,18,23,34,51])
    const back=await call('path',{player,ref,from:'gallery',at:'jetty',summary:true})
    assert.deepEqual([back.steps,back.ticks],[51,263])
    for(const [block,cell,reason,hit] of [
      ['spruce_planks',[16,40,13],'headroom',[-305,75,160]],
      ['spruce_stairs[facing=north]',[16,38,14],'stairApproach',[-305,73,161]]
    ]){
      const error=await model({template,pieces:[{block,from:cell}]})
      for(const [from,at] of [['landing','gallery'],['gallery','landing']]){
        const blocked=await call('path',{player,ref:error.ref,from,at},'NO_KNOWN_PATH')
        assert.equal(blocked.source,'simulation')
        assert.equal(blocked.frontier.reason,reason)
        assert.deepEqual(blocked.frontier.at,hit)
        assert(blocked.frontier.state.startsWith(block.split('[')[0]))
      }
    }
    if(process.env.TICKBRIDGE_DESIGN_OUT){
      const large={ref,mode:'iso',angle:[150,23],fit:true,samples:4,width:768,studioLight:true,cutouts:true,glass:true}
      const [sun]=await capture(large,'headland-day-hd')
      const [dusk]=await capture({...large,studioLight:'night'},'headland-night-hd')
      assert.deepEqual(sun.coverage,dusk.coverage)
      const [panel]=await capture({...large,mode:'camera',fit:false,angle:undefined,width:512,
        shots:['seaward','landfall','ledge'],coverage:['beacon']},'headland-cameras-hd')
      assert(panel.shots[0].areas[0].pixels>200)
    }
    proof.pass('weathered lofts, cottage, helix and jetty joined with return route and an obstructed control',plan.plan.targeted)
  }
  {
    const {ref,plan}=await model(whale)
    assert.equal(plan.outsideStudioPalette,0)
    assert.equal(plan.targeted,2796)
    assert.equal((await survey({ref,format:'components'})).connectivity.count,1)
    const expanded=structuredClone(whale)
    const spot=expanded.pieces.find(v=>v.patch?.weights)
    spot.block=spot.block.flatMap((id,k)=>Array(spot.patch.weights[k]).fill(id))
    delete spot.patch.weights
    const equivalent=await model({...expanded,keep:false})
    assert((await compare(ref,equivalent.ref)).equal)
    const line=weights=>({size:[1,3,1],pieces:[{block:['gold_block','diamond_block'],from:[0,0,0],to:[0,2,0],patch:{weights,size:1,seed:0}}]})
    for(const weights of [[0,2],[1,1,1],[],[3]])await model(line(weights),'INVALID_WEIGHTS')
    const invalid=line([3,5])
    invalid.pieces[0].patch.spread=.2
    await model(invalid,'INVALID_WEIGHTS')
    const frame={ref,mode:'iso',width:320,angle:[205,25],fit:true,studioLight:true}
    const [day]=await capture(frame,'whale')
    const [night]=await capture({...frame,studioLight:'night'},'whale-night')
    assert.deepEqual(day.coverage,night.coverage)
    if(process.env.TICKBRIDGE_DESIGN_OUT){
      const large={...frame,samples:4,width:768}
      await capture(large,'whale-day-hd')
      await capture({...large,studioLight:'night'},'whale-night-hd')
    }
    proof.pass('curved spine, weighted highlights equal the repeated palette',plan.targeted)
  }
  {
    const {plan,template}=await pavilion(call,player)
    assert.equal(plan.plan.targeted,10460)
    assert.equal(plan.plan.outsideStudioPalette,0)
    const ref=plan.ref
    const {connectivity}=await survey({ref,format:'components'})
    assert.equal(connectivity.largest,10460)
    assert.equal(connectivity.count,1)
    const {support}=await survey({ref,format:'support'})
    assert.equal(support.unresolved+support.unstable+support.randomTicks,0)
    const {paths}=await call('path',{player,ref,from:'core',at:['n.door','e.door','s.door','w.door']})
    assert.deepEqual(paths.map(r=>r.steps),[10,10,10,10])
    const cam={ref,mode:'iso',fit:true,width:384,angle:[145,22],studioLight:true}
    const [day,rgb]=await capture(cam,'pavilion')
    const [night,dark]=await capture({...cam,studioLight:'night'},'pavilion-night')
    assert.deepEqual(day.coverage,night.coverage)
    assert(!rgb.equals(dark))
    if(process.env.TICKBRIDGE_DESIGN_OUT){
      const large={...cam,samples:4,width:768,cutouts:true,glass:true}
      const [sun]=await capture(large,'pavilion-day-hd')
      const [dusk]=await capture({...large,studioLight:'night'},'pavilion-night-hd')
      assert.deepEqual(sun.coverage,dusk.coverage)
    }
    const [approach]=await capture({ref,mode:'camera',shots:['approach'],width:384,studioLight:true},'pavilion-gate')
    assert.equal(approach.shots[0].unknown,0)
    const aged=await model({template,pieces:[patina]})
    const parts=await compare(ref,aged.ref,{partition:true})
    assert.equal(parts.changed,717)
    assert.equal(parts.regions.length,1)
    assert.equal(parts.regions[0].adds+parts.regions[0].removes,0)
    const mask=await view({...cam,ref:aged.ref,before:ref,width:256,image:false,coverage:['n.face','e.face','s.face','w.face']})
    const {delta}=mask.render.coverage
    assert(delta.replaced>3000)
    assert.equal(delta.gained+delta.lost+delta.uncertain,0)
    const a=[0,0,0],b=[1,0,0],c=[1,0,1]
    const paint=(piece,error)=>model({size:[2,2,2],pieces:[{block:'stone',shape:'sheet',...piece}]},error)
    for(const net of [undefined,[[a,b]],[[a],[b]],[[a,b],[a,b,c]]])await paint({net},'INVALID_NET')
    await paint({net:[[a,b],[c,[2,0,0]]]},'OUTSIDE_MODEL')
    await paint({net:[[a,b],[c,c]],from:a},'INVALID_NET')
    await paint({net:[[a,b],[c,c]],exposed:[]},'INVALID_EXPOSURE')
    await paint({net:[[a,b],[c,c]],radii:[1]},'INVALID_SHAPE_OPTIONS')
    proof.pass('four joined roof nets, four paths, 717 visible-face edits, no silhouette loss',delta)
  }
  {
    const swatches=async (args,file)=>{
      const result=await client.callTool({name:'mc_registry',arguments:{kind:'palette',preview:true,...args}})
      const row=result.structuredContent
      assert(row.ok,JSON.stringify(row))
      const png=Buffer.from(result.content.find(v=>v.type==='image').data,'base64')
      const {columns,rows,sources,order}=row.preview
      assert.equal(png.readUInt32BE(16),columns*80)
      assert.equal(png.readUInt32BE(20),rows*96)
      assert.equal(sources.length,row[order].length)
      if(file&&process.env.TICKBRIDGE_DESIGN_OUT)writeFileSync(join(process.env.TICKBRIDGE_DESIGN_OUT,file+'.png'),png)
      return [row,png]
    }
    const copper={query:'copper',color:[81,179,153],face:'side',form:'stairs',limit:8}
    const [roof,png]=await swatches(copper,'roof')
    assert.equal(roof.preview.order,'matches')
    assert.equal(roof.matches.length,8)
    assert(roof.matches.every(([name,,,form,source])=>name.includes('copper')&&form==='stairs'&&source==='family'))
    for(const [name,rgb] of roof.matches.filter(([n])=>!n.startsWith('waxed_'))){
      assert.deepEqual(roof.matches.find(([n])=>n==='waxed_'+name)[1],rgb)
    }
    assert(roof.matches.every((v,i,list)=>!i||list[i-1].at(-1)<=v.at(-1)))
    assert((await swatches(copper))[1].equals(png))
    const [distinct]=await swatches({...copper,distinct:'color'})
    assert.equal(distinct.candidates,8)
    assert.equal(distinct.total,4)
    assert.equal(new Set(distinct.matches.map(v=>v[1].join())).size,4)
    const request={kind:'palette',color:[76,110,133],expanded:true}
    const one=await call('registry',{...request,query:'copper',distinct:'color',limit:1})
    assert.equal(one.matches[0][4],'measured')
    const varied={...request,distinct:'family',limit:4}
    const first=await call('registry',varied)
    const nextPage=await call('registry',{...varied,offset:first.next})
    const families=first.matches.concat(nextPage.matches)
    assert.equal(new Set(families.map(row=>row[2])).size,8)
    assert.deepEqual((await call('registry',{...varied,limit:8})).matches,families)
    await call('registry',{...varied,toColor:[0,0,0]},'INVALID_QUERY')
    const [gradient]=await swatches({color:[40,45,46],toColor:[200,190,172],families:['stone'],familyCost:4,steps:7,limit:1},'ramp')
    assert.equal(gradient.preview.order,'gradient')
    assert.equal(gradient.preview.columns,7)
    assert.equal(gradient.matches.length,1)
    assert.deepEqual([...new Set(gradient.preview.sources)],['measured'])
    assert.equal(gradient.errorOklab100.familyChanges,0)
    const page=await call('registry',{kind:'palette',query:'test_with_no_results',color:[0,0,0],preview:true})
    assert.equal(page.preview,undefined)
    await call('registry',{kind:'block',preview:true},'PALETTE_REQUIRED')
    proof.pass('reproducible shape previews, face error ranking and single-family gradient order')
    const blocks=['spruce_log[axis=x]','spruce_log[axis=z]','stone','stone','stone',
      'oak_stairs[facing=east]','air']
    const {ref}=await model({size:[blocks.length,1,1],pieces:blocks.map((block,x)=>({block,from:[x,0,0]}))})
    const read=offset=>survey({ref,format:'materials',offset,limit:2})
    const {materials:a,next}=await read(0)
    const {materials:b,next:end}=await read(next)
    assert.equal(next,2)
    assert.equal(end,undefined)
    assert.equal(a.total,3)
    assert.equal(a.blocks,6)
    assert.deepEqual(a.bySource,b.bySource)
    assert.deepEqual(a.bySource,{measured:{types:1,blocks:3},family:{types:1,blocks:1},estimated:{types:1,blocks:2}})
    assert.deepEqual(a.byFamily,{wood:3,stone:3})
    assert.deepEqual([...a.rows,...b.rows].map(row=>row.slice(0,2)),[['stone',3],['spruce_log',2],['oak_stairs',1]])
    const scene={player,ref,mode:'iso',materials:2,picks:[[.5,.5]]}
    const result=await client.callTool({name:'mc_view',arguments:scene})
    assert(!result.content.some(c=>c.type==='image'))
    const {coverage:c}=result.structuredContent.render
    assert(c.surface>0)
    assert.equal(c.surface,c.materials.firstHitPixels)
    assert.equal(c.materials.rows.length,2)
    assert.equal(c.materials.total,3)
    assert.equal(Object.values(c.materials.byFamily).reduce((a,b)=>a+b),c.surface)
    for(const materials of [0,17])await view({...scene,materials},'MATERIAL_LIMIT')
    await view({...scene,mode:'map',picks:undefined},'CAMERA_OR_ISO_REQUIRED')
    proof.pass('distinct material provenance by cell and first hit, pages preserve complete totals')
    const names=['cake[bites=1]','stone','cake[bites=1]','shulker_box']
    const part=await model({size:[5,1,1],origin:[-7,1,4],pieces:names.map((block,x)=>({block,from:[x+1,0,0]}))})
    const audit=offset=>survey({ref:part.ref,format:'orientation',limit:1,offset})
    const firstPage=await audit(0),lastPage=await audit(firstPage.next)
    assert.equal(firstPage.total,2)
    assert.deepEqual(firstPage.orientation,lastPage.orientation)
    assert.equal(firstPage.orientation.scope,'targets')
    assert.equal(firstPage.orientation.blocks,4)
    assert.equal(firstPage.orientation.blocked,1)
    assert.equal(firstPage.orientation.limited,2)
    assert.equal(firstPage.next,1)
    assert.equal(lastPage.next,undefined)
    const levels={rotate:[],mirror:[180]}
    assert.deepEqual(firstPage.exceptions[0],['cake[bites=1]',2,[1,0,0],'limited',levels])
    const none={rotate:[],mirror:[]}
    assert.deepEqual(lastPage.exceptions[0].slice(1),[1,[4,0,0],'unknownCollision',none])
    assert.deepEqual(lastPage.orientation.allowed,none)
    const wing=await model({size:[2,1,2],pieces:[
      {from:[0,0,0],block:names[0]},{from:[0,0,1],block:'sandstone'}]})
    assert.deepEqual((await survey({ref:wing.ref,format:'orientation'})).orientation.allowed,levels)
    const turned=await model({template:{ref:wing.ref,at:[0,0,1],mirror:true,rotate:180}})
    const matches=await call('survey',{player,ref:turned.ref,pattern:{ref:wing.ref,mirror:true}})
    assert.equal(matches.orientations,2)
    assert.equal(matches.skipped.length,6)
    assert.equal(matches.total,1)
    assert.equal(matches.poses[0].mirror,true)
    assert.equal(matches.poses[0].rotate,180)
    const mirrored=await model({size:[1,1,4],pieces:[1,2,3,4].map(n=>({
      block:'pink_petals[facing=north,flower_amount='+n+']',from:[0,0,n-1]}))})
    const reflection=await model({template:{ref:mirrored.ref,mirror:true,at:[0,0,0]}})
    const reflected=await call('survey',{player,ref:reflection.ref,points:[0,1,2,3].map(z=>[0,0,z])})
    assert.deepEqual(reflected.states,['east','south','west','north'].map((side,i)=>
      'pink_petals[facing='+side+',flower_amount='+(i+1)+']'))
    // Three occupied quarters leave a visible gap even though the
    // interaction box encloses the full square.
    const three=await model({size:[1,2,1],pieces:[
      {block:'grass_block',from:[0,0,0]},{block:'pink_petals[facing=north,flower_amount=3]',from:[0,1,0]}]})
    const other=await model({template:{ref:three.ref,mirror:true,at:[0,0,0]}})
    const corners=[[.25,.25],[.25,.75],[.75,.75],[.75,.25]].map(([x,z])=>({eye:[x,3,z],focus:[x,0,z]}))
    const heights=async ref=>(await view({ref,shots:corners,width:96,pick:[.5,.5]})).render.shots
      .map(s=>s.probe.hit.at[1])
    assert.deepEqual(await heights(three.ref),[1,1,1,0])
    assert.deepEqual(await heights(other.ref),[0,1,1,1])
    const template={ref:part.ref,at:[0,0,0],rotate:90}
    const error=await model({template},'UNSUPPORTED_ORIENTATION')
    assert.deepEqual(error.local,[1,0,0])
    const repaired=await model({template:{...template,replace:names.filter((_,k)=>k===0||k===3).map(name=>[name,'tuff'])}})
    assert.equal((await survey({ref:repaired.ref,format:'orientation'})).orientation.blocked,0)
    proof.pass('orientation audit, partial symmetry, skipped search poses, quarter silhouettes and substitutions')
  }
  // A glazed façade can reveal a resource without providing a direct
  // interaction ray. The original structural probe stays on the pane.
  {
    const cell=(z,block)=>({from:[0,0,z],block})
    const lens={eye:[.5,.5,-2],focus:[.5,.5,6],width:160,fov:30,
      coverage:[[[0,0,0],[0,0,0]],[[0,0,3],[0,0,3]]],pick:[.5,.5],occlusion:true,contrast:true}
    const panels=async (first='glass',second='red_stained_glass')=>model({size:[1,1,4],pieces:[
      cell(0,first),cell(1,second),cell(3,'emerald_block')
    ]})
    const {ref}=await panels()
    const base=await view({ref,...lens})
    const plan=await view({ref,...lens,glass:true,materials:1})
    const {ray,coverage}=plan.render
    assert.deepEqual(plan.render.probe,base.render.probe)
    assert.equal(base.render.ray.throughGlass,undefined)
    assert.equal(plan.render.probe.hit.state,'glass')
    assert.deepEqual(ray.throughGlass,{layers:2,stop:'surface',hit:{at:[0,0,3],state:'emerald_block'}})
    const [,behind]=coverage.areas
    assert.equal(behind.pixels,0)
    assert(behind.throughGlass>0)
    assert.equal(behind.throughGlass,behind.isolatedPixels)
    assert.equal(behind.contrast.largest,behind.throughGlass)
    assert.equal(coverage.areas[0].throughGlass,0)
    assert.equal(coverage.materials.total,1)
    assert.deepEqual(coverage.materials.rows[0].slice(0,2),['glass',coverage.surface])
    assert.equal(coverage.unknownBehindGlass,0)
    const narrow=await panels('glass_pane','air')
    assert.equal((await view({ref:narrow.ref,...lens,glass:true})).render.ray.throughGlass.layers,1)
    const img={player,ref,...lens,mode:'camera',studioLight:true,image:true}
    const [,opaque]=await capture(img,'opaque')
    const [frame,tinted]=await capture({...img,glass:true},'window')
    assert.deepEqual(frame.probe,base.render.probe)
    assert(!opaque.equals(tinted))
    assert((await capture({...img,glass:true}))[1].equals(tinted))
    const [a,b]=await Promise.all(['glass','emerald_block'].map(block=>model({size:[1,1,1],pieces:[cell(0,block)]})))
    const layers=[{ref:a.ref},{ref:b.ref,origin:[0,0,3]}]
    const hole=await view({...lens,scene:layers,glass:true})
    assert.equal(hole.render.ray.throughGlass.stop,'unknown')
    assert(hole.render.coverage.unknownBehindGlass>0)
    assert.equal(hole.render.coverage.areas[1].throughGlass,0)
    const wall=await model({size:[1,1,10],pieces:[{...cell(0,'glass'),to:[0,0,8]},cell(9,'emerald_block')]})
    const limit=await view({ref:wall.ref,...lens,glass:true})
    assert.equal(limit.render.ray.throughGlass.stop,'layerLimit')
    assert(limit.render.coverage.layerLimitPixels>0)
    await call('view',{player,ref,mode:'map',glass:true},'CAMERA_OR_ISO_REQUIRED')
    proof.pass('clear, tinted and pane visibility separated from direct hits, layer caps and unknowns')
    const grate=await panels('waxed_oxidized_copper_grate','glass')
    const grill={...lens,mode:'camera',ref:grate.ref,cutouts:true,glass:true,studioLight:true}
    const [regular,png]=await capture(grill,'grate')
    const [smooth,aa]=await capture({...grill,samples:4},'grate-aa')
    assert.deepEqual(smooth.sampling,{image:4,evidence:'center'})
    assert.deepEqual(smooth.coverage,regular.coverage)
    assert.deepEqual(smooth.probe.hit.at,[0,0,0])
    assert.equal(smooth.ray.optical.openings,1)
    assert.deepEqual(smooth.ray.optical.hit.at,[0,0,3])
    const [mesh,prize]=regular.coverage.areas
    assert(mesh.pixels>mesh.opticalPixels&&mesh.opticalPixels>0)
    assert(prize.opticalPixels>0&&prize.opticalPixels<prize.isolatedPixels)
    assert.equal(prize.pixels,0)
    assert.equal(prize.blocked,prize.isolatedPixels)
    assert.equal(prize.contrast.parts,9)
    const only=(...only)=>({only})
    const targets={...grill,coverage:[only('glass'),only('emerald_block'),only('glass','emerald_block'),
      {area:lens.coverage[0],only:['glass']},only('waxed_oxidized_copper_grate[*]')],blockers:2}
    const [pane,emerald,both,absent,front]=(await view(targets)).render.coverage.areas
    assert(pane.opticalPixels>emerald.opticalPixels)
    assert.equal(both.opticalPixels,pane.opticalPixels)
    assert.equal(both.contrast.parts,9)
    assert.equal(emerald.opticalPixels,prize.opticalPixels)
    assert.equal(emerald.isolatedPixels,prize.isolatedPixels)
    assert.deepEqual(emerald.blockers,[[[0,0,0],'waxed_oxidized_copper_grate[waterlogged=false]',prize.blocked,0,0]])
    assert.equal(pane.blockers[0][3],pane.blocked)
    assert.equal(pane.blockers[0][4],0)
    assert.equal(front.pixels,mesh.pixels)
    assert.equal(absent.isolatedPixels,0)
    await view({...grill,coverage:[only()]},'COVERAGE_FILTER_LIMIT')
    await view({...grill,coverage:[only('air')]},'SURFACE_REQUIRED')
    await view({...grill,coverage:[only('bad_block')]},'INVALID_STATE')
    assert(!aa.equals(png))
    assert((await capture({...grill,samples:4}))[1].equals(aa))
    const tree=await panels('azalea_leaves','air')
    const filtered=(await view({...grill,ref:tree.ref})).render
    const gem=filtered.coverage.areas[1]
    assert(gem.pixels===0&&gem.opticalPixels>0&&gem.opticalPixels<gem.isolatedPixels)
    const gap=await model({size:[1,1,1],pieces:[cell(0,'copper_grate')]})
    const aperture=await view({...lens,cutouts:true,scene:[{ref:gap.ref},{ref:b.ref,origin:[0,0,3]}]})
    assert.equal(aperture.render.ray.optical.stop,'unknown')
    assert.equal(aperture.render.coverage.areas[1].opticalPixels,0)
    const hidden=await view({...lens,coverage:[only('emerald_block')],scene:[{ref:gap.ref},{ref:b.ref,origin:[0,0,3]}]})
    assert(hidden.render.coverage.areas[0].isolatedUnknown>0)
    assert.equal(hidden.render.coverage.areas[0].isolatedPixels,0)
    const opaqueGap=await view({...lens,coverage:[lens.coverage[1]],blockers:1,scene:[{ref:gap.ref},{ref:b.ref,origin:[0,0,3]}]})
    const [barrier]=opaqueGap.render.coverage.areas[0].blockers
    const reveal=async(uncover,opts={})=>(await view({...grill,coverage:[only('emerald_block')],uncover,...opts})).render.uncover
    const slabs=['dark_prismarine_slab[type=bottom]','dark_prismarine_slab[type=top]']
    const bothLayers=await reveal({max:2,variants:[...slabs,'stone']})
    assert.equal(bothLayers.cells.length,2)
    assert.deepEqual(bothLayers.gain,[prize.isolatedPixels])
    const short=await reveal({max:1})
    assert.deepEqual(short.gain,[0])
    assert.equal(short.deeper,prize.blocked)
    for(const result of [
      await reveal({max:2,within:only('glass')}),
      await reveal({max:2},{coverage:[only('emerald_block'),only('glass')]})
    ]){
      assert.deepEqual(result.cells,[])
      assert.equal(result.excluded,prize.blocked)
    }
    const blind=await reveal({max:2},{coverage:[lens.coverage[1]],ref:opaqueGap.ref})
    assert.equal(blind.unknown,barrier[2])
    assert.deepEqual(blind.cells,[])
    for(const max of [0,9])await view({...grill,uncover:{max}},'BLOCKER_LIMIT')
    await view({...grill,uncover:{max:2},width:1024},'OCCLUSION_LIMIT')
    await view({...grill,uncover:{max:2},coverage:undefined},'COVERAGE_REQUIRED')
    for(const variants of [['air'],['stone','minecraft:stone'],['missing_cell']]){
      await view({...grill,uncover:{max:2,variants}},'INVALID_VARIANT')
    }
    await view({...grill,uncover:{max:2,variants:slabs},width:640},'OCCLUSION_LIMIT')
    const protectedNew=await reveal({max:2,variants:slabs},{coverage:[only('emerald_block'),only('dark_prismarine_slab[*]')]})
    assert(protectedNew.variants.every(t=>t.gain[0]===0))
    assert.deepEqual(bothLayers.variants[2].cells,[])
    for(const [i,slab]of slabs.entries()){
      const predicted=bothLayers.variants[i]
      assert.equal(predicted.sameCells,true)
      const pair=await panels(slab,slab)
      const evaluation=(await view({...lens,ref:pair.ref})).render.coverage.areas[1]
      assert(evaluation.pixels>0&&evaluation.pixels<prize.isolatedPixels)
      assert.deepEqual(predicted.gain,[evaluation.pixels])
      // A top half at the same coordinate as a bottom half could
      // occlude previously visible rays. Such changes must be excluded.
      const flipped=await reveal({max:2,variants:[slabs[1-i]]},{ref:pair.ref})
      assert(flipped.gain[0]>0)
      assert.equal(flipped.variants[0].gain[0],0)
    }
    proof.pass('occluder chains, half-block alternatives and protected silhouettes')
    assert(barrier[2]>0)
    assert.deepEqual(barrier.slice(3),[0,barrier[2]])
    assert(aperture.render.coverage.unknownBehind>0)
    await view({...grill,samples:2},'INVALID_SAMPLES')
    await view({...grill,samples:4,image:false},'IMAGE_REQUIRED')
    await view({ref,width:1025},'INVALID_WIDTH')
    await view({ref,mode:'map',width:513},'INVALID_WIDTH')
    const shot={eye:lens.eye,focus:lens.focus}
    await view({ref,width:1024,shots:[shot,shot,shot]},'CAMERA_LIMIT')
    const big=await view({ref:grate.ref,width:1024,...shot,pick:[.5,.5],image:false})
    assert.deepEqual([big.render.width,big.render.height],[1024,576])
    proof.pass('procedural cutouts, unknown rear, identical geometric evidence with four image samples',
        {direct:prize.pixels,through:prize.opticalPixels,alone:prize.isolatedPixels})
  }
  {
    // Equal visible counts can conceal a shifted silhouette. Verify every
    // pixel against a frozen baseline and explicitly exclude unknowns.
    const marker=async(x,block='stone')=>model({size:[3,2,1],pieces:[{from:[x,0,0],block}]})
    const start=await marker(0),end=await marker(2)
    const args={ref:end.ref,before:start.ref,coverage:[[[0,0,0],[2,1,0]]],eye:[1.5,.5,-5],focus:[1.5,.5,1]}
    const compared=(await view(args)).render
    assert.deepEqual(compared.before.ref,start.ref)
    const sign=compared.coverage.areas[0]
    assert.equal(sign.delta.gained,sign.pixels)
    assert.equal(sign.delta.lost,sign.pixels)
    assert.equal(sign.delta.replaced,0)
    assert(sign.pixels>20)
    const recolored=await marker(0,'oak_planks')
    const repaint=(await view({...args,ref:recolored.ref})).render.coverage.areas[0].delta
    assert.equal(repaint.replaced,sign.pixels)
    const changes={...args,image:'changes'}
    assert.deepEqual((await inspectPixels(changes)).coverage,compared.coverage)
    await inspectPixels({...changes,ref:recolored.ref,coverage:undefined})
    await inspectPixels({...changes,ref:recolored.ref,coverage:[{only:['stone']}]})
    await view({...changes,before:undefined},'BEFORE_REQUIRED')
    await view({...changes,coverage:args.coverage.concat(args.coverage)},'AMBIGUOUS_TARGET')
    await view({...changes,coverage:[],image:'visibility'},'ONE_TARGET_REQUIRED')
    const paintDelta=(await view({...args,ref:recolored.ref,coverage:[{only:['stone']},{only:['oak_planks']}]})).render.coverage.areas
    assert.equal(paintDelta[0].delta.lost,sign.pixels)
    assert.equal(paintDelta[1].delta.gained,sign.pixels)
    assert.equal(paintDelta[0].pixels,0)
    assert.equal(repaint.lost+repaint.gained+repaint.uncertain,0)
    const exact=(await view({...args,before:end.ref})).render.coverage
    assert.deepEqual(exact.delta,{lost:0,gained:0,replaced:0,uncertain:0})
    const small=await model({size:[1,1,1],pieces:[{from:[0,0,0],block:'air'}]})
    await view({...args,before:small.ref},'VIEW_BOUNDS_MISMATCH')
    const missing=await survey({scene:[{ref:small.ref},{ref:small.ref,origin:[2,1,0]}]})
    const partial=(await view({...args,ref:missing.ref,before:end.ref})).render.coverage
    assert(partial.delta.uncertain>=sign.pixels)
    assert.equal(partial.delta.lost,0)
    await inspectPixels({...changes,ref:missing.ref,before:end.ref})
    proof.pass('pixel-aligned changes separate moved silhouette, material and unknowns',sign.delta)
  }
  {
    const make=x=>model({size:[63,8,7],origin:[-64,5,-12],pieces:[{from:[x,1,1],block:'copper_block'}]})
    const a=await make(10),b=await make(52)
    await view({ref:a.ref,fit:true},'INVALID_CAMERA')
    for(const yaw of [0,180]){
      const raw={ref:b.ref,mode:'iso',angle:[yaw,0],image:false}
      const wide=(await view(raw)).render
      const zoom=(await view({...raw,fit:true,pick:[.5,.5],coverage:[[[-12,6,-11],[-12,6,-11]]]})).render
      assert(zoom.coverage.surface>wide.coverage.surface*100)
      assert.deepEqual(zoom.probe.hit.at,[-12,6,-11])
      const union=(await view({...raw,fit:true,before:a.ref})).render
      assert(union.fit.unitsPerPixel>zoom.fit.unitsPerPixel*42)
      assert(union.coverage.delta.gained>0&&union.coverage.delta.lost>0)
      assert.equal(union.coverage.delta.gained,union.coverage.delta.lost)
    }
    proof.pass('tight iso framing keeps old and new geometry across negative world coordinates')
  }
  // A repeated staircase must be traversable in both directions after each
  // transformation. Its marks survive the rotation and negative world origin.
  {
    const path=(v,e)=>call('path',{player,...v},e)
    const stairs=await model({size:[5,6,1],marks:{low:[0,1,0],high:[4,3,0]},pieces:[
      {from:[0,0,0],to:[4,0,0],block:'cobblestone'},
      {from:[1,1,0],block:'stone_stairs[facing=east]'},
      {from:[2,1,0],to:[4,1,0],block:'stone'},
      {from:[2,2,0],block:'stone_stairs[facing=east]'},
      {from:[3,2,0],to:[4,2,0],block:'stone'}
    ]})
    for(const rotate of [0,90,180,270]){
      const {ref}=await model({template:{ref:stairs.ref,pivot:'low',at:[-7,16,5],rotate,mirror:true}})
      const up=await path({ref,from:'low',at:'high'})
      assert.deepEqual(up.from,[-7,16,5])
      assert.deepEqual(up.path.map(p=>p[1]),[17,18,18,18])
      assert.equal(up.source,'simulation')
      const down=await path({ref,from:'high',at:['low','high']})
      assert.equal(down.reached,2)
      assert.deepEqual(down.paths.map(p=>p.steps),[4,0])
      assert(!down.paths[0].path)
      assert.equal(down.paths[0].ticks,up.ticks)
    }
    await path({ref:stairs.ref,from:'low',at:'high',bridge:true},'LEVEL_FLOOR_REQUIRED')
    await path({ref:stairs.ref,from:'low',at:'unknown'},'UNKNOWN_MARK')
    await path({ref:stairs.ref,from:'low',at:Array(17).fill('high')},'INVALID_ARGUMENTS')
    await path({ref:stairs.ref,from:'low',at:[6,1,0]},'DESTINATION_OUT_OF_RANGE')
    const island=await model({size:[1,3,1],pieces:[{from:[0,0,0],block:'stone'}]})
    const layers=[0,5].map(x=>({ref:island.ref,origin:[x,-2,3]}))
    const gap=await survey({scene:layers})
    const trip={from:[0,-1,3],at:[5,-1,3]}
    await path({ref:gap.ref,...trip,bridge:true},'NO_KNOWN_PATH')
    const {ref}=await survey({scene:layers,assumeAir:true})
    const dry=await path({ref,...trip},'NO_KNOWN_PATH')
    assert.equal(dry.source,'simulation')
    const proposed=await path({ref,...trip,bridge:true})
    assert(proposed.hypothetical&&proposed.assumedAir===12)
    assert.equal(proposed.missing,4)
    assert.deepEqual(proposed.runs,[[[1,-2,3],[4,-2,3]]])
    assert.equal(proposed.path.length,5)
    await path({ref,...trip},'NO_KNOWN_PATH')
    // Spending one block and taking a detour beats the exposed shortcut.
    const {ref:deck}=await model({size:[6,3,3],pieces:[
      {from:[0,0,0],to:[0,0,2],block:'stone'},
      {from:[5,0,0],to:[5,0,2],block:'stone'},
      {from:[1,0,2],to:[4,0,2],block:'stone'},
      {from:[3,0,2],block:'air'},
      {from:[2,2,1],block:'glass'}
    ]})
    const route={ref:deck,from:[0,1,0],at:[[5,1,0],[3,1,2],[0,1,2]],bridge:true}
    const batch=await path(route)
    assert.equal(batch.reached,2)
    assert.deepEqual(batch.paths.map(r=>[r.missing,r.steps]),[[1,9],[undefined,undefined],[0,2]])
    assert.deepEqual(batch.paths[0].runs,[[[3,0,2],[3,0,2]]])
    assert.equal(batch.paths[1].reason,'landing')
    assert.equal(batch.paths[0].path,undefined)
    assert.deepEqual(await path(route),batch)
    proof.pass('four rotated stair ascents and descents, material-first routing, missing versus simulated air')
  }
  const {base,part,variant}=await design(call,player)
  assert(base.kept&&base.plan.targeted>4096)
  assert.equal(base.plan.outsideStudioPalette,0)
  const catalog=ref=>survey({ref,format:'marks',limit:64})
  const {marks}=await catalog(base.ref)
  assert.equal(base.plan.marks,36)
  assert.deepEqual((await catalog(variant.ref)).marks,marks)
  assert.deepEqual(marks['e.entry'],[44,4,22])
  assert.deepEqual(marks['e.sign'],[[40,11,22],[40,13,22]])
  assert.deepEqual(marks['e.front'].eye,[55.5,5.62,22.5])
  const first=await survey({ref:base.ref,format:'marks',limit:3})
  assert.equal(first.next,3)
  assert.equal(first.total,36)
  const next=await survey({ref:base.ref,format:'marks',limit:64,offset:first.next})
  assert.deepEqual({...first.marks,...next.marks},marks)
  const pose={ref:base.ref,at:[-51,70,-13],pivot:'n.entry',rotate:90,mirror:true}
  const turned=await model({template:pose})
  const points=(await catalog(turned.ref)).marks
  assert.deepEqual(points['n.entry'],pose.at)
  assert.deepEqual(points['n.front'].eye,[-39.5,71.62,-12.5])
  assert.deepEqual(points['n.right'],[[-58,71,-21],[-51,81,-15]])
  const framed={ref:turned.ref,shots:['n.front'],coverage:['n.sign','n.lamp']}
  const manual={...framed,shots:[points['n.front']],coverage:[points['n.sign'],[points['n.lamp'],points['n.lamp']]]}
  assert.deepEqual((await view(framed)).render,(await view(manual)).render)
  const filtered=(area)=>[{area,only:['sea_lantern','lantern[*]']}]
  assert.deepEqual((await view({...framed,coverage:filtered('n.lamp'),marksFrom:turned.ref})).render.shots,
    (await view({...manual,coverage:filtered(manual.coverage[1])})).render.shots)
  await view({...framed,shots:['n.entry']},'MARK_TYPE')
  await view({...framed,coverage:['wrong']},'UNKNOWN_MARK')
  await view({...framed,marksFrom:part.ref},'UNKNOWN_MARK')
  await model({template:{...pose,pivot:'n.sign'}},'MARK_TYPE')
  await model({template:pose,marks:{'n.entry':[0,0,0]}},'DUPLICATE_MARK')
  await model({template:pose,marks:{cell:[2147483647,0,0]}},'INVALID_MARK')
  await model({template:pose,marks:{bad:{eye:[0,0,0],focus:[0,0,0]}}},'INVALID_MARK')
  await model({template:pose,marks:Object.fromEntries(Array.from({length:29},(_,i)=>[i,[0,0,0]]))},'MARK_LIMIT')
  proof.pass('36 named anchors, views and regions follow nested pivots, rotation and reflection')
  const {connectivity}=await survey({ref:base.ref,format:'components'})
  assert.equal(connectivity.count,1,JSON.stringify(connectivity))
  assert.equal(connectivity.blocks,base.plan.targeted)
  const {support}=await survey({ref:base.ref,format:'support'})
  assert.equal(support.unstable+support.unresolved,0)
  {
    const bounds={origin:base.origin,size:base.size},scene={fill:'air'}
    await survey({...bounds,scene:{fill:'unknown_material'}},'UNKNOWN_BLOCK')
    await survey({...bounds,scene:{...scene,extra:true}},'INVALID_ARGUMENTS')
    await view({...bounds,mode:'iso',scene},'INVALID_SCENE')
    const blank=await survey({...bounds,scene})
    assert.equal(blank.source,'simulation')
    for(const partition of ['true','multi',{batch:null}]){
      await compare(blank.ref,base.ref,{partition},'INVALID_ARGUMENTS')
    }
    const preview=await call('compare',{player,ref:blank.ref,against:base.ref,partition:'batch'})
    assert.deepEqual(preview.changes,[])
    assert.equal(preview.compared,45*31*45)
    assert.equal(preview.changed,base.plan.targeted)
    assert.equal(preview.regions.length,1)
    const [region]=preview.regions
    assert(region.packets>=3&&region.deltaSha256.length===64)
    assert.equal(region.op,'apply')
    assert.equal(region.adds,base.plan.targeted)
    const singles=await compare(blank.ref,base.ref,{partition:true})
    assert(singles.regions.length>=3&&singles.regions.every(r=>r.changes<=4096))
    proof.pass('air simulation and multi-packet plan',singles.regions.length,'groups to one,',region.packets,'packets')
  }
  const c=await compare(base.ref,variant.ref,{partition:true})
  assert.equal(c.regions.reduce((n,r)=>n+r.changes,0),c.changed)
  assert(c.changed>100&&c.changed<base.plan.targeted/4)
  assert(c.regions.every(r=>!r.removes&&!r.adds&&r.deltaSha256.length===64))
  assert.deepEqual((await compare(base.ref,variant.ref,{partition:true})).regions,c.regions)
  const works=await compare(base.ref,variant.ref,{visits:true})
  assert.deepEqual(works.regions,c.regions)
  assert(works.visits.minimum && works.visits.route.length===1)
  assert.deepEqual(works.visits.route[0].regions,c.regions.map((_,i)=>i))
  const platform=await model({keep:true,origin:[-60,1,-1],size:[121,3,3],
    pieces:[{from:[0,0,0],to:[120,0,2],block:'stone'}]})
  const beacons=await model({template:{ref:platform.ref,at:platform.origin},pieces:
    [0,32,88,120].map(i=>({block:'glowstone',from:[i,1,1]}))})
  const route=async visits=>(await compare(platform.ref,beacons.ref,{visits})).visits
  const auto=await route(true)
  assert(auto.minimum&&auto.route.length===2)
  assert.deepEqual((await route([[0,2,0]])).uncovered,[0,1])
  const proposed=[[-12,2,-1],[12,2,-1]]
  const sites=await route(proposed)
  assert(sites.minimum&&sites.route.length===2)
  assert.deepEqual(sites.route.map(s=>s.at),proposed)
  assert.deepEqual((await route([[-11,2,-1],[11,2,-1]])).uncovered,[0,1])
  await compare(platform.ref,beacons.ref,{visits:[]},'INVALID_WORK_POSITIONS')
  proof.pass('two-site cover, exact Studio boundary, gaps and unreachable regions')
  await model({patch:{from:base.ref,to:variant.ref}},'PATCH_REQUIRES_LIVE')
  const crop={origin:[14,0,0],size:[17,16,11]}
  const cut=await model({extract:{ref:base.ref},...crop,keep:true})
  assert(cut.kept&&cut.plan.targeted>=part.plan.targeted)
  const mirror=async ref=>model({template:{ref,at:[30,0,0],mirror:true}})
  const reversed=await mirror(cut.ref)
  const twice=await mirror(reversed.ref)
  assert((await compare(cut.ref,twice.ref)).equal)
  const coverage=[[[14,3,0],[30,15,7]],[[37,1,14],[44,15,30]],[[14,1,37],[30,15,44]],[[0,1,14],[7,15,30]],[[2,15,6],[41,30,39]]]
  const atlas={ref:base.ref,mode:'iso',width:320,angle:'auto',fit:true,coverage,occlusion:true,studioLight:true}
  const [chosen,rgb]=await capture(atlas,"garden")
  const [repeat,again]=await capture({...atlas,angle:chosen.angle})
  assert.equal(chosen.selection.candidates,32)
  assert.equal(chosen.selection.coarseWidth,64)
  assert.deepEqual(chosen.selection.neverSampled,[])
  const checkChoice=(await view({...atlas,image:false,studioLight:false})).render
  assert.deepEqual(checkChoice.angle,chosen.angle)
  assert.deepEqual(chosen.coverage,repeat.coverage)
  assert(rgb.equals(again))
  assert(chosen.coverage.areas.every(a=>a.pixels>0))
  const shots=[{eye:[-20,21,-24],focus:[22,11,22]},{eye:[22,8,-9],focus:[22,11,23]},
    {eye:[22,6,9],focus:[23,18,23]},{eye:[46,32,54],focus:[22,12,22]}]
  const panel={ref:base.ref,mode:'camera',width:320,shots,coverage,occlusion:true,pick:[.5,.5]}
  const metrics=await client.callTool({name:'mc_view',arguments:{player,...panel}})
  assert(!metrics.content.some(c=>c.type==='image'))
  const [sheet]=await capture({...panel,studioLight:true},"garden-cameras")
  const [night]=await capture({...panel,studioLight:'night'},"garden-night")
  assert.equal(night.blockLight,"predictedInVolume")
  assert.equal(night.night,true)
  assert.deepEqual(night.shots,sheet.shots)
  if(process.env.TICKBRIDGE_DESIGN_OUT){
    const studio={ref:base.ref,mode:'iso',fit:true,angle:[135,21],width:768,samples:4,cutouts:true,glass:true,studioLight:true}
    await capture(studio,'garden-day-hd')
    await capture({...studio,studioLight:'night'},'garden-night-hd')
    await capture({...studio,mode:'camera',fit:false,angle:undefined,width:512,shots},'garden-cameras-hd')
  }
  const lamp=await model({size:[4,1,1],origin:[-4,9,-3],pieces:[
    {block:'torch',from:[0,0,0],to:[0,0,0]},{block:'tinted_glass',from:[2,0,0],to:[2,0,0]}
  ]})
  const sample={ref:lamp.ref,points:[-4,-3,-2,-1,0].map(x=>[x,9,-3])}
  const lit=await survey({...sample,format:'light'})
  assert.deepEqual(lit.blockLight,[14,13,0,0,null])
  assert.deepEqual(lit.possibleMax,[14,14,0,14,null])
  assert.deepEqual((await call('survey',{player,...sample})).states,lit.states)
  await survey({ref:lamp.ref,format:'light'},'LIGHT_POINTS_REQUIRED')
  assert.equal(sheet.width,640)
  assert.equal(sheet.height,360)
  assert.deepEqual(sheet.shots,metrics.structuredContent.render.shots)
  for(const s of sheet.shots){
    assert.equal(s.surface+s.exited+s.unknown+s.outside,320*180)
    for(const a of s.areas){
      assert.equal(a.isolatedPixels,a.pixels+a.blocked)
      assert.equal(a.blockedByUnknown+a.isolatedUnknown,0)
    }
  }
  assert(sheet.shots.some(s=>s.areas.some(a=>a.firstBlocker)))
  proof.pass('garden',base.plan.targeted,'connected cells,',c.changed,'revised,',chosen.angle,'repeatable four-view coverage')
  const facade=await inspectGate(call,player,base)
  proof.pass({gateBefore:facade.before.render.shots.map(s=>s.areas[0].pixels),gateAfter:facade.report.render.shots.map(s=>s.areas[0].pixels)})
  const revised=await compare(base.ref,facade.report.ref,{partition:true})
  assert.equal(revised.changed,6)
  assert.equal(revised.regions[0].removes,6)
  assert.equal((await survey({ref:facade.report.ref,format:'support'})).support.unstable,0)
  for(const [name,ref] of [['before',base.ref],['after',facade.report.ref]]){
    const [frame]=await capture({...facade.camera,width:288,ref,studioLight:true},'gate-'+name)
    assert.equal(frame.shots.length,3)
  }
  const facadeView={...facade.camera,coverage:facade.camera.coverage.slice(0,1),width:288,studioLight:true}
  const sight=await inspectPixels({...facadeView,ref:base.ref,image:'visibility'},'gate-visibility')
  const gains=await inspectPixels({...facadeView,ref:facade.report.ref,before:base.ref,image:'changes'},'gate-changes')
  assert(gains.shots.every(s=>s.areas[0].delta.gained>0))
  assert(sight.shots.every(s=>s.areas[0].blocked>0))
  {
    // Removing the most frequent blocker can free fewer pixels than
    // removing its runner-up. Predict both before deriving either edit.
    const [west,middle]=facade.before.render.shots.map(s=>s.areas[0].blockers)
    assert(west[0][2]>west[1][2]&&west[0][3]<west[1][3])
    const air=await model({size:[1,1,1],pieces:[{from:[0,0,0],block:'air'}]})
    const gain=async(i,entries)=>{
      const scene=[{ref:base.ref},...entries.map(([origin])=>({ref:air.ref,origin,overlay:true}))]
      const {render:{shots}}=await view({scene,before:base.ref,coverage:[facade.camera.coverage[0]],
        shots:[facade.camera.shots[i]],width:facade.camera.width})
      const {gained,lost,uncertain,replaced}=shots[0].areas[0].delta
      assert.equal(lost+uncertain+replaced,0)
      return gained
    }
    for(const [i,entries] of [west,middle].entries()){
      for(const row of entries)assert.equal(await gain(i,[row]),row[3])
    }
    const combined=await gain(1,middle)
    assert(combined>middle[0][3]+middle[1][3])
    proof.pass('single-block gains match four independent previews, joint edit exposes additional pixels',combined)
  }
  {
    const {fit,camera,visible}=await adaptGates(call,player,base,base.ref,facade.plan)
    assert.equal(fit.source,'simulation')
    assert.equal((await compare(base.ref,fit.ref)).changed,41)
    const {support}=await survey({ref:fit.ref,format:'support'})
    assert.equal(support.unresolved+support.unstable,0)
    await capture({...camera,width:320,studioLight:true},'refit')
    proof.pass('refit rotated gates, preserve special crest',visible)
    proof.pass('mirrored components, exact and approximate matches, gaps and protected local changes',await insets(call,player))
  }
  const source=await model({size:[2,1,1],pieces:[
    {from:[0,0,0],block:'sandstone_stairs[facing=west,half=top,shape=outer_left]'},
    {from:[1,0,0],block:'sandstone_stairs[facing=south]'}
  ]})
  const template={ref:source.ref,at:[0,0,0],mirror:true,replace:[['sandstone_stairs[*]','spruce_stairs[*]']]}
  const reskin={from:[0,0,0],to:[1,0,0],only:['spruce_stairs[half=top,*]'],block:'stone_stairs[*]'}
  const painted=await model({template,pieces:[reskin]})
  const {runs}=await survey({ref:painted.ref,format:'runs'})
  assert.equal(runs.length,2)
  assert.match(runs[0][2],/^spruce_stairs.*facing=south.*half=bottom/)
  assert.match(runs[1][2],/^stone_stairs.*facing=east.*half=top.*shape=outer_right/)
  await model({template,pieces:[{...reskin,block:'stone_slab[*]'}]},'INCOMPATIBLE_PROPERTIES')
  await model({template,pieces:[{...reskin,only:undefined}]},'MASK_REQUIRED')
  await model({template:{...template,replace:[...template.replace,['sandstone_stairs','gold_block']]}},'DUPLICATE_STATE')
  proof.pass('state masks, property preservation and handedness through a mirror')
  const blank=await model({size:[1,1,1],pieces:[{from:[0,0,0],block:'air'}],keep:true})
  const rock=await model({size:[1,1,1],pieces:[{from:[0,0,0],block:'stone'}],keep:true})
  const target=[0,0,3]
  const scene=[{ref:blank.ref},{ref:rock.ref,origin:target}]
  const gap=await survey({scene})
  assert.equal(gap.unknown,2)
  assert.equal((await survey({ref:gap.ref,format:'orientation'})).orientation.unknown,2)
  const unknownFit=(await view({ref:gap.ref,mode:'iso',angle:[90,0],image:false,fit:true})).render
  assert(unknownFit.coverage.unknown>unknownFit.coverage.surface)
  assert(unknownFit.fit.includesUnknown)
  await survey({scene:[{ref:rock.ref,overlay:true}]},'OVERLAY_REQUIRES_MODEL')
  await survey({scene:[{ref:gap.ref},{ref:rock.ref,overlay:true,origin:[0,0,1]}]},'UNKNOWN_UNDERLAY')
  await survey({scene:[{ref:gap.ref},{ref:gap.ref,overlay:true}]},'OVERLAY_REQUIRES_MODEL')
  await survey({scene:[{ref:gap.ref},{ref:rock.ref,overlay:true,transparentAir:true}]},'OVERLAY_REQUIRES_MODEL')
  const assumed=await survey({scene,assumeAir:true})
  const shot={eye:[.5,.5,-1],focus:[.5,.5,3],coverage:[[target,target]],occlusion:true,pick:[.5,.5]}
  const blocked=(await view({ref:gap.ref,...shot,materials:1})).render
  assert.equal(blocked.coverage.materials.total,0)
  assert.equal((await survey({ref:gap.ref,format:'materials'})).materials.blocks,1)
  assert.equal(blocked.ray.stop,'unknown')
  assert.deepEqual(blocked.eyeOutside,[0])
  assert(Math.abs(blocked.ray.entryDistance-1)<.01)
  assert.equal(blocked.probe.hit.state,null)
  assert.equal(blocked.coverage.areas[0].pixels,0)
  assert(blocked.coverage.areas[0].blockedByUnknown>0)
  await inspectPixels({...shot,ref:gap.ref,image:'visibility'})
  await view({ref:assumed.ref,...shot,uncover:{max:2}},'ASSUMED_LAYER')
  await view({ref:assumed.ref,...shot,extract:{}},'ASSUMED_LAYER')
  const incomplete=(await view({ref:gap.ref,...shot,extract:{}})).render.extract
  assert.equal(incomplete.cells,0)
  assert(incomplete.unknownPixels>0)
  const protectedGap=(await view({ref:gap.ref,shots:[
    {eye:[.5,.5,6],focus:shot.focus},{eye:shot.eye,focus:shot.focus}],extract:{protectLast:1}})).render.extract
  assert.equal(protectedGap.reason,'UNOBSERVED_VIEW')
  assert.equal(protectedGap.ref,undefined)
  const seen=(await view({ref:assumed.ref,...shot})).render
  assert.deepEqual(seen.probe.hit.at,target)
  assert.deepEqual(seen.ray.normal,[0,0,-1])
  assert.equal(seen.coverage.areas[0].pixels,blocked.coverage.areas[0].blockedByUnknown)
  assert.equal((await compare(gap.ref,gap.ref)).equal,null)
  await compare(gap.ref,gap.ref,{partition:true},'INCOMPLETE_DELTA')
  await compare(gap.ref,assumed.ref,{partition:true},'ASSUMED_LAYER')
  await model({extract:{ref:gap.ref}},'UNLOADED')
  await model({extract:{ref:assumed.ref}},'ASSUMED_LAYER')
  const overGap={pieces:[{from:[0,0,1],block:'copper_block'}]}
  await model({ref:assumed.ref,...overGap},'ASSUMED_LAYER')
  await model({ref:gap.ref,...overGap},'UNKNOWN_UNDERLAY')
  await survey({scene:[{ref:rock.ref},{ref:blank.ref}]},'SCENE_CONFLICT')
  const probes=(await view({ref:blank.ref,eye:shot.eye,focus:shot.focus,picks:[[0,0],[.5,.5]]})).render
  assert(!probes.coverage)
  assert.deepEqual(probes.picks.map(p=>p.ray.stop),['outside','boundary'])
  await view({ref:blank.ref,eye:shot.eye,focus:shot.focus,occlusion:true},'COVERAGE_REQUIRED')
  await view({ref:blank.ref,...shot},'COVERAGE_BOUNDS')
  await model({extract:{ref:blank.ref},origin:[2147483647,0,0],size:[2,1,1]},'PATCH_BOUNDS')
  await view({ref:blank.ref,...shot,blockers:17},'BLOCKER_LIMIT')
  {
    const origin=[-82,66,-41],size=[163,5,91]
    const save={name:'atlas',player,op:'save',offset:origin}
    await call('schematic',{...save,ref:gap.ref},'INCOMPLETE_SOURCE')
    await call('schematic',{...save,ref:assumed.ref},'ASSUMED_LAYER')
    const box=await survey({origin,size,scene:{fill:'air'}})
    const points=[origin,[0,68,0],[-13,69,2],[80,70,49]]
    const scene=[{ref:box.ref},...points.map(origin=>({ref:rock.ref,origin,overlay:true}))]
    const atlas=await survey({scene})
    await call('schematic',{...save,ref:atlas.ref,component:true},'DETACHED_COMPONENT_REQUIRED')
    assert(!existsSync(files.atlas))
    const result=await call('schematic',{...save,ref:atlas.ref})
    assert.equal(result.source,'simulation')
    assert.equal(result.cells,163*5*91)
    assert.equal(result.geometryOnly,true)
    const bytes=readFileSync(files.atlas)
    assert.equal(bytes.length,result.bytes)
    const a=nbt.simplify(nbt.parseUncompressed(gunzipSync(bytes))).Schematic
    assert.deepEqual([a.Version,a.Width,a.Height,a.Length,a.Offset],[3,...size,origin])
    const ids=new Map(Object.entries(a.Blocks.Palette).map(([v,i])=>[i,v]))
    const expected=new Set(points.map(([x,y,z])=>((y-66)*91+(z+41))*163+(x+82)))
    assert.equal(a.Blocks.Data.length,result.cells)
    for(const [i,index] of a.Blocks.Data.entries()){
      assert.equal(ids.get(index),expected.has(i)?'minecraft:stone':'minecraft:air')
    }
    await call('schematic',{player,op:'load',name:'atlas'},'INVALID_SCHEMATIC')
    const reopened=await survey({scene:'atlas'})
    assert((await compare(atlas.ref,reopened.ref)).equal)
    proof.pass('scene export, independent Sponge NBT and full round trip',result.cells)
  }
  {
    // Stamp at the very end of a scene where a u16 model index wraps.
    const origin=[-230,11,-198],size=[256,64,256]
    const strip=await model({size:[3,2,2],pieces:[{from:[0,0,0],to:[2,0,1],block:'stone'}],
      marks:{deck:[1,0,1],entry:[0,1,1],end:[2,1,1],front:{eye:[1.5,1.3,4],focus:[1.5,.5,1.5]}}})
    const clear=await survey({origin,size,scene:{fill:'air'}})
    const stamps=[{ref:strip.ref,as:'east',at:[255,60,255],rotate:180}]
    const surface={from:[253,60,254],to:[255,60,255],exposed:['north'],only:['stone'],block:'gold_block'}
    const added=await model({ref:clear.ref,stamps,pieces:[surface]})
    assert(added.scene.readOnly&&added.known===4194304&&added.source==='simulation')
    assert.deepEqual(added.draft,{targeted:6,changed:6,removes:0,marks:4})
    assert.equal((await compare(clear.ref,added.ref)).changed,6)
    const corner=[24,71,56]
    const read=ref=>call('survey',{player,ref,points:[origin,corner,[24,71,57]]})
    assert.deepEqual((await read(added.ref)).states,['air','gold_block','stone'])
    const named=await survey({ref:added.ref,format:'marks'})
    assert.deepEqual(named.marks['east.deck'],corner)
    const lens={shots:['east.front'],coverage:['east.deck']}
    const rows=async args=>(await view({...lens,...args})).render.shots
    const front=await rows({ref:added.ref})
    assert(front[0].areas[0].pixels>0)
    assert.deepEqual(await rows({ref:added.ref,marksFrom:added.ref}),front)
    await model({ref:added.ref,stamps},'DUPLICATE_MARK')
    await model({ref:added.ref,stamps,keep:true},'DETACHED_TEMPLATE_REQUIRED')
    const update=await model({ref:added.ref,pieces:[{from:[254,60,254],block:'air'}]})
    assert.deepEqual(update.draft,{targeted:1,changed:1,removes:1,marks:4})
    assert.deepEqual((await read(update.ref)).states,['air','air','stone'])
    assert.equal((await rows({ref:update.ref}))[0].areas[0].pixels,0)
    assert.deepEqual((await read(added.ref)).states,['air','gold_block','stone'])
    proof.pass('4M-cell immutable scene draft, transformed marks and local surface paint')
  }
  const stone=await model({size:[3,1,1],pieces:[{from:[0,0,0],to:[2,0,0],block:'stone'}]})
  const hollow=await model({size:[3,1,1],pieces:[{from:[1,0,0],block:'air'}]})
  const shaped=await survey({scene:[{ref:stone.ref},{ref:hollow.ref,overlay:true}],format:'runs'})
  assert.deepEqual(shaped.runs,[[0,1,'stone'],[1,1,'air'],[2,1,'stone']])
  // Geometry-only readers still see a standard volume. A fresh process
  // can opt into the original sparse mask, pivots, cameras and boxes.
  const key={name:'library',player,component:true}
  const specimen=await model({template:{ref:base.ref,at:[0,0,0]},pieces:[
    {block:'air',from:[0,0,0]}, {block:'omit',from:[1,0,0]}
  ],keep:true})
  const save={...key,op:'save',offset:[-22,-4,-22],ref:specimen.ref}
  const written=await call('schematic',save)
  assert(written.component&&!written.geometryOnly)
  await call('schematic',save,'OUTPUT_EXISTS')
  const raw=gunzipSync(readFileSync(files.library))
  const k=Buffer.from('tickbridge:component_v1')
  const mask=raw.indexOf(k)+k.length+4+32
  assert(mask>k.length+4+32)
  raw[mask]^=1
  writeFileSync(files.stale,gzipSync(raw))
  const restore=await connectNative('--attach',config)
  try {
    const load={...key,op:'load',summary:true,keep:true}
    await restore.call('schematic',{...load,name:'stale'},'INVALID_COMPONENT')
    await restore.call('schematic',{...load,includeAir:true},'DETACHED_COMPONENT_REQUIRED')
    const plain=await restore.call('schematic',{...load,component:false})
    assert.equal(plain.plan.marks,undefined)
    const recovered=await restore.call('schematic',load)
    assert.equal(recovered.plan.targeted,specimen.plan.targeted)
    assert.equal(recovered.plan.targetAir,specimen.plan.targetAir)
    assert.equal(recovered.plan.marks,36)
    assert(recovered.kept && recovered.component)
    assert.deepEqual(recovered.offset,save.offset)
    const camera=await restore.call('view',{player,mode:'camera',ref:recovered.ref,width:160,
      shots:['n.front'],coverage:['n.lamp','n.sign'],image:false})
    const before=await view({ref:specimen.ref,shots:['n.front'],coverage:['n.lamp','n.sign']})
    assert.deepEqual(camera.render.shots,before.render.shots)
    const reopen=await restore.call('model',{player,summary:true,size:[45,31,45],
      pieces:[{from:[0,0,0],to:[1,0,0],block:'gold_block'}]})
    const over=await restore.call('survey',{player,scene:[{ref:reopen.ref},{ref:recovered.ref,origin:[0,0,0],overlay:true}],
      points:[[0,0,0],[1,0,0]]})
    assert.deepEqual(over.states,['air','gold_block'])
    const again=await restore.call('model',{player,summary:true,
      template:{ref:recovered.ref,pivot:'n.entry',at:[-51,70,-13],rotate:90,mirror:true}})
    const againMarks=await restore.call('survey',{player,ref:again.ref,format:'marks',limit:64})
    assert.deepEqual(againMarks.marks,points)
    proof.pass('reopened detached component, 36 marks, air vs gap, image metrics and stale mask refusal')
  }finally{await restore.client.close()}
  assert((await call('model',{player,library:base.ref})).released)
  await survey({ref:base.ref},'STALE_REGION')
  proof.pass('occlusion, holes, frame exits, assumed air, crop and source guards')
  // Three signs at fixed framing. Flat and lit signs cover the same
  // rectangle. Only actual visible surfaces form a contrast boundary.
  const wall={block:'deepslate_bricks',from:[0,0,0],to:[8,4,0]}
  const sign=async(block,split=false)=>{
    const {ref}=await model({size:[9,5,1],pieces:[wall,
      {block,from:[3,2,0],to:[5,2,0]},
      ...split?[{block:'air',from:[4,2,0]}]:[]
    ]})
    return ref
  }
  const front={mode:'camera',width:160,eye:[4.5,2.5,-6],focus:[4.5,2.5,.5],fov:66,
    coverage:[[[3,2,0],[5,2,0]]],contrast:true}
  await view({...front,ref:rock.ref,coverage:undefined},'COVERAGE_REQUIRED')
  const neutral=await sign(wall.block),bright=await sign('ochre_froglight'),split=await sign('ochre_froglight',true)
  const outline=async(ref,studioLight=false)=>(await view({...front,ref,studioLight})).render.coverage.areas[0]
  const plain=await outline(neutral),litPanel=await outline(bright),broken=await outline(split)
  const [[u,v],[w,h]]=plain.bounds
  assert.equal(plain.contrast.largest,(w-u+1)*(h-v+1))
  assert.equal(plain.contrast.surfaceEdges,2*((w-u+1)+(h-v+1)))
  assert.equal(plain.contrast.meanOklab100,0)
  assert.equal(litPanel.pixels,plain.pixels)
  assert(litPanel.contrast.meanOklab100>20)
  assert.equal(broken.contrast.parts,2)
  assert(broken.contrast.noHitEdges>0&&broken.contrast.largest<broken.pixels)
  for(const light of [true,'night']){
    const report=await outline(bright,light)
    const [frame]=await capture({...front,ref:bright,studioLight:light})
    assert.deepEqual(frame.coverage.areas[0],report)
    assert(report.contrast.meanOklab100>(await outline(neutral,light)).contrast.meanOklab100)
    proof.pass({studioLight:light,contour:report.contrast,broken:broken.contrast})
  }
  {
    const {base,result}=await silkport(call,player)
    assert.deepEqual(result.draft,{changed:56507,marks:29,removes:0,targeted:56507})
    const {ref}=result
    const {marks}=await survey({ref,format:'marks'})
    const {extract,...lens}=livery(marks)
    const picked=(await view({ref,...lens,extract})).render.extract
    assert.deepEqual([picked.cells,picked.excludedCells,picked.unprovenCells,picked.pixels],[91,30,3,4884])
    const deck=(await view({ref,...deckLivery(marks)})).render.extract
    assert.deepEqual([deck.cells,deck.unprovenCells,deck.pixels],[84,40,4503])
    assert.equal(deck.protectFromOutside,true)
    const selected={ref:picked.ref,at:picked.origin.map((v,k)=>v-base.origin[k]),replace:[['red_wool','gold_block']]}
    const update=await model({ref,stamps:[selected]})
    assert.deepEqual(update.draft,{changed:picked.cells,marks:29,removes:0,targeted:picked.cells})
    const diff=await compare(ref,update.ref)
    assert.equal(diff.changed,picked.cells)
    const {shots}=(await view({...lens,ref:update.ref,before:ref})).render
    const pixels=shots.map(s=>s.delta.replaced)
    assert.deepEqual(pixels,[1635,3249,0])
    // The approach preview alone missed two reverse pixels at width 384.
    const reverse={...lens,shots:[lens.shots.at(-1)],ref:update.ref,before:ref}
    const again=await view({...reverse,width:384})
    assert.equal(again.render.shots[0].delta.replaced,0)
    assert(shots.every(s=>s.delta.gained+s.delta.lost+s.delta.uncertain===0))
    if(process.env.TICKBRIDGE_DESIGN_OUT){
      const large={ref,mode:'iso',angle:[32,24],fit:true,width:960,samples:4,studioLight:true}
      await capture(large,'silkport-day-hd')
      await capture({...large,studioLight:'night'},'silkport-night-hd')
      const detail={ref,mode:'camera',shots:[lens.shots[0],lens.shots[2]],width:512,studioLight:true,samples:4}
      await capture(detail,'silkport-before')
      await capture({...detail,ref:update.ref},'silkport-after')
      const [mask]=await capture({...detail,ref:update.ref,before:ref,image:'changes',samples:1},'silkport-delta')
      assert.equal(mask.shots[1].delta.replaced,0)
    }
    proof.pass('two approach recolour, rear camera protected',picked.cells,picked.excludedCells,pixels)
  }
}finally{
  await client.close()
  for(const path of Object.values(files))if(existsSync(path))unlinkSync(path)
  unlinkSync(config)
  rmdirSync(folder)
}
proof.finish()
