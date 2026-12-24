// Produce an offline, deterministic review inventory from all four locks.
// npm ci --ignore-scripts is only needed for --measure, not for the inventory.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
const read=path=>readFileSync(join(root,path),'utf8').replaceAll('\r\n','\n')
const run=(bin,args)=>execFileSync(bin,args,{cwd:root,windowsHide:true,encoding:'utf8',maxBuffer:16<<20})
const cargo=(cmd,...flags)=>run('cargo',[cmd,'--locked','--offline',...flags])
// Keep build inputs in the attribution list too. Cargo metadata covers a
// superset of the code left in the executable after linking.
if(process.argv[2]==='--notices'){
  const triple=process.argv[3]
  assert(process.argv.length===4&&/^[a-z0-9_]+(?:-[a-z0-9_]+)+$/.test(triple),'provide a Rust target triple')
  const {packages}=JSON.parse(cargo('metadata','--format-version','1','--filter-platform',triple))
  const entries=[],texts=new Map()
  for(const p of packages){
    if(!p.source)continue
    const dir=dirname(p.manifest_path)
    const names=readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile()&&
      /^(license|licence|unlicense|copying|copyright|notice)([-_.]|$)/i.test(f.name)).map(f=>f.name).sort()
    assert(names.length&&p.license,'inspect missing license for '+p.name)
    const ids=names.map(name=>{
      const body=readFileSync(join(dir,name),'utf8')
      assert(body.trim()&&!body.includes('\ufffd'),'inspect '+p.name+'/'+name)
      if(!texts.has(body))texts.set(body,texts.size+1)
      return name+' ['+texts.get(body)+']'
    })
    entries.push([p.name,p.version,p.license,ids.join(', ')].join('\t'))
  }
  const notice=[
    'Tickbridge | Cargo packages for '+triple+' including build dependencies',
    'Source archives and SHA-256 digests are identified in Cargo.lock.',
    'Each bracketed number refers to a file reproduced below. Identical texts appear once.',
    '',...entries,'',...[...texts].map(([s,id])=>'--- ['+id+'] ---\n'+s)
  ].join('\n')
  const out=join(root,'runtime','notices',triple)
  mkdirSync(out,{recursive:true})
  writeFileSync(join(out,'CARGO-NOTICES.txt'),notice)
  console.log(triple,entries.length,'packages',texts.size,'unique texts')
  process.exit(0)
}
const evidence=join(root,'docs','evidence')
const inventory=new Map()
const rust=[
  ['derive',/^(proc-macro2|quote|syn|pastey|unicode-ident|rustversion|bumpalo|.*[-_](impl|macros?|derive|derive_internals))$/],
  ['codec',/^(flate2|zlib-rs|fdeflate|miniz_oxide|crc32fast|adler2|simd-adler32|png|base64)$/],
  ['identity',/^(block-buffer|cmov|const-oid|cpufeatures|crypto-common|ctutils|digest|getrandom|hmac|hybrid-array|sha2|typenum|uuid)$/],
  ['platform',/^(windows-|wasm-|js-sys|wasi|r-efi|libc|errno|signal-hook|portable-atomic|cfg-if|bitflags)/],
  ['async',/^(tokio|futures|bytes|mio|socket2|pin-project-lite|slab)/],
  ['json',/^(serde|schemars|ref-cast|itoa|memchr|zmij|dyn-clone|hashbrown|equivalent|indexmap)/],
  ['sdk',/^(rmcp|log|tracing|percent-encoding|tinyvec|unicode-|jiff|thiserror)/]
]
const npm=[
  ['pack',/^(blockbench-mcp|@oven\/|bun$|fflate$|pngjs$)/],
  ['types',/^(@types\/|undici-types|typed-emitter)/],
  ['login',/^(@azure\/|@xboxreplay\/|prismarine-(auth|realms)|asn1|aes-js|node-rsa|jose|jsonwebtoken|jwa|jws|ecdsa|uuid|yggdrasil|buffer-equal|macaddress|pkce-challenge|minecraft-folder-path)/],
  ['game',/^(mineflayer|prismarine-|minecraft-data|minecraft-protocol|vec3|mojangson|protodef|xxhash|uint4|endian-toggle|smart-buffer)/],
  ['schema',/^(@modelcontextprotocol\/|zod|ajv|json-schema|fast-|uri-js|require-from-string|nearley|moo|railroad|randexp|ret$|discontinuous-range)/],
  ['http',/^(@hono|accepts|body-parser|bytes|content-|cookie|cors|depd|ee-first|encodeurl|escape-html|etag|eventsource|express|finalhandler|forwarded|fresh|hono|http-errors|iconv-lite|ip-|ipaddr|media-typer|merge-descriptors|mime-|negotiator|node-fetch|on-finished|parseurl|path-to-regexp|proxy-addr|punycode|qs$|range-parser|raw-body|router|send|serve-static|statuses|toidentifier|tr46|type-is|unpipe|vary|webidl|whatwg-url)/],
  ['util',/^(abort-controller|base64-js|buffer$|call-|commander|cross-spawn|debug|dunder-proto|es-|events?$|event-target-shim|function-bind|get-|gopd|has|ieee754|inherits|is-|isexe|lodash\.|math-intrinsics|ms$|object-|once|path-key|process$|readable-stream|rxjs|safe|semver|setprototypeof|shebang-|side-channel|string_|tslib|which|wrappy)/]
]
function collect(scope,key,name,version,license,origin,flags,used){
  assert(license&&version,key)
  const role=(scope==='rust'?rust:npm).find(([,re])=>re.test(name))?.[0]
  assert(role,'unreviewed role for '+name)
  assert(used.size,'unresolved parent of '+key)
  const id=[scope==='rust'?'cargo':'npm',name,version,origin,license,role,flags.join(',')||'-'].join('\t')
  if(!inventory.has(id))inventory.set(id,[])
  const parents=used.has('*')?'direct':[...used].sort().join(',')
  inventory.get(id).push(scope+'='+parents)
}
function graph(edges,root){
  const used=new Map([...edges.keys()].map(k=>[k,new Set()]))
  for(const [key,deps] of edges)for(const [name,dep] of deps){
    assert(used.has(dep),name)
    used.get(dep).add(key===root?'*':key)
  }
  return used
}

