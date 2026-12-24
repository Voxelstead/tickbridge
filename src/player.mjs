import { negotiate264 } from '../drivers/264/index.mjs'
import { performance } from 'node:perf_hooks'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { root,protocols } from './config.mjs'
import { bounded, Changes, Failure, Journal, point, item, safeText, requireThat } from './core.mjs'
import { Observer, channel, markerFor } from './observer.mjs'
import { plain, Screens } from './menu.mjs'
import { movementPolicy } from './planning.mjs'
import { perform, waitCondition } from './actions.mjs'
import { evidence, effect, fence } from './evidence.mjs'
import { authorize } from './contracts.mjs'

const receiptPattern = /^LAB (STATE|DENIED|SOLD_OUT|BOUGHT|HOME) balance=(\d+) count=(\d+) item=(minecraft:\w+) uuid=([0-9a-f-]+) x=(-?\d+) z=(-?\d+) plot=(minecraft:\w+)$/
const active = (p,b,fn) => (...args)=>{if(p.bot===b) fn(...args)}
function display(x) {
  try {return safeText(typeof x==='object'?JSON.stringify(x,(_,v)=>typeof v==='bigint'?String(v):v):x,160)}
  catch {return '[unreadable component]'}
}

export class Player {
  constructor(name,cfg,getDriver) {
    this.name = name
    this.cfg = cfg
    this.getDriver = getDriver
    this.journal = new Journal()
    this.connected = false
    this.revision = 0
    this.epoch=0
    this.trace = []
    this.changes=new Changes()
    this.screens=new Screens()
  }

  get driver(){return this.getDriver()}

  get live(){
    requireThat(this.bot && this.connected, 'NOT_CONNECTED', 'Join this player first.')
    return this.bot
  }

  get ref() {return this.journal.session+':'+this.revision}

  invalidate(reason){
    this.epoch++
    this.revision++
    this.shopWindow=undefined
    this.storageWindow=undefined
    this.screens=new Screens()
    this.journal.reset()
    this.journal.append('context',{reason,epoch:this.epoch})
    this.changes.notify()
  }

  status(){
    return {player:this.name,connected:this.connected,busy:!!(this.operation||this.plan),
      marker:this.journal.mark(),lastError:this.lastError,
      observer:this.observer?{...this.observer.stats}:undefined}
  }

  state(){
    const b=this.live
    const w=b.currentWindow
    const p=b.entity.position
    return {...this.status(),evidence:{...evidence('bot','local player'),epoch:this.epoch,
      login:this.login,spawn:this.connected,inventorySync:this.inventorySync},client:b.version,protocol:b.protocolVersion,username:b.username,
      dimension:b.game.dimension,mode:b.game.gameMode,position:point(p),health:b.health,food:b.food,
      xp:b.experience?.level,yaw:b.entity.yaw,pitch:b.entity.pitch,held:item(b.heldItem),
      inventory:(w||b.inventory).items().map(item),cursorItem:item((w || b.inventory).selectedItem),
      menu:w?{id:w.id,ref:this.ref,type:w.type,title:plain(w.title),playerSlotsStart:w.inventoryStart,
        slots:w.slots.filter(Boolean).slice(0,100).map(item)}:null,
      sidebar:b.scoreboard?.sidebar?.items?.slice(0,15).map(i=>({name:safeText(i.name,60),value:i.value}))}
  }

  async exclusive(name,fn,signal,ms=20000) {
    requireThat(!this.operation,'BUSY','Use mc_cancel to interrupt the running player action.')
    const controller=new AbortController()
    this.operation={name,controller}
    const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal
    try {
      return await bounded(()=>fn(combined),ms,combined,()=>{controller.abort();this.leave()})
    } finally {this.operation=undefined}
  }

  cancel(){
    const name=this.operation?.name??(this.plan?'scenario':undefined)
    this.plan?.abort()
    this.operation?.controller.abort()
    return {player:this.name,interrupted:name||null}
  }

  leave(){
    const b=this.bot
    this.bot=undefined
    this.shopWindow=undefined
    this.storageWindow=undefined
    this.connected=false
    this.login=false
    this.inventorySync=false
    this.observer?.close()
    this.observer=undefined
    this.changes.notify()
    this.revision++
    if (b) {
      this.journal.append('leave')
      b.pathfinder?.setGoal(null)
      b.clearControlStates?.()
      b.quit('Tickbridge disconnect')
    }
    return this.status()
  }

