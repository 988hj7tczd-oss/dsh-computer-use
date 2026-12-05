import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { createMouseSwarm } from '../lib/mouse-swarm.js'

const w = {pid:11,windowId:22}
const task = (id, after=[],mode='interact') => ({id,window:w,goal:id,after,mode})
const latch = () => {
  let release
  const wait = new Promise(r=>{release=r})
  return {wait,release}
}

test('one simple task leases just one cursor; three same-form groups overlap and submit once', async () => {
  const gates = new Map(['profile','address','order'].map(id=>[id,latch()]))
  const values = new Map(), cursors = new Map(), steps=[]
  let submitted=0
  const swarm = createMouseSwarm({
    describe: ({id})=>gates.has(id)?{isolated:true,resources:[id]}:null,
    async run(t,s) {
      steps.push(t.id)
      cursors.set(t.id,s)
      const obs=s.recordObservation(w)
      if (t.id==='submit') {
        s.commit(w,obs,()=>{assert.equal(values.size,3);submitted++})
        return
      }
      if (gates.has(t.id)) {
        await gates.get(t.id).wait
        s.commit(w,obs,()=>values.set(t.id,t.id),{resource:t.id})
      }
    }
  })
  swarm.enqueue([task('simple')])
  assert.equal((await swarm.whenIdle()).get('simple').slot,1)
  swarm.enqueue([task('profile'),task('address'),task('order'),task('submit',['profile','address','order'])])
  await tick()
  assert.deepEqual(steps,['simple','profile','address','order'])
  assert.equal(new Set(['profile','address','order'].map(id=>cursors.get(id).cursorSession)).size,3)
  for(const g of gates.values()) g.release()
  assert.equal((await swarm.whenIdle()).get('submit').status,'completed')
  assert.equal(submitted,1)
})

test('reuse a free slot immediately for newly enqueued canvas work; same object and focus wait', async () => {
  const l=latch(),r=latch(), started=new Map(), drawn=new Set()
  const resources = {left:['object-left'],right:['object-right'],label:['object-left'],other:['object-center']}
  const swarm = createMouseSwarm({
    maxWorkers:2,
    describe: ({id})=>({isolated:true,resources:resources[id]}),
    async run(t,s) {
      started.set(t.id,s)
      if(t.id==='left') await l.wait
      if(t.id==='right') await r.wait
      const obs=s.recordObservation(w)
      s.commit(w,obs,()=>drawn.add(t.id),{resource:resources[t.id]?.[0],focus:t.id==='focus'})
    }
  })
  swarm.enqueue([task('left'),task('right'),task('label'),task('focus',[],'focus')])
  await tick()
  assert.deepEqual([...started.keys()],['left','right'])
  swarm.enqueue([task('other')])
  r.release()
  await tick()
  assert.deepEqual([...started.keys()],['left','right','other'])
  assert.equal(started.get('right').slot,started.get('other').slot)
  assert.notEqual(started.get('right').cursorSession,started.get('other').cursorSession)
  l.release()
  const end=await swarm.whenIdle()
  assert.deepEqual([...drawn],['right','other','left','label','focus'])
  assert.ok([...end.values()].every(x=>x.status==='completed'))
})

test('lock indirect effects together; conflicting work is not started until the old action settles',async()=>{
  const old=latch(), visited=[]
  const swarm = createMouseSwarm({
    describe:({id})=>({isolated:true,resources:id==='country'?['country','region']:['region']}),
    async run(t,s) {
      visited.push(t.id)
      const obs=s.recordObservation(w)
      if(t.id==='country') await old.wait
      s.commit(w,obs,()=>{},{resource:t.id==='country'?'country':'region'})
    }
  })
  swarm.enqueue([task('country'),task('region'),task('submit',['country','region'])])
  await tick()
  assert.deepEqual(visited,['country'])
  assert.equal(swarm.cancel('country'),true)
  await tick()
  assert.deepEqual(visited,['country'])
  old.release()
  const out=await swarm.whenIdle()
  assert.deepEqual(visited,['country','region'])
  assert.equal(out.get('country').status,'stopped')
  assert.equal(out.get('submit').status,'blocked')
})

test('unverified resource claims fail closed and stale, out-of-scope or replayed actions cannot write',async()=>{
  let now=1, writes=0, err
  const swarm = createMouseSwarm({
    now:()=>now,ttlMs:10,
    describe:({id})=>id==='trusted'?{isolated:true,resources:['field-a']}:null,
    async run(t,s) {
      try {
        if(t.id==='trusted') {
          let o=s.recordObservation(w)
          assert.throws(()=>s.commit(w,o,()=>writes++,{resource:'field-b'}),/scope/)
          now+=11
          assert.throws(()=>s.commit(w,o,()=>writes++,{resource:'field-a'}),/stale/)
          o=s.recordObservation(w)
          s.commit(w,o,()=>writes++,{resource:'field-a'})
          assert.throws(()=>s.commit(w,o,()=>writes++,{resource:'field-a'}),/stale/)
        } else {
          const o=s.recordObservation(w)
          assert.throws(()=>s.commit(w,o,()=>writes++,{focus:true}),/scope/)
        }
      } catch(e){err=e;throw e}
    }
  })
  swarm.enqueue([{...task('untrusted'),resources:['field-a']},task('trusted')])
  await swarm.whenIdle()
  assert.equal(err,undefined)
  assert.equal(writes,1)
  assert.throws(()=>swarm.enqueue([task('a',['b']),task('b',['a'])]),/cyclic/)
  assert.equal(swarm.snapshot().has('a'),false)
})

test('newly discovered fields delay a queued submit; cyclic changes do not partially enqueue',async()=>{
  const a=latch(), b=latch(), events=[], values=new Set()
  const swarm=createMouseSwarm({
    describe:({id})=>id==='submit'?null:{isolated:true,resources:[id]},
    async run(t,s) {
      events.push(t.id)
      if(t.id==='first') await a.wait
      if(t.id==='new') await b.wait
      const o=s.recordObservation(w)
      s.commit(w,o,()=>{
        if(t.id==='submit') assert.deepEqual(values,new Set(['first','new']))
        else values.add(t.id)
      },{resource:t.id})
    }
  })
  swarm.enqueue([task('first'),task('submit',['first'])])
  await tick()
  assert.throws(()=>swarm.enqueue([task('cycle',['submit'])],{before:['submit']}),/cyclic/)
  assert.equal(swarm.snapshot().has('cycle'),false)
  swarm.enqueue([task('new')],{before:['submit']})
  await tick()
  assert.deepEqual(events,['first','new'])
  a.release()
  await tick()
  assert.equal(swarm.snapshot().get('submit').status,'queued')
  b.release()
  assert.equal((await swarm.whenIdle()).get('submit').status,'completed')
  assert.deepEqual(events,['first','new','submit'])
})
