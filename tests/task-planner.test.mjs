import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDesktopPlan, runDesktopPlan } from '../lib/task-planner.js'
import { currentRoute, routeImageCapable } from '../lib/vision.js'

const left = {pid:101,windowId:11}, right = {pid:102,windowId:12}
const task = (id, window, mode='observe', after=[]) => ({id,window,mode,after,goal:'Work in a local test fixture'})
const summary = (waves) => waves.map(w=>w.map(t=>[t.id,t.mouse]))

test('assigns two independent windows; dependent write waits for both', () => {
  const input=[task('readA',left),task('readB',right),task('write',left,'interact',['readA','readB'])]
  assert.deepEqual(summary(buildDesktopPlan(input)),[[['readA',1],['readB',2]],[['write',1]]])
  assert.deepEqual(summary(buildDesktopPlan(input,{maxWorkers:1})),[[['readA',1]],[['readB',1]],[['write',1]]])
})
test('serializes shared window and reserves entire wave for foreground', () => {
  const input=[task('a',left,'interact'),task('b',left,'interact'),task('c',right,'focus'),task('d',right)]
  assert.deepEqual(summary(buildDesktopPlan(input)),[[['a',1],['d',2]],[['b',1]],[['c',1]]])
})
test('rejects ambiguous and cyclic work', () => {
  assert.throws(()=>buildDesktopPlan([task('a',null)]),/exact observed/)
  assert.throws(()=>buildDesktopPlan([task('a',left,'unknown')]),/execution mode/)
  assert.throws(()=>buildDesktopPlan([task('a',left,'observe',['b'])]),/Unknown/)
  assert.throws(()=>buildDesktopPlan([task('a',left,'observe',['b']),task('b',right,'observe',['a'])]),/Cyclic/)
})
test('distinct cursor sessions and scoped observations; refuses wrong window, reuse, expired observation', async () => {
  let time=100, scopes={}
  const outcomes=await runDesktopPlan([task('a',left,'interact'),task('b',right,'interact')], async(t,s)=>{
    scopes[t.id]=s
    const obs=s.recordObservation(s.window)
    if (t.id==='a') {
      await Promise.resolve()
      assert.notEqual(scopes.a.cursorSession,scopes.b.cursorSession)
      assert.throws(()=>s.requireAction(s.window,scopes.b.recordObservation(right)),/Wrong/)
      assert.throws(()=>s.requireAction(right,obs),/Wrong/)
      s.requireAction(left,obs)
      assert.throws(()=>s.requireAction(left,obs),/Wrong/)
    } else {
      assert.throws(()=>s.requireAction(right,obs,{focus:true}),/not authorized/)
      return
    }
    const fresh=s.recordObservation(left)
    time+=100
    assert.throws(()=>s.requireAction(left,fresh),/expired/)
  },{now:()=>time,ttlMs:20})
  assert.equal(outcomes.get('a').status,'completed')
  assert.equal(outcomes.get('b').status,'completed')
  assert.throws(()=>scopes.a.recordObservation(left),/no longer active/)
})
test('stop prevents future work; failed prerequisites block their dependent', async () => {
  let n=0
  const controller=new AbortController()
  const items=[task('a',left),task('b',right,'observe',['a'])]
  const out=await runDesktopPlan(items,async(_,s)=>{n++;controller.abort();assert.throws(()=>s.recordObservation(left),/stopped/)},{signal:controller.signal})
  assert.equal(n,1);assert.equal(out.get('b').status,'stopped')
  const bad=await runDesktopPlan(items,()=>{throw Error('fixture failure')})
  assert.equal(bad.get('a').status,'failed');assert.equal(bad.get('b').status,'blocked')
})
test('uses complete host-selected route without combining providers or switching accounts', async () => {
  const host={agent:{model:{current:()=>({provider:'active-provider',model:'active-model'})},
    session:{requestHeader:()=>({config:{provider:'incomplete'}})}}}
  assert.deepEqual(currentRoute(host),{provider:'active-provider',model:'active-model'})
  assert.deepEqual(currentRoute({agent:{...host.agent,session:{requestHeader:()=>({config:{provider:'inflight',model:'turn-model'}})}}}),{provider:'inflight',model:'turn-model'})
  const calls=[]
  assert.equal(await routeImageCapable({get:()=>({resolveModelInfo:(...args)=>{calls.push(args);return {inputModalities:['image']} }})},host),true)
  assert.deepEqual(calls,[['active-provider','active-model']])
  assert.deepEqual(currentRoute({agent:{model:{current:()=>({provider:'incomplete'})},options:{model:'bad'}}}),{})
  assert.equal(await routeImageCapable({get:()=>({resolveModelInfo:()=>({inputModalities:['text']})})},host),false)
})