  async join(signal) {
    if(this.connected) return this.state()
    return this.exclusive('join',async abort=>{
      const c=this.cfg
      const address={host:c.host,port:c.port,version:c.client}
      const {protocol}=this.driver
      let info
      for(let i=0;i<5;i++){
        try {
          info=await protocol.ping({...address,closeTimeout:3500,noPongTimeout:1000})
          break
        } catch(e) {
          if(i===4) throw new Failure('UNREACHABLE', 'Could not ping the configured server. Check host, port and readiness.',{reason:safeText(e.code||e.message,100)})
          requireThat(!abort.aborted,'CANCELLED')
          await sleep(250*(i+1),undefined,{signal:abort})
        }
      }
      requireThat(info.version.protocol===c.protocol||c.route==='via'&&info.version.protocol===protocols[c.backend],'WRONG_PROTOCOL','Select a matching driver.',
        {expected:c.protocol,received:info.version.protocol})
      if (c.managed||c.attach&&c.marker) requireThat(JSON.stringify(info.description).includes(c.marker),'WRONG_TEST_SERVER')
      requireThat(!abort.aborted,'CANCELLED')
      this.epoch++
      this.login=false
      this.inventorySync=false
      this.journal.reset()
      this.screens=new Screens()
      this.lastError=undefined
      this.kickCode=undefined
      const b=this.driver.mineflayer.createBot({...address,username:this.name,auth:c.auth,hideErrors:true,
        logErrors:false,viewDistance:'tiny',defaultChatPatterns:false,
        profilesFolder:join(root,'runtime','auth',this.name),
        onMsaCode:code=>console.error('Microsoft sign-in required. '+code.message)})
      if(c.id==='264')negotiate264(b._client)
      this.bot=b
      this.watch(b)
      try {
        await this.changes.wait(()=>{
          if(this.bot!==b || this.lastError) throw new Failure(this.kickCode??'JOIN_FAILED',this.lastError||'Connection closed during login.')
          return this.connected
        },c.auth==='microsoft'?150000:23000,abort)
        requireThat(b.protocolVersion===c.protocol,'WRONG_PROTOCOL')
        b.loadPlugin(this.driver.pathfinder)
        b.pathfinder.setMovements(movementPolicy(this))
        if(c.observer){
          this.observer=new Observer(data=>b._client.write('custom_payload',{channel,data}))
          b._client.registerChannel(channel,null,true)
          if(c.studio)b._client.registerChannel('tickbridge:studio',null,true)
        }
        return {...this.state(),busy:false,advertised:safeText(info.version.name)}
      } catch(e) {if(this.bot===b)this.leave();throw e}
    },signal,this.cfg.auth==='microsoft'?170000:36000)
  }

