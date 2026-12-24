import assert from 'node:assert/strict'
import { copyFileSync,mkdirSync,writeFileSync,readdirSync } from 'node:fs'
import { join,relative,delimiter } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { root } from './config.mjs'
import { Failure,requireThat } from './core.mjs'
import { Fixture,ProcessHost,scratch,artifact,binary,freePort,java } from './fixtures.mjs'
import { compileProbe,jvmFlags } from './platforms.mjs'
import { connect,connectNative } from '../test/client.mjs'

const player='LabAlice'
async function until(test,ms=12000){
  const deadline=performance.now()+ms
  do{
    if(await test())return
    await sleep(100)
  }while(performance.now()<deadline)
  throw new Failure('PROOF_TIMEOUT')
}
function pass(row,step,details){
  row.checks[step]={status:'pass',source:'server',time:Date.now(),...details}
}

export async function installVia(host,row){
  const pin=artifact('via',row.version)
  mkdirSync(join(host.dir,'plugins'))
  copyFileSync(await binary('via.jar',pin),join(host.dir,'plugins','ViaVersion.jar'))
  row.translation={build:pin.build,sha256:pin.sha256}
}

export async function folia(host,row){
  row.at='regionSetup'
  await host.stop()
  const libs=join(host.dir,'libraries')
  const cp=readdirSync(libs,{recursive:true}).filter(x=>x.endsWith('.jar')).map(x=>join('libraries',x)).join(delimiter)
  compileProbe(host,cp,'folia','plugins')
  row.probe=host.probe
  await host.start()
  for(const x of [0,8192]){
    row.at='region'+x
    await until(()=>host.lines.some(l=>l.includes('REGION_VERIFIED x='+x+' ownership=true restored=true')),30000)
    pass(row,row.at,{x,owned:true,remoteOwned:false,material:'emerald_block',restored:true})
  }
}

export class ProxyFixture extends ProcessHost{
  constructor(version,kind='velocity'){
    super(scratch(kind))
    this.kind=kind
    this.version=version
    this.pin=artifact(kind,version)
    this.marker='TB-'+randomUUID()
    this.backends=[]
  }
  async prepare(){
    this.jdk=java(this.pin.java)
    this.jar=await binary(this.kind==='velocity'?'velocity.jar':'bungee.jar',this.pin)
    this.port=await freePort()
    this.backends=[new Fixture('vanilla',this.version),new Fixture('vanilla',this.version)]
    for(const backend of this.backends)await backend.prepare()
    const [a,b]=this.backends
    requireThat(new Set([this.port,a.port,b.port]).size===3,'PORT_CONFLICT')
    if(this.kind==='bungeecord'){
      const backend=port=>({address:'127.0.0.1:'+port,restricted:false,motd:this.marker})
      writeFileSync(join(this.dir,'modules.yml'),'version: 3\nmodules:\n- bootstrap://cmd_server\n')
      // JSON is a strict YAML subset. Keep both backends and every listener local.
      writeFileSync(join(this.dir,'config.yml'),JSON.stringify({
        online_mode:false,ip_forward:false,enforce_secure_profile:false,connection_throttle:-1,
        prevent_proxy_connections:false,network_compression_threshold:256,
        servers:{alpha:backend(a.port),beta:backend(b.port)},permissions:{default:['bungeecord.command.server']},
        listeners:[{host:'127.0.0.1:'+this.port,motd:this.marker,priorities:['alpha'],forced_hosts:{},
          force_default_server:true,proxy_protocol:false,query_enabled:false,bind_local_address:true,
          ping_passthrough:false,max_players:8,tab_list:'GLOBAL_PING'}]
      }))
      return
    }
    writeFileSync(join(this.dir,'velocity.toml'),[
      'config-version = "2.9"','bind = "127.0.0.1:'+this.port+'"','online-mode = false',
      'force-key-authentication = false','player-info-forwarding-mode = "NONE"',
      'motd = "'+this.marker+'"','[servers]','alpha = "127.0.0.1:'+a.port+'"',
      'beta = "127.0.0.1:'+b.port+'"','try = ["alpha"]','[forced-hosts]','[advanced]','login-ratelimit = 0',
      'log-command-executions = false','[query]','enabled = false'
    ].join('\n')+'\n')
  }
  async start(){
    for(const server of this.backends)await server.start()
    if(this.kind==='bungeecord'){
      // The bundled command module needs no downloads. Restrict HTTP(S)
      // reporting by this test JVM to the local machine.
      const local=['http','https'].flatMap(s=>['-D'+s+'.proxyHost=127.0.0.1','-D'+s+'.proxyPort=1'])
      await this.launch(this.jdk.path,[...jvmFlags,...local,'-jar',this.jar,'--nojline'],
        l=>l.includes('Listening on')&&l.includes('127.0.0.1:'+this.port))
    }else await this.launch(this.jdk.path,[...jvmFlags,'-jar',this.jar],l=>l.includes('Done ('))
  }
  async proof(row){
    const target=join(this.dir,'proxy.local.json')
    writeFileSync(target,JSON.stringify({host:'127.0.0.1',port:this.port,auth:'offline',version:this.version,
      players:[player],commands:['/server beta'],marker:this.marker}))
    const [a,b]=this.backends
    const {client,call}=await (row.driver==='native'?connectNative:connect)('--attach',target)
    const inventory=(item,count)=>call('wait',{player,expect:{op:'inventory',item,count},timeoutMs:10000})
    const joined=server=>server.lines.some(l=>l.includes(player+' joined the game'))
    try{
      row.at='proxyLogin'
      const first=await call('session',{op:'join',player})
      await until(()=>joined(a))
      assert(!joined(b))
      a.send('give LabAlice minecraft:stone 3')
      await inventory('stone',3)
      pass(row,'alpha',{item:'stone',count:3,epoch:first.evidence.epoch})
      const survey=await call('survey',{player,size:[3,3,3]})
      row.at='transfer'
      const native=row.driver==='native'
      const command=await call('act',{player,action:{op:'command',text:'/server beta'},
        ...(native?{expect:{op:'next_world',name:'overworld'},timeoutMs:10000}:{})})
      assert.equal(command.effect.status,native?'observed':'unconfirmed')
      await until(()=>joined(b)&&a.lines.some(l=>l.includes(player+' left the game')))
      await until(async()=> (await call('observe',{player})).evidence.epoch>first.evidence.epoch)
      const now=await call('observe',{player})
      if(native)assert.deepEqual(command.condition.marker,now.marker)
      assert.notEqual(now.marker.session,first.marker.session)
      await call('compare',{player,ref:survey.ref},'STALE_REGION')
      b.send('give LabAlice minecraft:dirt 5')
      await inventory('dirt',5)
      await inventory('stone',0)
      pass(row,'transfer',{from:'alpha',to:'beta',epoch:now.evidence.epoch,item:'dirt',count:5,staleSurveyRejected:true})
      await call('session',{op:'leave',player})
      await until(()=>b.lines.some(l=>l.includes(player+' left the game')))
    }finally{await client.close()}
  }
  async stop(){
    try{await super.stop(this.kind==='bungeecord'?'end':'shutdown')}
    finally{for(const b of this.backends)await b.stop()}
  }
  provenance(){
    return {build:this.pin.build,sha256:this.pin.sha256,java:this.jdk?.version,setup:relative(root,this.dir),
      log:relative(root,this.log),backends:this.backends.map(b=>b.provenance())}
  }
}
