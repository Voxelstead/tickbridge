import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

export class Failure extends Error {
  constructor(code, message = code, detail) {
    super(message)
    this.code = code
    this.detail = detail
  }
}

export function requireThat(ok, code, message, detail) {
  if (!ok) throw new Failure(code, message, detail)
}

export function safeText(value, max = 240) {
  return String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, max)
}

export function failure(error) {
  return error instanceof Failure
    ? { error: error.code, message: safeText(error.message), detail: error.detail }
    : { error: 'ACTION_FAILED', message: safeText(error?.message ?? error) }
}

export const sha = data => createHash('sha256').update(data).digest('hex')

export class Journal {
  constructor(capacity = 256) {
    this.capacity = capacity
    this.updates = new Changes()
    this.reset()
  }

  reset() {
    this.session = randomUUID()
    this.cursor = 0
    this.rows = []
    this.updates.notify()
  }

  mark() {
    return { session: this.session, after: this.cursor }
  }

  append(kind, fields = {}) {
    const row = { ...fields, kind, seq: ++this.cursor, time: Date.now() }
    this.rows.push(row)
    if (this.rows.length > this.capacity) this.rows.shift()
    this.updates.notify()
    return row
  }

  page({ session, after, limit = 32 }) {
    requireThat(this.session === session && after <= this.cursor, 'STALE_CURSOR', 'Observe again after reconnect.')
    requireThat(after >= this.cursor - this.rows.length, 'TRACE_GAP', 'The event ring wrapped. Take a new snapshot.')
    const start = after - (this.cursor - this.rows.length)
    const events = this.rows.slice(start, start + limit)
    const cursor = events.at(-1)?.seq ?? after
    return { session, cursor, more: cursor < this.cursor, events }
  }

  async read({session,after,limit=32,waitMs=0},filter,signal){
    let result
    const collect=()=>{
      const page=this.page({session,after,limit:this.capacity})
      const hits=filter?page.events.filter(filter):page.events
      const events=hits.slice(0,limit)
      const more=hits.length>limit
      const cursor=more?events.at(-1).seq:this.cursor
      result={session,cursor,more,events}
      // Skip unrelated events already inspected during this long poll.
      after=cursor
      return events.length>0
    }
    if(collect()||!waitMs)return result
    try{await this.updates.wait(collect,waitMs,signal)}
    catch(e){
      if(e.code!=='CONDITION_TIMEOUT')throw e
      collect()
    }
    return result
  }
}

// Keep successful and failed outcomes, including in-flight requests. Never evict
// a key silently: reusing an old ID must not repeat a world mutation.
export class Requests {
  constructor(max = 1024) {
    this.max = max
    this.records = new Map()
  }

  async once(id, input, run, scope) {
    const key = sha(JSON.stringify(input))
    const cached = this.records.get(id)
    if (cached) {
      requireThat(cached.key === key, 'REQUEST_CONFLICT', 'Choose a new requestId for changed input.')
      const reply=await cached.promise
      requireThat(!scope||cached.scope===scope(),'STALE_RESULT','This operation completed in an earlier context. Inspect current state.')
      return { ...reply, cached: true }
    }
    requireThat(this.records.size < this.max, 'SESSION_LIMIT', 'Reconnect the MCP client before more actions.')
    const record={key}
    const promise = Promise.resolve().then(run).then(value=>{record.scope=scope?.();return value})
    record.promise=promise
    this.records.set(id,record)
    return await promise
  }
}

// Register before reading state, remember changes during async reads and
// coalesce bursts of slot or movement notifications into one microtask.
export class Changes {
  listeners=new Set()

  notify(){
    for(const wake of this.listeners)wake()
  }

  wait(check,timeout=5000,signal,repeat=false){
    return new Promise((resolve,reject)=>{
      const deadline=performance.now()+timeout
      const inner=new AbortController()
      let running=false,dirty=false,finished=false
      const finish=(fn,value)=>{
        if(finished)return
        finished=true
        clearTimeout(timer)
        this.listeners.delete(wake)
        signal?.removeEventListener('abort',cancel)
        inner.abort()
        fn(value)
      }
      const cancel=()=>finish(reject,new Failure('CANCELLED'))
      const expire=()=>finish(reject,new Failure('CONDITION_TIMEOUT','The requested observation did not arrive within the time limit.'))
      const timer=setTimeout(expire,timeout)
      const run=async()=>{
        if(finished)return
        if(performance.now()>=deadline)return expire()
        dirty=false
        try {
          const value=await check(inner.signal)
          if(performance.now()>=deadline)return expire()
          if(value)return finish(resolve,value)
        }catch(error){return finish(reject,error)}
        running=false
        if(repeat)setImmediate(wake)
        else if(dirty)wake()
      }
      function wake(){
        if(finished)return
        if(running){dirty=true;return}
        running=true
        queueMicrotask(run)
      }
      if(signal?.aborted)return cancel()
      signal?.addEventListener('abort',cancel,{once:true})
      this.listeners.add(wake)
      wake()
    })
  }
}

export async function bounded(work, ms, signal, cancel) {
  let timer, onAbort
  const stop = new Promise((_, reject) => {
    onAbort = () => reject(new Failure('CANCELLED', 'Cancelled. Inspect the result before continuing.'))
    timer = setTimeout(() => reject(new Failure('TIMEOUT_UNKNOWN_OUTCOME', 'Reconcile game state before retrying.')), ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
  try {
    if (signal?.aborted) throw new Failure('CANCELLED')
    return await Promise.race([Promise.resolve().then(work), stop])
  } catch (e) {
    if (['TIMEOUT_UNKNOWN_OUTCOME', 'CANCELLED'].includes(e.code)) cancel()
    throw e
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export const point = p => [p.x, p.y, p.z].map(n => Math.round(n * 100) / 100)
export const item = s => s ? { slot: s.slot, name: s.name, count: s.count, display: safeText(s.customName || s.displayName, 100) } : null
export const itemCount = (items, name) => items.filter(i => i.name === name).reduce((sum, i) => sum + i.count, 0)
export const range = (p, target) => Math.hypot(p.x - target[0], p.y - target[1], p.z - target[2])
