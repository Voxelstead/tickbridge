// Quads from the verified states. Each face is an instance. A hidden upward
// face can become visible when the inspection plane cuts off its neighbour.
function createScene(canvas,source,coords,flags){
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,preserveDrawingBuffer:false})
  if(!gl)return null
  const {entries,origin,size,total}=source
  const [ox,oy,oz]=origin,[nx,ny,nz]=size
  const full=entries.map(([,parts])=>parts.length===1&&parts[0].slice(0,6).join()==='0,0,0,16,16,16')
  const solid=new Uint8Array(nx*ny*nz)
  for(let i=0;i<total*4;i+=4)
    if(full[coords[i+3]])solid[(coords[i+1]*nz+coords[i+2])*nx+coords[i]]=1
  const filled=(x,y,z)=>x<0||x>=nx||y<0||y>=ny||z<0||z>=nz?0:solid[(y*nz+z)*nx+x]
  const delta=[1,nx*nz,nx]
  const stride=17
  let data=new Float32Array(stride*176000),n=0
  for(let i=0;i<coords.length;i+=4){
    const x=coords[i],y=coords[i+1],z=coords[i+2],id=coords[i+3],tag=i/4
    const ix=(y*nz+z)*nx+x
    const point=[ox+x,oy+y,oz+z]
    const tile=[x,y,z]
    const occlusion=full[id]&&tag<total
    if(occlusion&&filled(x-1,y,z)&&filled(x+1,y,z)&&filled(x,y,z+1)&&filled(x,y,z-1)&&filled(x,y-1,z)&&filled(x,y+1,z)){
      // Interior cells still have a slice cap.
      push(1,1,entries[id][1][0],true)
      continue
    }
    const variation=.965+.07*((Math.imul(ix+1,0x9e3779b1)>>>16)/65536)
    let sun=1
    for(let d=1;d<23;d++){
      if(filled(x-Math.round(d*.62),y+d,z+Math.round(.53*d))){sun=.79;break}
    }
    for(const box of entries[id][1]){
      for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
        const face=sign>0?box[axis+3]:box[axis]
        let hidden=false
        if(face===(sign>0?16:0)){
          const coord=tile[axis]+sign
          hidden=coord>=0&&coord<size[axis]&&!!solid[ix+delta[axis]*sign]
          if(hidden&&!(sign===1&&axis===1))continue
        }
        push(axis,sign,box,hidden)
      }
    }
    function push(axis,sign,b,cap){
      if(n+stride>data.length){
        const grown=new Float32Array(data.length+stride*65536)
        grown.set(data);data=grown
      }
      const top=axis===1&&sign===1,lit=b[6]===9,c=top?7:10
      const shade=cap?1:lit?1.13:variation*sun*(axis===1?(top?1.13:.65):axis===0?(sign<0?1:.76):sign>0?1.02:.82)
      for(let j=0;j<3;j++)data[n++]=point[j]+b[j+(axis===j&&sign===1?3:0)]/16
      for(let j=0;j<3;j++)data[n++]=(b[j+3]-b[j])/16
      for(let j=0;j<3;j++)data[n++]=Math.min(1,b[c+j]/255*shade)
      data[n++]=axis;data[n++]=tag+1;data[n++]=point[1];data[n++]=flags[tag]+(cap?4:0)
      for(let corner=0;corner<4;corner++){
        if(cap||!occlusion||lit){data[n++]=1;continue}
        const a=(axis+1)%3,k=(axis+2)%3
        const base=ix+delta[axis]*sign
        const u=(corner&1?1:-1)*delta[a],v=(corner&2?1:-1)*delta[k]
        const inside=tile[axis]+sign>=0&&tile[axis]+sign<size[axis]
        const au=tile[a]+(corner&1?1:-1),av=tile[k]+(corner&2?1:-1)
        const okU=inside&&au>=0&&au<size[a],okV=inside&&av>=0&&av<size[k]
        const s1=okU?solid[base+u]:0,s2=okV?solid[base+v]:0
        data[n++]=1-.092*(s1+s2+(s1&&s2?1:okU&&okV?solid[base+u+v]:0))
      }
    }
  }

  function shader(kind,src){
    const s=gl.createShader(kind)
    gl.shaderSource(s,src)
    gl.compileShader(s)
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
    return s
  }
  const prog=gl.createProgram()
  gl.attachShader(prog,shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    layout(location=0) in vec3 corner;
    layout(location=1) in vec3 extent;
    layout(location=2) in vec3 tint;
    layout(location=3) in vec4 info;
    layout(location=4) in vec4 ao;
    uniform mat3 basis;
    uniform vec3 eye;
    uniform vec2 lens;
    uniform float layer;
    uniform int style, chosen;
    out vec3 shade;
    out float depth;
    flat out highp int tag;
    void main(){
      int flags=int(info.w);
      int kind=flags&3;
      tag=int(info.y);
      bool hidden=(info.z>layer)||((flags&4)>0&&info.z!=layer)||(kind==3&&style!=2);
      if(hidden){gl_Position=vec4(3.,3.,3.,1.);shade=vec3(0.);depth=0.;return;}
      int axis=int(info.x);
      int s=(axis+1)%3;
      int t=(axis+2)%3;
      vec3 p=corner;
      p[s]+=extent[s]*float(gl_VertexID&1);
      p[t]+=extent[t]*float((gl_VertexID>>1)&1);
      vec3 q=basis*(p-eye);
      depth=q.z;
      gl_Position=vec4(q.xy*lens,q.z*1.00012-.06001,q.z);
      vec3 base=tint;
      if(style==1){
        float l=dot(tint,vec3(.2126,.7152,.0722));
        if(kind==0)base=mix(vec3(l*.41+.14),tint,.1);
        else if(kind==1)base=vec3(1.,.55,.18)*(.68+.48*l);
        else if(kind==2)base=vec3(.27,1.,.81)*(.83+.25*l);
      }
      if(style==3){
        float l=dot(tint,vec3(.2126,.7152,.0722));
        base=(flags&8)>0 ? vec3(1.,.175,.42)*(.9+.25*l) : vec3(.14+l*.4);
      }
      if(kind==3)base=clamp(base*1.2,0.,1.);
      if(tag==chosen)base=mix(vec3(.2,1.,1.),vec3(1.),.38);
      shade=base*ao[gl_VertexID];
    }`))
  gl.attachShader(prog,shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec3 shade;
    in float depth;
    flat in highp int tag;
    uniform bool picking;
    out vec4 color;
    void main(){
      if(picking){
        color=vec4(vec3(tag&255,(tag>>8)&255,(tag>>16)&255)/255.,1.);
      }else{
        float fog=smoothstep(58.,370.,depth)*.22;
        color=vec4(mix(shade,vec3(.80,.89,.92),fog),1.);
      }
    }`))
  gl.linkProgram(prog)
  if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog))
  gl.useProgram(prog)
  const uniforms=Object.fromEntries(['basis','eye','lens','layer','style','chosen','picking'].map(k=>[k,gl.getUniformLocation(prog,k)]))
  gl.bindVertexArray(gl.createVertexArray())
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER,data.subarray(0,n),gl.STATIC_DRAW)
  data=null
  let offset=0
  for(const [id,length] of [3,3,3,4,4].entries()){
    gl.vertexAttribPointer(id,length,gl.FLOAT,false,stride*4,offset)
    gl.vertexAttribDivisor(id,1)
    gl.enableVertexAttribArray(id)
    offset+=length*4
  }
  gl.enable(gl.DEPTH_TEST)
  gl.disable(gl.DITHER)
  gl.clearColor(0,0,0,0)
  // 1 × 1 non-multisampled selection buffer. A click is a real foreground
  // face, never an interpolation between two neighbouring material IDs.
  const fb=gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb)
  for(const [kind,attachment] of [[gl.RGBA8,gl.COLOR_ATTACHMENT0],[gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]]){
    const buf=gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER,buf)
    gl.renderbufferStorage(gl.RENDERBUFFER,kind,1,1)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,attachment,gl.RENDERBUFFER,buf)
  }
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Auswahlpuffer fehlt')
  gl.bindFramebuffer(gl.FRAMEBUFFER,null)
  return function render(cam,layer,style,selected,pick){
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
    const {front:f,right:r,up:u,eye,fov}=cam
    const scale=Math.min(1,1.8*h/w)/Math.tan(fov*Math.PI/360)
    gl.uniformMatrix3fv(uniforms.basis,false,[r[0],u[0],f[0],r[1],u[1],f[1],r[2],u[2],f[2]])
    gl.uniform3fv(uniforms.eye,eye)
    gl.uniform2f(uniforms.lens,scale,scale*w/h)
    gl.uniform1f(uniforms.layer,layer)
    gl.uniform1i(uniforms.style,style)
    gl.uniform1i(uniforms.chosen,selected+1)
    gl.uniform1i(uniforms.picking,Number(!!pick))
    gl.bindFramebuffer(gl.FRAMEBUFFER,pick?fb:null)
    gl.viewport(pick?-Math.floor(w*pick[0]):0,pick?Math.floor(h*pick[1])-h+1:0,w,h)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,n/stride)
    if(!pick)return
    const rgba=new Uint8Array(4)
    gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
    gl.bindFramebuffer(gl.FRAMEBUFFER,null)
    return (rgba[0]+rgba[1]*256+rgba[2]*65536)-1
  }
}
