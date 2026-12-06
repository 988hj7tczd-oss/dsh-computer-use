import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const host = process.argv[2]
if (!host) throw Error('Pass the path to the installed deepseek dsh executable')
const cli=resolve(host), exec=promisify(execFile)
const browserDeps=process.argv[3]?resolve(process.argv[3]):null
const root=await mkdtemp(join(tmpdir(),'dsh-swarm-fixture-'))
const plugin=fileURLToPath(new URL('harness-swarm-plugin.mjs',import.meta.url))
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
  ['PATH','LANG','LC_ALL','TZ','SYSTEMROOT','WINDIR'].includes(k)))
Object.assign(env,{DSH_HOME:join(root,'home'),HOME:root,DSH_SWARM_FIXTURE_KEY:'test-placeholder'})
if(browserDeps) env.DSH_SWARM_BROWSER_DEPS=browserDeps
const opts={cwd:root,env,timeout:35_000,maxBuffer:2_000_000}
const seen=new Map(), errors=[]
const server=createServer(async(req,res)=>{
  try {
    assert.equal(req.url,'/v1/chat/completions')
    const raw=[]
    for await(const part of req) raw.push(part)
    const b=JSON.parse(Buffer.concat(raw))
    assert.equal(b.model,'scripted-fixture')
    const tool=b.tools?.find(t=>t.function?.name==='computer_swarm_fixture')
    const user=b.messages?.find(m=>m.role==='user')
    const userText=typeof user?.content==='string'?user.content:
      user?.content?.filter?.(part=>part.type==='text').map(part=>part.text).join('\n')
    const match=String(userText).match(/^(SINGLE|FORM|INVALID|CANVAS|BUTTON):/)
    const result=b.messages?.find(m=>m.role==='tool')
    if(match && result) seen.set(match[1],typeof result.content==='string'?result.content:
      result.content?.filter?.(part=>part.type==='text').map(part=>part.text).join('\n'))
    if(match && !result) assert.ok(tool,'Harness did not offer the fixture tool')
    const fields=['SINGLE','BUTTON'].includes(match?.[1])?['profile']:match?.[1]==='INVALID'?['profile','profile']:['profile','address','order']
    const invoke=match && !result
    const delta=invoke?{role:'assistant',tool_calls:[{index:0,id:'call_'+match[1].toLowerCase(),type:'function',
      function:{name:'computer_swarm_fixture',arguments:JSON.stringify({fields,submit:match[1]==='FORM'||match[1]==='INVALID',canvas:match[1]==='CANVAS',counter:match[1]==='BUTTON'})}}]}:
      {role:'assistant',content:match?'Fixture result received.':'Fixture smoke test'}
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    for(const d of [delta,{}]) res.write('data: '+JSON.stringify({id:'chatcmpl-fixture',object:'chat.completion.chunk',created:1,
      model:b.model,choices:[{index:0,delta:d,finish_reason:Object.keys(d).length?null:invoke?'tool_calls':'stop'}]})+'\n\n')
    res.end('data: [DONE]\n\n')
  } catch(e) { errors.push(e);res.writeHead(400).end('Invalid fixture request') }
})
server.listen(0,'127.0.0.1')
try {
  await once(server,'listening')
  const {stdout:version}=await exec(cli,['--version'],opts)
  await exec(cli,['headless','--help'],opts)
  const profile=join(env.DSH_HOME,'profiles','headless')
  await mkdir(profile,{recursive:true})
  await writeFile(join(profile,'cordis.patch.yml'),`
- id: session-telemetry-otel
  disabled: true
- id: agent-default-model
  config: { provider: swarm-fixture, model: scripted-fixture }
- id: llm-pi-ai
  config:
    providers:
      swarm-fixture:
        apiKeyEnv: DSH_SWARM_FIXTURE_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${server.address().port}/v1
        models: [{ id: scripted-fixture }]
- insert:
    - id: swarm-fixture-tool
      name: ${JSON.stringify(plugin)}
`)
  const scenarios=[['SINGLE',1,0],['FORM',3,1],['INVALID',0,0]]
  if(browserDeps) scenarios.push(['CANVAS',3,0],['BUTTON',1,0])
  for(const [scenario,wantPeak,wantSubmit] of scenarios) {
    const {stdout}=await exec(cli,['headless','--approval-policy','never','--json',
      scenario+': '+(scenario==='BUTTON'?'Find the named button, click it once and verify the visible counter.':'Complete the isolated synthetic form task.')],opts)
    assert.equal(errors.length,0)
    const final=stdout.trim().split('\n').map(line=>JSON.parse(line)).findLast(row=>row.type==='final')
    assert.equal(final?.reason?.kind,'completed')
    if(scenario==='INVALID'){
      assert.equal(seen.get(scenario),'Swarm did not complete safely')
      console.log(JSON.stringify({version:version.trim(),scenario,rejected:true}));continue
    }
    assert.ok(seen.has(scenario), 'No fixture tool result for '+scenario+'; events: '+stdout.slice(-2400))
    const {ok,statuses,report}=JSON.parse(seen.get(scenario))
    assert.equal(ok,true)
    assert.ok(Object.values(statuses).every(x=>x.status==='completed'))
    const expected=scenario==='BUTTON'?[]:wantPeak===1?['profile']:['profile','address','order']
    assert.deepEqual([...report.written].sort(),expected.sort())
    assert.equal(report.peakWorkers,wantPeak)
    assert.equal(report.distinctCursors,wantPeak)
    assert.equal(report.submitted,wantSubmit)
    assert.deepEqual(report.route,{provider:'swarm-fixture',model:'scripted-fixture'})
    if(browserDeps){
      assert.equal(report.browser.submitted,wantSubmit)
      if(scenario==='BUTTON'){
        assert.deepEqual(report.readback,{before:0,after:1})
        assert.deepEqual(report.browser.clicks,[{trusted:true,target:'Record one click'}])
        assert.equal(report.browser.unrelated,0)
        assert.ok(Object.values(report.browser.fields).every(value=>value===''))
      }else if(scenario==='CANVAS'){
        assert.equal(report.browser.hasInk,true)
        assert.equal(report.browser.peakPointers,3)
        assert.equal(report.browser.strokes.length,3)
        assert.equal(new Set(report.browser.strokes.map(s=>s.pointer)).size,3)
        assert.deepEqual(report.browser.strokes.map(s=>s.from[0]).sort((a,b)=>a-b),[20,85,150])
      }else for(const [id,value] of Object.entries(report.browser.fields))
        assert.equal(value,expected.includes(id)?'fixture:'+id:'')
    }
    console.log(JSON.stringify({version:version.trim(),scenario,...report}))
  }
} finally {
  server.closeAllConnections()
  server.close()
  await rm(root,{recursive:true,force:true})
}
