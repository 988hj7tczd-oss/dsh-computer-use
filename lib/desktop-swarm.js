import { cuaCall, cuaCallOnce, withSession } from './cua.js'
import { isDangerousLabel } from './guard.js'

const safeLabel = s => typeof s === 'string' && s.length > 0 && s.length <= 100 &&
  !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s)
const positive = n => Number.isSafeInteger(n) && n > 0
const supportedButton = e => ['AXButton','Button','UIA_ButtonControlTypeId','button'].includes(e?.role)
const protectedLabel = s => isDangerousLabel(s) ||
  /delete|remove|reset|format|erase|buy|purchase|payment|transfer|submit|send|order|logout|password|secret|credential|付款|密码|发送|提交/i.test(s)
const visibleValue = e => typeof e.value === 'string' || typeof e.value === 'number' ? String(e.value) : null

export function createDesktopSwarmAdapter(ctx, cfg, io = {read:cuaCall, action:cuaCallOnce}) {
  const app = cfg.swarmApp, title = cfg.swarmWindowTitle
  const allow = Array.isArray(cfg.swarmButtons) ? new Set(cfg.swarmButtons) : new Set()
  if (!safeLabel(app) || !safeLabel(title) || !cfg.allowedApps?.includes(app) ||
    !allow.size || [...allow].some(label => !safeLabel(label) || protectedLabel(label))) return null
  let busy = false
  const read = (tool, params) => io.read(tool, withSession(params))
  return {
    name: 'computer_swarm',
    description: 'Experimental, approval-required button checks on one administrator-configured window. Use only for the user’s explicit instructions. Click each uniquely named button once and verify the observed value of its readback element changed from the requested before value to the requested after value. Shared native input is serialized; no pixels, text entry, or foreground retry.',
    parameters: {
      checks: {type:'array',required:true,items:{type:'object',additionalProperties:false,properties:{
        button:{type:'string',required:true},
        readback:{type:'string',required:true},
        before:{type:'string',required:true},
        after:{type:'string',required:true},
      }}},
    },
    async open({checks}, {agent,signal}) {
      if (busy) throw Error('Another native check is active')
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 4) throw Error('Expected 1–4 checks')
      const parsed = checks.map(({button,readback,before,after})=>{
        if (![button,readback,before,after].every(safeLabel) || !allow.has(button) || before===after) throw Error('Invalid check')
        return Object.freeze({button,readback,before,after})
      })
      if(new Set(parsed.map(x=>x.button)).size!==parsed.length) throw Error('Repeated button')
      busy=true
      try {
        const locate = async () => {
          const data=await read('list_windows',{on_screen_only:true})
          const windows=Array.isArray(data?.windows)?data.windows:[]
          const matches=windows.filter(w=>w.title===title&&w.app_name===app&&positive(w.pid)&&positive(w.window_id))
          if(matches.length!==1) throw Error('Configured window is missing or ambiguous')
          return {pid:matches[0].pid,windowId:matches[0].window_id}
        }
        const window=await locate()
        signal.throwIfAborted()
        const approval=await ctx.approval?.request({agent,toolName:'computer_swarm',
          reason:'Approve one click each in '+app+' / '+title+': '+parsed.map(x=>x.button).join(', ')+'.', signal})
        if(approval!=='allowed-once') throw Error('Click approval not granted')
        signal.throwIfAborted()
        const get = async scope => {
          const latest=await locate()
          if (latest.pid!==window.pid || latest.windowId!==window.windowId) throw Error('Window changed')
          scope.signal.throwIfAborted()
          const state=await read('get_window_state',{pid:window.pid,window_id:window.windowId,
            tree_format:'elements',max_elements:500,include_screenshot:false})
          scope.signal.throwIfAborted()
          if(!Array.isArray(state?.elements)||state.degraded_reason) throw Error('Structured observation unavailable')
          return state.elements
        }
        const recorded=[]
        const tasks=parsed.map((x,j)=>({id:'check-'+j,goal:'Verify button effect',window,mode:'interact',
          after:j?['check-'+(j-1)]:[]}))
        return {tasks,maxWorkers:1,describe:()=>null,dispose:()=>{busy=false},
          report:()=>({mode:'native-serialized',verified:recorded}),
          async run(task,scope) {
            const check=parsed[Number(task.id.split('-')[1])]
            const entries=await get(scope)
            const targets=entries.filter(e=>e.label===check.button)
            const outputs=entries.filter(e=>e.label===check.readback)
            if(targets.length!==1 || !supportedButton(targets[0]) || !targets[0].element_token ||
              outputs.length!==1 || visibleValue(outputs[0])!==check.before) throw Error('Ambiguous or unverifiable observation')
            const observation=scope.recordObservation(window)
            const response=await scope.commit(window,observation,()=>{
              scope.signal.throwIfAborted()
              return io.action('click',withSession({pid:window.pid,window_id:window.windowId,
                element_token:targets[0].element_token,count:1,button:'left',delivery_mode:'background'}))
            })
            if(!response || typeof response!=='object' || Array.isArray(response) || response.error || response.isError ||
              response.code==='background_unavailable'||['refused','rejected','suspected_noop'].includes(response.effect)||response.ok===false) throw Error('Driver refused')
            const after=(await get(scope)).filter(e=>e.label===check.readback)
            if(after.length!==1 || visibleValue(after[0])!==check.after) throw Error('Readback did not match; no retry')
            recorded.push({button:check.button,before:check.before,after:check.after})
          },
        }
      } catch(error) {
        busy=false
        throw error
      }
    },
  }
}