const m=JSON.parse(cargo('metadata','--format-version','1'))
const pkgs=new Map(m.packages.map(p=>[p.id,p]))
const edges=new Map(m.resolve.nodes.map(n=>[n.id,n.deps.map(d=>[d.name,d.pkg])]))
const parents=graph(edges,m.resolve.root)
const cargoLocks=read('Cargo.lock').split('[[package]]').slice(1)
assert.equal(cargoLocks.length,m.packages.length)
for(const pkg of pkgs.values()){
  if(pkg.id===m.resolve.root)continue
  assert.equal(pkg.source,'registry+https://github.com/rust-lang/crates.io-index')
  const lock=cargoLocks.find(v=>v.includes('\nname = "'+pkg.name+'"\nversion = "'+pkg.version+'"\n'))
  assert.match(lock,/\nchecksum = "[a-f0-9]{64}"/)
  const flags=pkg.targets.some(t=>t.kind.includes('custom-build'))?['build.rs']:[]
  if(pkg.targets.some(t=>t.kind.includes('proc-macro')))flags.push('proc-macro')
  const used=new Set([...parents.get(pkg.id)].map(k=>k==='*'?k:pkgs.get(k).name))
  collect('rust',pkg.id,pkg.name,pkg.version,pkg.license,'crates.io',flags,used)
}

const sizes={rust:m.packages.length-1}
for(const [scope,where] of [['root',''],['261','drivers/261/'],['assets','drivers/blockbench/']]){
  const lock=JSON.parse(read(where+'package-lock.json')).packages
  const label=key=>lock[key].name??key.split('node_modules/').at(-1)
  const deps=new Map()
  sizes[scope]=Object.keys(lock).length-1
  for(const [key,p] of Object.entries(lock)){
    const row=[]
    for(const name of new Set([p.dependencies,p.optionalDependencies,p.peerDependencies].flatMap(o=>Object.keys(o??{})))){
      let dir=key
      for(;;){
        const id=(dir?dir+'/':'')+'node_modules/'+name
        if(lock[id]){row.push([name,id]);break}
        if(!dir){
          assert(p.peerDependenciesMeta?.[name]?.optional||p.optionalDependencies?.[name],'unresolved '+name+' from '+key)
          break
        }
        dir=dir.split('/node_modules/').slice(0,-1).join('/node_modules/')
      }
    }
    deps.set(key,row)
  }
  const parents=graph(deps,'')
  for(const [key,p] of Object.entries(lock)){
    if(!key)continue
    assert.match(p.integrity,/^sha(512|256)-/)
    const source=new URL(p.resolved)
    assert.equal(source.protocol,'https:')
    assert(['registry.npmjs.org','codeload.github.com'].includes(source.hostname))
    let origin='npm'
    if(source.hostname==='codeload.github.com'){
      const rev=source.pathname.split('/').at(-1)
      assert.match(rev,/^[a-f0-9]{40}$/)
      origin='git:'+rev.slice(0,12)
    }
    const flags=[]
    if(p.hasInstallScript)flags.push('script-disabled')
    if(p.deprecated)flags.push('deprecated')
    if(p.optional)flags.push('optional')
    if(p.os)flags.push('os='+p.os.join('/'))
    if(p.cpu)flags.push('cpu='+p.cpu.join('/'))
    const used=new Set([...parents.get(key)].map(k=>k==='*'?k:label(k)))
    collect(scope,key,label(key),p.version,p.license,origin,flags,used)
  }
}
const rows=[...inventory.keys()].sort().map(key=>key+'\t'+inventory.get(key).join(' '))
const text=['source\tname\tversion\torigin\tlicense\trole\tflags\tgraphs and consumers',...rows,''].join('\n')
const target='docs/evidence/dependencies.tsv'
if(process.argv.includes('--write')){
  mkdirSync(evidence,{recursive:true})
  writeFileSync(join(root,target),text)
}
if(process.argv.includes('--check'))assert.equal(read(target),text,'dependency review is stale')
console.log('Locked packages',sizes,'review rows',rows.length)
if(process.argv.includes('--measure')){
  const trials={}
  for(const profile of ['261','263']){
    trials[profile]=[]
    for(let i=0;i<5;i++){
      const code=[
        "import {driver,loadConfig} from './src/config.mjs'",
        "const cfg=loadConfig('"+profile+"')",
        "global.gc()",
        "const before=process.memoryUsage(),cpu=process.cpuUsage(),t=performance.now()",
        "const v=driver(cfg)",
        "const wallMs=performance.now()-t,c=process.cpuUsage(cpu)",
        "global.gc()",
        "const after=process.memoryUsage()",
        "console.log(JSON.stringify({version:v.data.version.minecraftVersion,wallMs,cpuMs:(c.user+c.system)/1000,rss:after.rss-before.rss,heap:after.heapUsed-before.heapUsed}))"
      ].join('\n')
      trials[profile].push(JSON.parse(run(process.execPath,['--expose-gc','--input-type=module','-e',code])))
    }
  }
  console.log(JSON.stringify({node:process.version,platform:process.platform,trials}))
}
