import { defineTool } from '@deepseek-ai/dsh-tools'
import { createMouseSwarm } from './mouse-swarm.js'

/**
 * Register only with an explicitly injected adapter. The model can request
 * work, but the adapter chooses the window, concrete targets and permissions.
 */
export function registerHarnessSwarm(ctx, adapter) {
  if (!adapter || typeof adapter.open !== 'function') throw Error('Swarm requires a trusted adapter')
  return ctx.tools.register(defineTool({
    name: adapter.name,
    description: adapter.description,
    parameters: adapter.parameters,
    output: {
      schema:{type:'object',additionalProperties:false,properties:{
        ok:{type:'boolean',required:true},result:{type:'string',required:true}
      }},
      render:(_args,value)=>[{type:'text',text:value.result}],
    },
    async execute(args, exec) {
      if (!exec?.agent || !exec.signal) return {ok:false,result:'Harness Agent context required'}
      const deadline = AbortSignal.timeout(20_000)
      const signal = AbortSignal.any([exec.signal,deadline])
      if (signal.aborted) return {ok:false,result:'Cancelled before execution'}
      let queue, job
      try {
        job = await adapter.open(args, {agent:exec.agent,signal})
        queue = createMouseSwarm({describe:job.describe,run:job.run,maxWorkers:job.maxWorkers,signal})
        queue.enqueue(job.tasks)
        const statuses = await queue.whenIdle()
        const ok = [...statuses.values()].every(row=>row.status === 'completed')
        return {ok,result:JSON.stringify({ok,statuses:Object.fromEntries(statuses),report:await job.report?.()})}
      } catch {
        return {ok:false,result:'Swarm did not complete safely'}
      } finally {
        queue?.stop()
        await job?.dispose?.()
      }
    },
  }))
}
