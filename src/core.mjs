import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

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
    this.reset()
  }

  reset() {
    this.session = randomUUID()
    this.cursor = 0
    this.rows = []
  }

  mark() {
    return { session: this.session, after: this.cursor }
  }

  append(kind, fields = {}) {
    const row = { ...fields, kind, seq: ++this.cursor, time: Date.now() }
    this.rows.push(row)
    if (this.rows.length > this.capacity) this.rows.shift()
    return row
  }

  page({ session, after, limit = 32 }) {
    requireThat(this.session === session && after <= this.cursor, 'STALE_CURSOR', 'Observe again after reconnect.')
    requireThat(after >= this.cursor - this.rows.length, 'TRACE_GAP', 'The event ring wrapped. Take a new snapshot.')
    const events = this.rows.filter(row => row.seq > after).slice(0, limit)
    const cursor = events.at(-1)?.seq ?? after
    return { session, cursor, more: cursor < this.cursor, events }
  }
}

// Keep successful and failed outcomes, including in-flight requests. Never evict
// a key silently: reusing an old ID must not repeat a world mutation.
export class Requests {
  constructor(max = 1024) {
    this.max = max
    this.records = new Map()
  }

  async once(id, input, run) {
    const key = sha(JSON.stringify(input))
    const cached = this.records.get(id)
    if (cached) {
      requireThat(cached.key === key, 'REQUEST_CONFLICT', 'Choose a new requestId for changed input.')
      return { ...await cached.promise, cached: true }
    }
    requireThat(this.records.size < this.max, 'SESSION_LIMIT', 'Reconnect the MCP client before more actions.')
    const promise = Promise.resolve().then(run)
    this.records.set(id, { key, promise })
    return await promise
  }
}

export async function until(check, timeout = 5000, signal) {
  const end = Date.now() + timeout
  do {
    if (signal?.aborted) throw new Failure('CANCELLED')
    const result = await check()
    if (result) return result
    await sleep(40)
  } while (Date.now() < end)
  throw new Failure('CONDITION_TIMEOUT', 'The requested observation did not arrive within the time limit.')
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
