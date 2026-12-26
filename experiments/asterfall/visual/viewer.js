// An offline navigation aid for the server readback. The flight camera has
// no collisions. It makes no claim that a player could stand at that pose.
function mountAtlas(source){
  const $=id=>document.getElementById(id)
  const {entries,origin,size,total,history,repairs}=source
  const mesh=$('mesh'),plan=$('plan'),field=$('field')
  const coords=Uint8Array.from(atob(source.positions),c=>c.charCodeAt(0))
  const flags=new Uint8Array(coords.length/4)
  for(const [i,s] of Object.entries(history))flags[i]=s==='air'?2:1
  for(const i of Object.keys(repairs))flags[i]=8
  flags.fill(3,total)
  const [ox,oy,oz]=origin,[nx,ny,nz]=size,maxY=oy+ny-1
  const seats={
    atlas:[[-85.41,200.02,193.46],[.5,97,.5],59.62],
    docks:[[-34,122,-17],[.5,102,-73],59],
    koi:[[12,115,-10],[42,100,-42],71],
    sun:[[22,125,63],[.5,106,0],70],
    court:[[.5,97.62,-75.5],[.5,97.62,0],82,true],
    forge:[[.5,97.62,-69.4],[.5,98,-77],99,true],
    lamp:[[11.5,97.62,14.5],[9.5,99.5,12.5],85,true],
    stairs:[[4.5,97.62,16.5],[4.5,101,9.5],82,true],
    root:[[26,80,-30],[0,90,-74],72]
  }
  const pos=i=>[coords[4*i]+ox,coords[4*i+1]+oy,coords[4*i+2]+oz]
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi))
  const count=n=>n.toLocaleString('de-DE')
  const entry=i=>entries[coords[4*i+3]]
  const levels=new Uint32Array(ny)
  for(let i=0;i<total;i++)levels[coords[i*4+1]]++
  for(let i=1;i<ny;i++)levels[i]+=levels[i-1]
  let drawScene,flat=false,selected=-1,style=0,layer=maxY,mode='atlas',fixed=false
  let yaw=0,pitch=0,radius=1,pivot=[0,0,0],fov=60,raf=0,drag=null,range=1
  const paint=plan.getContext('2d')
  let side=0,px=0,pz=0,cx=nx*.5,cz=nz*.5
  const plane=document.createElement('canvas'),idx=new Int32Array(nx*nz)
  plane.width=nx;plane.height=nz
  const top=plane.getContext('2d')
  function view(){
    const a=Math.sin(yaw),b=Math.cos(yaw),c=Math.cos(pitch),s=Math.sin(pitch)
    const front=[-a*c,-s,-b*c],right=[b,0,-a],up=[-a*s,c,-b*s]
    const eye=fixed?pivot.slice():pivot.map((v,i)=>v-radius*front[i])
    return {front,right,up,eye,fov}
  }
  const resize=c=>{
    const dpr=Math.min(2,window.devicePixelRatio||1)
    const w=Math.max(2,Math.round(c.clientWidth*dpr)),h=Math.max(2,Math.round(c.clientHeight*dpr))
    if(c.width!==w)c.width=w
    if(c.height!==h)c.height=h
  }
  function drawPlan(){
    resize(plan)
    const map=top.createImageData(nx,nz),pixels=map.data
    const limit=style===2?flags.length:total
    idx.fill(-1)
    for(let i=0;i<limit;i++){
      const p=4*i
      if(coords[p+1]+oy>layer)continue
      const cell=coords[p+2]*nx+coords[p]
      if(idx[cell]===-1||coords[4*idx[cell]+1]<=coords[p+1])idx[cell]=i
    }
    for(let k=0;k<idx.length;k++){
      const i=idx[k]
      if(i<0)continue
      const y=coords[i*4+1]
      const [,boxes]=entry(i)
      const other=j=>j<0||j>=idx.length||idx[j]===-1?0:coords[idx[j]*4+1]
      const rise=y-(other(k-1)+other(k-nx))/2
      const factor=clamp(1+.15*rise,.7,1.15)
      for(let j=0;j<3;j++){
        let v=boxes.at(-1)[j+7]
        if(style===1)v=flags[i]===2?[81,255,191][j]:flags[i]===1?[255,151,51][j]:v*.26+50
        if(style===3)v=flags[i]===8?[255,50,108][j]:v*.26+50
        pixels[k*4+j]=v*factor
      }
      pixels[k*4+3]=255
    }
    top.putImageData(map,0,0)
    const {width:w,height:h}=plan
    side=Math.min(w,h)*range*.965
    px=w/2-cx*side/nx
    pz=h/2-cz*side/nz
    paint.clearRect(0,0,w,h)
    paint.imageSmoothingEnabled=false
    paint.drawImage(plane,px,pz,side,side)
    if(selected>=0){
      const x=coords[selected*4],z=coords[selected*4+2]
      if(idx[z*nx+x]===selected){
        paint.strokeStyle='#fffef9';paint.lineWidth=2
        paint.beginPath();paint.arc(px+(x+.5)*side/nx,pz+(z+.5)*side/nz,8,0,Math.PI*2);paint.stroke()
        paint.strokeStyle='#16483f';paint.lineWidth=2
        paint.beginPath();paint.arc(px+(x+.5)*side/nx,pz+(z+.5)*side/nz,10,0,Math.PI*2);paint.stroke()
      }
    }
  }
  function display(){
    raf=0
    if(flat)drawPlan()
    else if(drawScene){
      resize(mesh)
      drawScene(view(),layer,style,selected)
    }
    const heading=flat?0:Math.round((yaw*180/Math.PI+360)%360)
    $('compass').style.transform='rotate('+heading+'deg)'
    $('movement').hidden=!fixed||flat
    $('flight').hidden=flat||!drawScene
    $('flight').textContent=fixed?'Umlauf':'Freiflug'
    $('flight').setAttribute('aria-pressed',String(fixed))
    $('legend').textContent=flat?'Norden oben · Ziehen verschiebt · Klick prüft':fixed?'Freie Kamera · Ziehen dreht · WASD bewegt · Q/E ändert Höhe':'Ziehen dreht · Umschalt + Ziehen verschiebt · Klick prüft'
  }
  function dirty(){if(!raf)raf=requestAnimationFrame(display)}
  function show(i){
    selected=i>=0&&i<flags.length?i:-1
    if(selected===-1){
      $('sample').hidden=true
      $('hint').hidden=false
      dirty()
      return
    }
    const [key,boxes,measured]=entry(i),j=key.indexOf('[')
    $('sample').hidden=false
    $('hint').hidden=true
    $('block').textContent=key.split('[')[0]
    $('properties').textContent=j>=0?key.slice(j+1,-1).replaceAll(',',', '):'Keine Varianten'
    $('where').textContent=pos(i).map((v,n)=>'XYZ'[n]+' '+v).join('   ')
    $('pigment').style.background='rgb('+boxes.at(-1).slice(7,10).join(',')+')'
    $('colour').textContent=measured?'Palette mit gemessener Oberseite':'Farbwert angenähert'
    $('prior').textContent=flags[i]===8?'Vor der Korrektur '+repairs[i]:
      flags[i]===3?'Wollbrücke der Testpartie':flags[i]===2?'Neu in der zweiten Fassung':
      flags[i]===1?'Zuvor '+history[i]:'In allen drei Kartenfassungen gleich'
    dirty()
  }
  function changeFloor(y){
    layer=clamp(y,oy,maxY)
    $('slice').value=layer
    $('elevation').textContent=layer===maxY?'Alle Ebenen':'bis Y '+layer
    const placed=style===2&&layer>=95?flags.length-total:0
    $('quantity').textContent=count(levels[layer-oy]+placed)+' Blöcke'
    for(const b of document.querySelectorAll('[data-layer]'))b.setAttribute('aria-pressed',String(Number(b.dataset.layer)===layer))
    if(selected>=0&&(pos(selected)[1]>layer||(flags[selected]===3&&style!==2)))show(-1)
    dirty()
  }
  function preset(name){
    mode=name
    const [eye,at,lens,fly]=seats[name]
    const delta=eye.map((x,i)=>x-at[i])
    radius=Math.hypot(...delta)
    pitch=Math.asin(delta[1]/radius)
    yaw=Math.atan2(delta[0],delta[2])
    fixed=!!fly;fov=lens
    pivot=(fixed?eye:at).slice()
    range=name==='atlas'?1:name==='sun'?2.15:3.1
    cx=at[0]-ox;cz=at[2]-oz
    $('seat').value=name
    show(-1)
    dirty()
  }
  function layout(isPlan){
    flat=isPlan||!drawScene
    mesh.hidden=flat;plan.hidden=!flat
    $('three').setAttribute('aria-pressed',String(!flat))
    $('two').setAttribute('aria-pressed',String(flat))
    $('seat').querySelectorAll('option[data-fly]').forEach(o=>o.disabled=flat)
    if(flat&&fixed)preset('atlas')
    if(!flat&&!fixed)preset(mode)
    dirty()
  }
  function zoom(k){
    if(flat)range=clamp(range/k,.9,11)
    else if(fixed)translate(0,k<1?1:-1,0)
    else radius=clamp(radius*k,3,380)
    dirty()
  }
  function translate(dx,dz,dy){
    if(flat){
      cx=clamp(cx+dx*8/range,0,nx);cz=clamp(cz-dz*8/range,0,nz)
    }else{
      const {right}=view(),scale=fixed?1.5:Math.max(.5,radius*.048)
      const move=[dx*right[0]+dz*right[2],dy,dx*right[2]-dz*right[0]]
      pivot=pivot.map((v,i)=>clamp(v+scale*move[i],i===1?-300:-450,i===1?490:450))
    }
    dirty()
  }
  function switchCam(){
    const {eye,front}=view()
    if(fixed){
      radius=16;fov=62
      pivot=eye.map((v,i)=>v+front[i]*radius)
    }else{pivot=eye;fov=82}
    fixed=!fixed
    dirty()
  }
  function focus(){
    if(selected<0)return
    const point=pos(selected).map(v=>v+.5)
    if(flat){
      cx=point[0]-ox;cz=point[2]-oz;range=Math.max(5,range)
    }else{
      pivot=point;fixed=false
      radius=Math.min(21,Math.max(6,radius*.4))
      pitch=Math.max(pitch,.24)
      fov=62
    }
    dirty()
  }
  function reset(){
    $('style').value='0'
    applyStyle()
    changeFloor(maxY);preset('atlas')
  }
  function applyStyle(){
    style=Number($('style').value)
    $('modeNote').textContent=[
      'Vollständiger Rücklesestand. Alle neun Inseln sind voneinander getrennt.',
      'Orange zeigt 2.911 ersetzte Blöcke. Mint markiert 140 Ergänzungen.',
      'Die Testpartie ergänzte 200 Wollblöcke auf Y 95. Die Brücken verschwinden beim Zurücksetzen.',
      drawScene?'Rosa markiert 44 geänderte Blöcke. Wähle „Leuchte am Pfeiler“ und drücke in der 3D-Ansicht Eingabe für den alten Zustand.':
        'Rosa markiert 44 geänderte Blöcke. Stelle die Höhe auf Y 99 und wähle eine rosa Leuchte am Observatorium, um den früheren Zustand zu sehen.'
    ][style]
    changeFloor(layer)
  }
  function select(e){
    const c=flat?plan:mesh,box=c.getBoundingClientRect()
    const u=(e.clientX-box.left)/box.width,v=(e.clientY-box.top)/box.height
    if(flat){
      const x=Math.floor((u*plan.width-px)*nx/side),z=Math.floor((v*plan.height-pz)*nz/side)
      show(x>=0&&x<nx&&z>=0&&z<nz?idx[z*nx+x]:-1)
    }else show(drawScene(view(),layer,style,selected,[u,v]))
  }
  for(const c of [mesh,plan]){
    c.addEventListener('pointerdown',e=>{
      if(drag||e.button!==0)return
      c.focus({preventScroll:true})
      c.setPointerCapture(e.pointerId)
      drag={x:e.clientX,y:e.clientY,id:e.pointerId,pan:e.shiftKey,offset:0}
    })
    c.addEventListener('pointermove',e=>{
      if(!drag||drag.id!==e.pointerId)return
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y
      drag.x=e.clientX;drag.y=e.clientY;drag.offset+=Math.hypot(dx,dy)
      if(flat){
        const scale=c.width/c.clientWidth
        cx=clamp(cx-dx*nx*scale/side,0,nx)
        cz=clamp(cz-dy*nz*scale/side,0,nz)
      }else if(drag.pan){
        const {right,up}=view()
        pivot=pivot.map((v,j)=>v+(dy*up[j]-dx*right[j])*(fixed?.02:radius*.0017))
      }else{
        yaw-=dx*.008
        pitch=clamp(pitch+dy*.008,-1.47,1.54)
      }
      dirty()
    })
    c.addEventListener('pointerup',e=>{
      if(!drag||e.pointerId!==drag.id)return
      if(drag.offset<=5)select(e)
      drag=null
    })
    c.addEventListener('pointercancel',()=>{drag=null})
    c.addEventListener('lostpointercapture',()=>{drag=null})
    c.addEventListener('wheel',e=>{
      if(document.activeElement!==c||e.ctrlKey)return
      e.preventDefault()
      zoom(e.deltaY>0?1.13:.88)
    },{passive:false})
    c.addEventListener('dblclick',e=>{select(e);focus()})
    c.addEventListener('keydown',e=>{
      if(e.altKey||e.ctrlKey||e.metaKey)return
      const key=e.key.toLowerCase(),v=commands[key]
      if(!v)return
      e.preventDefault();v()
    })
  }
  const commands={
    a:()=>translate(-1,0,0),d:()=>translate(1,0,0),w:()=>translate(0,1,0),s:()=>translate(0,-1,0),
    q:()=>translate(0,0,-1),e:()=>translate(0,0,1),
    arrowup:()=>{if(flat)return translate(0,1,0);pitch=clamp(pitch-.09,-1.47,1.54);dirty()},
    arrowdown:()=>{if(flat)return translate(0,-1,0);pitch=clamp(pitch+.09,-1.47,1.54);dirty()},
    arrowright:()=>{if(flat)return translate(1,0,0);yaw-=.12;dirty()},
    arrowleft:()=>{if(flat)return translate(-1,0,0);yaw+=.12;dirty()},
    enter:()=>{const r=(flat?plan:mesh).getBoundingClientRect();select({clientX:r.left+r.width*.5,clientY:r.top+r.height*.5})},
    '+':()=>zoom(.82),'-':()=>zoom(1.22),home:reset,escape:()=>show(-1),f:focus
  }
  $('seat').onchange=e=>preset(e.target.value)
  $('style').onchange=applyStyle
  $('in').onclick=commands['+'];$('out').onclick=commands['-']
  $('reset').onclick=reset;$('focus').onclick=focus
  $('flight').onclick=()=>{switchCam();mesh.focus({preventScroll:true})}
  $('slice').oninput=e=>changeFloor(+e.target.value)
  $('three').onclick=()=>layout(false);$('two').onclick=()=>layout(true)
  for(const b of document.querySelectorAll('[data-layer]'))b.onclick=()=>changeFloor(+b.dataset.layer)
  for(const b of document.querySelectorAll('[data-move]'))b.onclick=()=>commands[b.dataset.move]()
  function no3d(){
    drawScene=null
    field.dataset.ready='2d'
    $('three').disabled=true
    $('fallback').hidden=false
    layout(true)
  }
  function initialize(){
    try{drawScene=createScene(mesh,source,coords,flags)}catch(e){console.warn(e)}
    if(!drawScene)no3d()
    else{
      $('three').disabled=false
      $('fallback').hidden=true
      layout(false)
    }
    $('loading').hidden=true
    field.dataset.ready=drawScene?'3d':'2d'
  }
  mesh.addEventListener('webglcontextlost',e=>{e.preventDefault();no3d()})
  mesh.addEventListener('webglcontextrestored',initialize)
  new ResizeObserver(dirty).observe(field)
  reset();initialize()
}
