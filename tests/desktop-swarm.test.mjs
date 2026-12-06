import test from 'node:test'
import assert from 'node:assert/strict'
import { createDesktopSwarmAdapter } from '../lib/desktop-swarm.js'
import { registerHarnessSwarm } from '../lib/harness-swarm.js'

const cfg={allowedApps:['Test App'],swarmApp:'Test App',swarmWindowTitle:'Counter Fixture',swarmButtons:['Record one click','Advance second']}
const check={button:'Record one click',readback:'Counter',before:'0',after:'1'}
const win={pid:42,window_id:17,app_name:'Test App',title:'Counter Fixture'}
function make({approval='allowed-once',duplicate,refuse,windowChanges,cancel,noEffect,password}={}) {
  const c=new AbortController(), log=[]
  let tool, value=0, reads=0
  const ctx={approval:{request:async()=>{log.push('approve');return approval}},tools:{register:t=>{tool=t}}}
  const adapter=createDesktopSwarmAdapter(ctx,cfg,{
    async read(name,params) {
      if(name==='list_windows') {
        reads++
        return {windows:[windowChanges&&reads>1 ? {...win,window_id:18} : win]}
      }
      assert.equal(name,'get_window_state')
      assert.equal(params.tree_format,'elements')
      if(cancel)c.abort()
      const button={role:password?'AXSecureTextField':'AXButton',label:'Record one click',element_token:'token'}
      return {elements:[button,...(duplicate?[button]:[]),{label:'Counter',value}]}
    },
    async action(name,args) {
      log.push('click')
      assert.equal(name,'click')
      assert.equal(args.window_id,17)
      assert.equal(args.count,1)
      assert.equal(args.delivery_mode,'background')
      if(refuse)return {effect:'refused',code:'background_unavailable'}
      if(!noEffect)value++
      return {status:'delivered'}
    },
  })
  registerHarnessSwarm(ctx,adapter)
  return {run:(x=check)=>tool.execute({checks:[x]},{agent:{id:'fixture'},signal:c.signal}),log}
}
test('desktop swarm is opt-in for a nonempty configured app, window and buttons', () => {
  assert.equal(createDesktopSwarmAdapter({},{}),null)
  assert.equal(createDesktopSwarmAdapter({}, {...cfg,allowedApps:['Other']}),null)
  assert.equal(createDesktopSwarmAdapter({}, {...cfg,swarmButtons:['Delete everything']}),null)
})
test('one approved background token click is verified with a fresh structured readback', async()=>{
  const {run,log}=make()
  const r=await run()
  assert.equal(r.ok,true)
  assert.deepEqual(log,['approve','click'])
  assert.deepEqual(JSON.parse(r.result).report.verified,[{button:check.button,before:'0',after:'1'}])
})
for(const [label,p,clicks] of [
  ['denial',{approval:'denied'},0],['ambiguity',{duplicate:true},0],
  ['window replaced',{windowChanges:true},0],['cancellation before click',{cancel:true},0],
  ['password element',{password:true},0],['driver refuses; no retry',{refuse:true},1],
  ['no effect; no retry',{noEffect:true},1],
]) test(label,async()=>{const {run,log}=make(p);assert.equal((await run()).ok,false);assert.equal(log.filter(x=>x==='click').length,clicks)})
test('unconfigured and wrong initial value do not cause a click',async()=>{
  for(const v of [{...check,button:'Other'},{...check,before:'8'}]){
    const {run,log}=make()
    assert.equal((await run(v)).ok,false)
    assert.ok(!log.includes('click'))
  }
})
