import { randomUUID } from 'node:crypto'

const validId = (x) => typeof x === 'string' && /^[a-z0-9][a-z0-9_.:-]{0,95}$/i.test(x)
const windowKey = (w) => Number.isSafeInteger(w?.pid) && w.pid > 0 &&
  Number.isSafeInteger(w?.windowId) && w.windowId > 0 ? `${w.pid}:${w.windowId}` : null

/**
 * Internal scheduler. Only a trusted backend may certify a complete set of
 * isolated effects (including indirect changes) and enforce scope at commit.
 * Unknown actions hold a window lock. Plans and task text grant no permission.
 */
export function createMouseSwarm({ describe, run, maxWorkers = 4, signal, now = Date.now, ttlMs = 30_000 }) {
  if (typeof describe !== 'function' || typeof run !== 'function' || !Number.isInteger(maxWorkers) ||
      maxWorkers < 1 || maxWorkers > 16 || !(ttlMs > 0 && ttlMs <= 60_000)) throw Error('Invalid scheduler options')

  const records = new Map(), active = new Map(), idle = new Set()
  const live = new Set(['queued', 'running'])
  let stopped = false, scheduled = false
  function wake() {
    if (!scheduled) { scheduled = true; queueMicrotask(pump) }
  }
  function stop() {
    stopped = true
    for (const record of records.values()) cancel(record.task.id)
    wake()
  }
  function cancel(id) {
    const r = records.get(id)
    if (r?.status === 'queued') r.status = 'stopped'
    else if (r?.status === 'running') r.controller.abort()
    else return false
    wake()
    return true
  }
  signal?.addEventListener('abort', stop, { once: true })
  if (signal?.aborted) stop()

  function enqueue(tasks, { before = [] } = {}) {
    if (stopped) throw Error('Scheduler stopped')
    if (!Array.isArray(tasks) || !tasks.length || records.size + tasks.length > 256) throw Error('Expected 1–256 tasks per scheduler')
    const added = new Map()
    for (const t of tasks) {
      const { id, goal, mode, after = [] } = t ?? {}
      const key = windowKey(t?.window)
      if (!validId(id) || records.has(id) || added.has(id) || !key ||
          typeof goal !== 'string' || !goal.trim() || goal.length > 400 ||
          !['observe','interact','focus'].includes(mode) || !Array.isArray(after) ||
          after.some(x => !validId(x)) || new Set(after).size !== after.length) throw Error('Invalid task')
      const {pid,windowId} = t.window
      added.set(id,{ task:Object.freeze({id,goal,mode,window:Object.freeze({pid,windowId}),after:Object.freeze([...after])}),
        key,status:'queued' })
    }
    // Admit new work and extend queued barriers atomically, so an existing
    // verification/submit task cannot run before newly discovered prerequisites.
    if (!Array.isArray(before) || new Set(before).size !== before.length ||
        before.some(id => records.get(id)?.status !== 'queued')) throw Error('Expected queued barriers')
    const revisions = new Map(before.map(id => {
      const {task} = records.get(id)
      return [id, Object.freeze({...task, after:Object.freeze([...task.after,...added.keys()])})]
    }))
    const seen = new Set(), trail = new Set()
    function visit(id) {
      if (seen.has(id)) return
      const task = revisions.get(id) ?? added.get(id)?.task ?? records.get(id)?.task
      if (!task || trail.has(id)) throw Error('Missing or cyclic dependency')
      trail.add(id)
      for (const dep of task.after) visit(dep)
      trail.delete(id)
      seen.add(id)
    }
    for (const id of added.keys()) visit(id)
    for (const id of revisions.keys()) visit(id)
    for (const [id,task] of revisions) records.get(id).task = task
    for (const [id,r] of added) records.set(id,r)
    wake()
  }
  function classify(r) {
    if (r.task.mode !== 'interact') return null
    const d = describe(r.task)
    return d?.isolated === true && Array.isArray(d.resources) && d.resources.length &&
      d.resources.length <= 64 && d.resources.every(validId) ? new Set(d.resources) : null
  }
  function conflicts(r, running) {
    if (r.task.mode === 'focus' || running.task.mode === 'focus') return true
    return r.key === running.key && (!r.resources || !running.resources ||
      [...r.resources].some(x => running.resources.has(x)))
  }
  async function dispatch(r, slot) {
    const controller = new AbortController()
    r.controller = controller
    r.status = 'running'
    r.slot = slot
    active.set(slot,r)
    let current
    const ensureLive = () => {
      if (controller.signal.aborted || r.status !== 'running') throw Error('Task stopped or no longer active')
    }
    const scope = Object.freeze({
      slot, cursorSession:'dsh-mouse-'+randomUUID(), signal:controller.signal, window:r.task.window,
      recordObservation(window) {
        ensureLive()
        if (windowKey(window) !== r.key) throw Error('Wrong observation window')
        return current = Object.freeze({at:now()})
      },
      commit(window, observation, perform, { resource, focus = false } = {}) {
        ensureLive()
        if (r.task.mode === 'observe' || (focus && r.task.mode !== 'focus') ||
            windowKey(window) !== r.key || !current || current !== observation ||
            now()-current.at > ttlMs || (r.resources && !r.resources.has(resource)) ||
            typeof perform !== 'function') throw Error('Action outside authorized scope or stale observation')
        current = undefined
        // A trusted adapter must apply the operation synchronously or recheck
        // cancellation, target validity and scope at its actual side effect.
        return perform()
      },
    })
    try {
      await run(r.task,scope)
      r.status = controller.signal.aborted ? 'stopped' : 'completed'
    } catch {
      r.status = controller.signal.aborted ? 'stopped' : 'failed'
    } finally {
      active.delete(slot)
      wake()
    }
  }
  function pump() {
    scheduled = false
    let changed
    do {
      changed = false
      for (const r of records.values()) {
        if (r.status !== 'queued') continue
        const deps = r.task.after.map(id => records.get(id).status)
        if (deps.some(s => s === 'failed' || s === 'blocked' || s === 'stopped')) {
          r.status = 'blocked'
          changed = true
          continue
        }
        if (active.size >= maxWorkers || deps.some(s => s !== 'completed')) continue
        try { r.resources = classify(r) } catch { r.status = 'failed'; changed = true; continue }
        if ([...active.values()].some(x => conflicts(r,x))) continue
        let slot = 1
        while (active.has(slot)) slot++
        void dispatch(r,slot)
      }
    } while (changed)
    if (![...records.values()].some(r => live.has(r.status))) {
      for (const resolve of idle) resolve(snapshot())
      idle.clear()
    }
  }
  function snapshot() {
    return new Map([...records].map(([id,r]) => [id,{status:r.status,slot:r.slot}]))
  }
  function whenIdle() {
    return ![...records.values()].some(r => live.has(r.status)) ? Promise.resolve(snapshot()) :
      new Promise(resolve => idle.add(resolve))
  }
  return Object.freeze({ enqueue, cancel, stop, snapshot, whenIdle })
}
