import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { openBrowserFixture } from './swarm-browser.mjs'

const [packageEntry,browserDeps]=process.argv.slice(2)
if(!packageEntry||!browserDeps) throw Error('Pass the installed package index.js and isolated browser dependencies')
const d=await mkdtemp(join(tmpdir(),'dsh-installed-smoke-'))
const controller=new AbortController()
const fixture=await openBrowserFixture(resolve(browserDeps),controller.signal)
const clickCalls=[]
const server=createServer(async(req,res)=>{
  const parts=[]
  for await(const part of req)parts.push(part)
  try {
    assert.equal(req.url,'/fixture-driver')
    const {tool,args}=JSON.parse(Buffer.concat(parts).toString())
    let data
    if(tool==='start_session') data={ok:true}
    else if(tool==='list_windows')data={windows:[{pid:701,window_id:81,app_name:'Isolated Test Browser',title:'Counter Fixture'}]}
    else if(tool==='get_window_state'){
      assert.equal(args.tree_format,'elements')
      assert.equal(args.pid,701); assert.equal(args.window_id,81)
      data={elements:[
        {label:'Record one click',role:'AXButton',element_token:'fixture-button'},
        {label:'Unrelated button',role:'AXButton',element_token:'fixture-other'},
        {label:'Verified counter',role:'AXStaticText',value:String(await fixture.readCounter())},
      ]}
    } else if(tool==='click') {
      assert.equal(args.pid,701);assert.equal(args.window_id,81)
      assert.equal(args.element_token,'fixture-button')
      assert.equal(args.count,1);assert.equal(args.delivery_mode,'background')
      clickCalls.push(args)
      await fixture.clickCounter()
      data={status:'delivered'}
    } else throw Error('Command outside fixture')
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))
  } catch(error){res.writeHead(400).end(String(error.message))}
})
server.listen(0,'127.0.0.1')
try{
  await once(server,'listening')
  const driver=join(d,'fixture-driver')
  await writeFile(driver,`#!/usr/bin/env node
const [, , action, tool, arg]=process.argv
if(action!=='call')process.exit(2)
fetch('http://127.0.0.1:${server.address().port}/fixture-driver',{method:'POST',body:JSON.stringify({tool,args:JSON.parse(arg)})})
.then(async r=>{if(!r.ok)throw Error(await r.text());process.stdout.write(await r.text())})
.catch(e=>{process.stderr.write(e.message);process.exitCode=1})
`,{mode:0o700})
  process.env.CUA_DRIVER_BIN=driver
  const {apply,Config}=await import(pathToFileURL(resolve(packageEntry)))
  const tools=new Map()
  const allowed={checks:[{button:'Record one click',readback:'Verified counter',before:'0',after:'1'}]}
  const exec={agent:{id:'isolated-fixture-agent'},signal:controller.signal}
  const common={cursorTheme:'',allowedApps:['Isolated Test Browser']}
  const context={tools:{register:tool=>tools.set(tool.name,tool)},approval:{request:async()=> 'denied'}}
  apply(context,Config(common))
  assert.equal(tools.has('computer_swarm'),false)
  tools.clear()
  apply(context,Config({...common,swarmApp:'Isolated Test Browser',swarmWindowTitle:'Counter Fixture',swarmButtons:['Record one click']}))
  assert.ok(tools.has('computer_swarm'))
  assert.equal((await tools.get('computer_swarm').execute(allowed,exec)).ok,false)
  assert.equal(await fixture.readCounter(),0)
  context.approval.request=async({toolName,reason})=>{
    assert.equal(toolName,'computer_swarm');assert.match(reason,/Record one click/)
    return 'allowed-once'
  }
  assert.equal((await tools.get('computer_swarm').execute({checks:[{...allowed.checks[0],button:'Unrelated button'}]},exec)).ok,false)
  const result=await tools.get('computer_swarm').execute(allowed,exec)
  assert.equal(result.ok,true,result.result)
  assert.deepEqual(JSON.parse(result.result).report.verified,[{button:'Record one click',before:'0',after:'1'}])
  const state=await fixture.state()
  assert.deepEqual(state.clicks,[{trusted:true,target:'Record one click'}])
  assert.equal(state.unrelated,0);assert.equal(state.submitted,0);assert.equal(clickCalls.length,1)
  console.log(JSON.stringify({installedEntry:true,defaultDisabled:true,unapprovedDenied:true,unlistedDenied:true,driver:'isolated-browser-bridge',before:0,after:1,trustedClicks:1,unrelatedClicks:0}))
} finally{
  server.closeAllConnections()
  server.close()
  await fixture.close()
  await rm(d,{recursive:true,force:true})
}