  watch(b) {
    const on=(kind,fn)=>b.on(kind,active(this,b,fn))
    const changed=()=>this.changes.notify()
    const emit=(kind,fields)=>{this.journal.append(kind,fields);changed()}
    for(const kind of ['move','chunkColumnLoad','chunkColumnUnload','heldItemChanged','entitySpawn','entityGone','entityMoved','game'])
      on(kind,changed)
    on('blockUpdate',(prior,next)=>{
      if(prior && next && prior.stateId!==next.stateId && b.entity?.position &&
          next.position.distanceTo(b.entity.position)<=8)
        emit('block',{at:point(next.position),from:prior.name,to:next.name})
      else changed()
    })
    b.once('spawn',active(this,b,()=>b.inventory.on('updateSlot',active(this,b,changed))))
    on('error',e=>{this.lastError=safeText(e.message);emit('error',{message:this.lastError})})
    on('kicked',msg=>{
      const reason=String(msg?.value?.fallback?.value??msg?.fallback??msg?.value?.translate?.value??display(msg))
      if(/please install (?:neo)?forge|requires? (?:a )?(?:fabric|(?:neo)?forge|client mod)|missing required (?:client )?mods?|multiplayer\.disconnect\.incompatible_mod/i.test(reason))
        this.kickCode='CLIENT_MOD_REQUIRED'
      this.lastError=safeText(reason,240)
      emit('kick',{reason:this.lastError,code:this.kickCode})
    })
    on('end',reason=>{
      this.connected=false
      this.login=false
      this.inventorySync=false
      this.bot=undefined
      this.shopWindow=undefined
      this.storageWindow=undefined
      this.observer?.close()
      this.observer=undefined
      this.revision++
      emit('end',{reason:safeText(reason)})
    })
    let dimension
    on('login',()=>{
      if(this.login)this.invalidate('backend')
      this.login=true
      dimension=b.game.dimension
      emit('login')
    })
    on('game',()=>{
      if(dimension!==undefined&&dimension!==b.game.dimension)this.invalidate('dimension')
      dimension=b.game.dimension
    })
    b._client.on('window_items',active(this,b,packet=>{if(packet.windowId===0){this.inventorySync=true;changed()}}))
    on('spawn',()=>{this.connected=true;emit('spawn',{at:point(b.entity.position)})})
    on('death',()=>emit('death'))
    on('respawn',()=>{this.invalidate('respawn');emit('respawn',{dimension:b.game.dimension})})
    on('playerJoined',player=>emit('join',{player:safeText(player.username,32)}))
    on('playerLeft',player=>emit('quit',{player:safeText(player.username,32)}))
    on('experience',()=>emit('experience',{level:b.experience?.level}))
    on('path_update',path=>emit('path',{status:path.status,length:path.path?.length}))
    on('goal_reached',()=>emit('arrived',{at:point(b.entity.position)}))
    on('health',()=>emit('health',{health:b.health,food:b.food}))
    on('forcedMove',()=>emit('teleport',{at:point(b.entity.position)}))
    on('windowOpen',w=>{
      this.revision++
      emit('open',{id:w.id,type:w.type,title:plain(w.title)})
      this.screens.record(w,this.ref,false)
      w.on('updateSlot',active(this,b,()=>{if(b.currentWindow===w){this.revision++;changed()}}))
    })
    on('windowClose',w=>{
      if(w)this.screens.record(w,this.ref,true)
      this.shopWindow=undefined
      this.storageWindow=undefined
      this.revision++
      emit('close')
    })
    on('title',(value,type)=>emit('title',{type,text:display(value)}))
    on('messagestr',(text,source)=>{
      const match=this.cfg.shop && source!=='chat' && receiptPattern.exec(text)
      if(match){
        emit('receipt',{action:match[1],balance:+match[2],count:+match[3],item:match[4],
          uuid:match[5],x:+match[6],z:+match[7],plot:match[8],text})
      }else emit('message',{source,text:safeText(text,300)})
    })
    if(this.cfg.observer) b._client.on('custom_payload',active(this,b,packet=>{
      if(packet.channel!==channel || !Buffer.isBuffer(packet.data) || packet.data.length>32766) return
      try {
        const response=JSON.parse(packet.data.toString('utf8'))
        if(response.uuid===b.player?.uuid)this.observer?.receive(response)
      }catch{emit('observer_error')}
    }))
  }

