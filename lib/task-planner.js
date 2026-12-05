import { randomUUID } from 'node:crypto'

const bounded = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max
const sameWindow = (a, b) => a.pid === b.pid && a.windowId === b.windowId

/** Input comes from the host Agent, not window text. A plan grants no permissions. */
export function buildDesktopPlan(raw, { maxWorkers = 2 } = {}) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 16 || !Number.isInteger(maxWorkers) || maxWorkers < 1 || maxWorkers > 4) {
    throw new Error('Expected 1–16 tasks and 1–4 available workers')
  }
  const ids = new Set()
  const tasks = raw.map((t) => {
    if (!t || !bounded(t.id, 48) || !/^[a-z][a-z0-9_-]*$/i.test(t.id) || ids.has(t.id) || !bounded(t.goal, 400)) throw new Error('Invalid or duplicate task ID or goal')
    if (!['observe','interact','focus'].includes(t.mode)) throw new Error('Task requires a supported execution mode')
    if (!t.window || !['pid','windowId'].every((k) => Number.isSafeInteger(t.window[k]) && t.window[k] > 0)) throw new Error('Each task needs an exact observed window ID and PID')
    const after = t.after ?? []
    if (!Array.isArray(after) || after.some((p) => typeof p !== 'string') || new Set(after).size !== after.length) throw new Error('Invalid task dependencies')
    ids.add(t.id)
    return Object.freeze({id:t.id,goal:t.goal,mode:t.mode,after:Object.freeze([...after]),window:Object.freeze({pid:t.window.pid,windowId:t.window.windowId})})
  })
  if (tasks.some((t) => t.after.some((id) => !ids.has(id) || id === t.id))) throw new Error('Unknown or self-referential task dependency')
  const pending = [...tasks], completed = new Set(), waves = []
  while (pending.length) {
    const wave = []
    for (const t of pending) {
      if (!t.after.every((id) => completed.has(id))) continue
      if (wave.length === maxWorkers || wave.some((w) => w.mode === 'focus' || t.mode === 'focus' || sameWindow(t.window,w.window))) continue
      wave.push(Object.freeze({...t, mouse:wave.length+1}))
    }
    if (!wave.length) throw new Error('Cyclic task dependencies')
    for (const t of wave) {
      completed.add(t.id)
      pending.splice(pending.findIndex((p) => p.id === t.id),1)
    }
    waves.push(Object.freeze(wave))
  }
  return Object.freeze(waves)
}

/** Isolated execution boundary for a trusted backend. No CUA operations are invoked here. */
export async function runDesktopPlan(tasks, run, { signal, now = Date.now, ttlMs = 30_000, maxWorkers = 2 } = {}) {
  if (typeof run !== 'function' || !(ttlMs > 0 && ttlMs <= 60_000)) throw new Error('A trusted runner and bounded snapshot lifetime are required')
  const waves = buildDesktopPlan(tasks, { maxWorkers })
  const outcomes = new Map(), locks = new Map()
  for (const wave of waves) {
    await Promise.all(wave.map(async t => {
      if (signal?.aborted) { outcomes.set(t.id,{status:'stopped'}); return }
      if (t.after.some((id) => outcomes.get(id)?.status !== 'completed')) { outcomes.set(t.id,{status:'blocked'}); return }
      const owner = Symbol(t.id)
      locks.set(t.id,owner)
      let current = null
      const requireActive = () => {
        if (signal?.aborted || locks.get(t.id) !== owner) throw new Error('Task is stopped or no longer active')
      }
      const scope = Object.freeze({
        signal, window:t.window, cursorSession:'dsh-mouse-'+randomUUID(),
        recordObservation(window) {
          requireActive()
          if (!window || !sameWindow(t.window, window)) throw new Error('Observation window does not match task')
          current = Object.freeze({id:randomUUID(),at:now()})
          return current
        },
        requireAction(window, observation, { focus = false } = {}) {
          requireActive()
          if (t.mode === 'observe' || (focus && t.mode !== 'focus')) throw new Error('Task is not authorized for this action mode')
          if (!window || !sameWindow(t.window,window) || !current || current !== observation || now()-current.at > ttlMs) throw new Error('Wrong or expired observation')
          current = null  // no replay: one observation is consumed per action
        },
      })
      try {
        const value = await run(t, scope)
        outcomes.set(t.id,signal?.aborted ? {status:'stopped'} : {status:'completed',value})
      } catch {
        outcomes.set(t.id,{status:signal?.aborted ? 'stopped' : 'failed'})
      } finally {
        locks.delete(t.id)
      }
    }))
  }
  return outcomes
}
