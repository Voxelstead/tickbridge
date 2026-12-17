import assert from 'node:assert/strict'
import { join,relative } from 'node:path'
import { existsSync,mkdirSync,readFileSync,writeFileSync,copyFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildPack,inspectModel,pngCodec } from '../src/blockbench.mjs'
import { loadConfig,root } from '../src/config.mjs'
import { Paper,offlinePlayer } from '../src/paper.mjs'
import { scratch,ProcessHost,digest } from '../src/fixtures.mjs'
import { clientRuntime } from '../fixtures/client/runtime.mjs'
import { connect } from './client.mjs'

// The visual fixture does not need to open a physical audio device. This
// affects only child processes of this test, leaving system volume unchanged.
process.env.ALSOFT_DRIVERS='null'
const file=join(root,'examples/lantern.bbmodel')
const raw=await inspectModel(file)
const report=[]
function pixels(path){
  const {width:w,height:h,data}=pngCodec().sync.read(readFileSync(path))
  const regions=[{orange:0,cyan:0},{orange:0,cyan:0}]
  for(let y=Math.floor(h*.30);y<h*.88;y++)for(let x=0;x<w;x++){
    if(x>w*.42&&x<w*.58)continue
    const region=regions[Number(x>w/2)]
    const i=4*(w*y+x),r=data[i],g=data[i+1],b=data[i+2]
    if(r>85&&r>1.35*g&&g>1.5*b&&r-b>55)region.orange++
    if(b>75&&g>72&&g>1.55*r&&b>1.7*r&&Math.abs(g-b)<60)region.cyan++
  }
  return {width:w,height:h,left:regions[0],right:regions[1]}
}
function verify(view){
  const min=view.width*view.height*.002
  assert(view.left.orange>min&&view.right.cyan>min&&view.left.orange>view.left.cyan*3&&
    view.right.cyan>view.right.orange*3,'ITEM_VARIANT_MISMATCH')
}
async function proof(id){
  const cfg=loadConfig(id)
  const dir=scratch('camera-'+id)
  const paper=new Paper(cfg)
  let camera=new ProcessHost(dir)
  const path=name=>join(dir,name)
  console.log('Client',cfg.server,relative(root,dir))
  const {client,call}=await connect('--profile',id,'--blockbench',file)
  let expected
  try{
    expected=await call('pack',{version:cfg.server,requestId:'pack-test-'+id})
    assert.equal(expected.sourceHash,raw.sourceHash)
    assert.equal(expected.sha256,buildPack(raw,cfg.server).sha256)
  }finally{await client.close()}
  const swapped=buildPack(raw,cfg.server,true)
  assert.notEqual(expected.sha256,swapped.sha256)
  mkdirSync(path('resourcepacks'))
  for(const [label,pack] of Object.entries({expected,swapped}))
    copyFileSync(join(root,pack.path),path('resourcepacks/'+label+'.zip'))
  const runtime=await clientRuntime(cfg,dir)
  // Both variants stay in the same game directory. Preselection avoids a
  // second reload immediately after joining, while chunks are still arriving.
  const options=label=>writeFileSync(path('options.txt'),[
    'resourcePacks:'+JSON.stringify(['vanilla','file/'+label+'.zip']),
    'version:'+(id==='263'?5023:4786),'pauseOnLostFocus:false','onboardAccessibility:false','soundCategory_master:0.0',
    ...(id==='263'?['graphicsPreset:"custom"','preferredGraphicsBackend:"vulkan"']:[]),
    'renderDistance:4','simulationDistance:5','bobView:false','maxFps:45','enableVsync:false',
    'tutorialStep:none','gamma:0.65','particles:2','guiScale:2','showSubtitles:false','chatVisibility:2'
  ].join('\n')+'\n')
  const wait=async(file,timeout)=>{
    const start=performance.now()
    while(!existsSync(path(file))){
      if(!camera.proc){
        const code=await camera.ended
        throw Object.assign(Error('Client exit '+code+' before '+file),{code})
      }
      assert(performance.now()-start<timeout,'Client did not produce '+file+' in '+relative(root,dir))
      await sleep(100)
    }
  }
  try{
    const lab=await paper.start()
    const command=line=>paper.proc.stdin.write(line+'\n')
    command('time set 6000')
    command('weather clear')
    command('fill -5 -60 4 5 -51 4 minecraft:light_gray_concrete')
    async function launch(resume=false){
      const suffix=resume?'-second':''
      options(resume?'swapped':'expected')
      await camera.launch(runtime.jdk.path,['--enable-native-access=ALL-UNNAMED','-Xms256m','-Xmx2500m',
      '-Dtickbridge.resume='+resume,
      '-XX:ActiveProcessorCount=5','-Dtickbridge.dir='+dir,'-Djava.io.tmpdir='+dir,'-cp',runtime.cp,'PackCamera',
      '--username','LabBob','--uuid',offlinePlayer('LabBob').uuid.replaceAll('-',''),'--version',cfg.server,
      '--versionType','release','--accessToken','0','--gameDir',dir,'--assetsDir',runtime.assets,
      '--assetIndex',runtime.index,'--width','1280','--height','720','--quickPlayMultiplayer','127.0.0.1:'+cfg.port],
      line=>line.length>0,20000)
      await wait('joined'+suffix,125000)
      command('tp LabBob 0.5 -60 0.5 0 0')
      command('item replace entity LabBob weapon.mainhand with minecraft:stick')
      command('item replace entity LabBob weapon.offhand with minecraft:feather')
      await sleep(4500)
      writeFileSync(path('equipped'+suffix),'ready')
    }
    await launch()
    const views={}
    let recovery
    for(const [label,pack] of Object.entries({expected,swapped})){
      try{await wait(label+'.active',95000)}
      catch(error){
        // A Windows client can exit inside native resource teardown. A single
        // new client may load the control while Paper stays alive. Do not retry
        // assertion failures, a missing first capture, or a hash mismatch.
        if(id!=='263'||label!=='swapped'||error.code!==3221225477)throw error
        verify(views.expected)
        recovery={failed:'client-reload',exitCode:error.code}
        console.log('Native client reload failed. Rejoining the same Paper boot with the control pack.')
        camera=new ProcessHost(dir)
        await launch(true)
        await wait(label+'.active',95000)
      }
      const active=readFileSync(path(label+'.active'),'utf8')
      assert.equal(active,pack.sha256)
      const image=path('screenshots/'+label+'.png')
      views[label]={source:'client',active,at:Date.now(),image:relative(root,image),sha256:digest(image),...pixels(image)}
      console.log(label,views[label].left,views[label].right)
    }
    assert.equal(paper.boots,1)
    assert.equal(paper.runId,lab.runId)
    assert.equal(paper.phase,'ready')
    verify(views.expected)
    assert.throws(()=>verify(views.swapped),/ITEM_VARIANT_MISMATCH/)
    verify({...views.swapped,left:views.swapped.right,right:views.swapped.left})
    report.push({id,version:cfg.server,build:cfg.build,server:cfg.sha256,client:runtime.client,
      run:lab.runId,boots:paper.boots,expected,views,recovery,clientSessions:recovery?2:1,negativeControl:'rejected',status:'pass'})
    writeFileSync(path('proof.json'),JSON.stringify(report.at(-1),null,2))
    console.log(id,'PASS active hash, real client pixels, one server boot and negative control',recovery?'client rejoined':'in-place reload')
  }finally{
    try{
      if(camera.proc)await Promise.race([camera.ended,sleep(4000,undefined,{ref:false})])
      if(camera.proc)await camera.stop(null)
    }finally{await paper.stop()}
  }
}
for(const id of process.argv.length>2?process.argv.slice(2):['261','263'])await proof(id)
writeFileSync(join(root,'runtime','pack-results.json'),JSON.stringify(report,null,2))