  async inspect(at,signal,positions=at?[at]:[],mask=15) {
    requireThat(this.cfg.observer,'OBSERVER_DISABLED')
    const b=this.live
    requireThat(this.observer,'OBSERVER_UNAVAILABLE')
    const check=fence(this)
    const started=Date.now()
    const reply=await this.observer.read(positions,signal,mask)
    check()
    requireThat(this.bot===b,'DISCONNECTED')
    {
      if(this.cfg.managed) requireThat(reply.version===this.cfg.server && reply.build===this.cfg.build,'BUILD_MISMATCH')
      if(at)requireThat(reply.block,'BLOCK_UNAVAILABLE','The Observer reads only loaded blocks within 8 blocks.')
      const {version,build,uuid,tick,world,position,health,gameMode,tps,mspt,online,plugins,view,inventory,block,events}=reply
      requireThat((!(mask&1) || inventory && Object.values(inventory).every(n=>Number.isSafeInteger(n) && n>=0)) &&
        Array.isArray(position) && position.length===3 && position.every(Number.isFinite),'INVALID_OBSERVATION')
      const counts=new Map()
      if(mask&1)for(const i of (b.currentWindow||b.inventory).items()){
        const key='minecraft:'+i.name
        counts.set(key,(counts.get(key)??0)+i.count)
      }
      const differences=[]
      if(mask&1)for(const name of new Set([...Object.keys(inventory),...counts.keys()])){
        const client=counts.get(name)??0,server=inventory[name]??0
        if(client!==server)differences.push({name,client,server})
      }
      const clientBlock=at?b.blockAt(new this.driver.Vec3(...at),false):null
      const comparison={inventoryDifferences:differences.slice(0,40),
        positionDistance:+b.entity.position.distanceTo(new this.driver.Vec3(...position)).toFixed(3),
        blockMatches:at?(clientBlock?'minecraft:'+clientBlock.name===block:null):undefined}
      const paperMarker=markerFor(reply,this.journal.session)
      return {source:'paper',evidence:evidence('server','player and requested loaded blocks',started,
          {tick,requested:positions.length,known:reply.blocks.filter(Boolean).length}),player:this.name,version,build,uuid,tick,world,position,health,gameMode,
        tps,mspt,online,plugins,view,inventory,block,events,comparison,paperMarker,
        droppedThrough:reply.droppedThrough,blocks:at?undefined:reply.blocks}
    }
  }

  scan({kind,at,match,radius,limit}) {
    const b=this.live, p=b.entity.position
    const describe=pos=>{
      const block=b.blockAt(pos,false)
      return block?{name:block.name,at:point(pos),state:block.getProperties(),distance:+pos.distanceTo(p).toFixed(1)}:{at:point(pos),unloaded:true}
    }
    if(kind==='block'){
      requireThat(at,'POSITION_REQUIRED')
      const target=new this.driver.Vec3(...at)
      requireThat(target.distanceTo(p)<=32,'OUT_OF_RANGE')
      return {block:describe(target)}
    }
    if(kind==='blocks'){
      requireThat(match && Object.hasOwn(b.registry.blocksByName,match),'BLOCK_REQUIRED')
      const positions=b.findBlocks({matching:b.registry.blocksByName[match].id,maxDistance:radius,count:limit})
      return {blocks:positions.map(describe)}
    }
    if(kind==='entities'){
      const entities=Object.values(b.entities).filter(e=>e!==b.entity && e.position && (!match||e.name===match))
        .map(e=>({id:e.id,name:e.name,player:e.username,at:point(e.position),distance:+p.distanceTo(e.position).toFixed(2)}))
        .filter(e=>e.distance<=radius).sort((a,b)=>a.distance-b.distance).slice(0,limit)
      return {entities}
    }
    const block=b.blockAtCursor(5)
    return {standingOn:describe(p.floored().offset(0,-1,0)),lookingAt:block?describe(block.position):null}
  }

  async act(action,signal,brief=false) {
    authorize(this.cfg,action)
    return this.exclusive(action.op,async abort=>{
      const before=this.journal.mark(),start=performance.now()
      const duration=()=>+(performance.now()-start).toFixed(2)
      try{
        const check=fence(this)
        const result=await perform(this,action,abort)
        check()
        const after=this.journal.mark()
        const w=this.live.currentWindow
        const state=brief?{player:this.name,marker:after,position:point(this.bot.entity.position),
          menu:w?{id:w.id,ref:this.ref}:null}:{...this.state(),busy:!!this.plan}
        const safe=['chat','command'].includes(action.op)?{op:action.op,redacted:true}:action
        this.trace.push({action:safe,session:before.session,from:before.after,to:after.after,elapsedMs:duration()})
        return {action:action.op,before,...result,effect:effect(action,result),state}
      }catch(e){
        this.trace.push({op:action.op,error:e.code||'ACTION_FAILED',session:before.session,
          from:before.after,to:this.journal.cursor,elapsedMs:duration()})
        throw e
      }finally{if(this.trace.length>100)this.trace.shift()}
    },signal,20000)
  }

  async wait(condition,timeout,signal) {
    const check=fence(this)
    const result=await waitCondition(this,condition,timeout,signal)
    check()
    return {...result,evidence:evidence(condition.op.startsWith('paper_')?'server':'bot',condition.op)}
  }
}
