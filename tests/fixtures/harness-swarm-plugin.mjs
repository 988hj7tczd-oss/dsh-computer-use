import { setTimeout as wait } from 'node:timers/promises'
import { registerHarnessSwarm } from '../../lib/harness-swarm.js'
import { openBrowserFixture } from './swarm-browser.mjs'
import { currentRoute } from '../../lib/vision.js'

export const name = 'dsh-swarm-test-fixture'
export const inject = ['tools']
const fixtureWindow = Object.freeze({pid:1,windowId:1})
const fields = Object.freeze(['profile','address','order'])
export function apply(ctx) {
  registerHarnessSwarm(ctx,{
    name:'computer_swarm_fixture',
    description:'TEST ONLY. Write selected synthetic fields in the isolated in-memory form, optionally submit once, or click and read back the isolated browser counter. No OS access.',
    parameters:{
      fields:{type:'array',required:true,items:{type:'string',enum:fields}},
      submit:{type:'boolean',required:true},
      canvas:{type:'boolean'},
      counter:{type:'boolean'},
    },
    async open({fields:selected,submit,canvas=false,counter=false},exec){
      if (!selected.length || selected.length>fields.length || new Set(selected).size!==selected.length) throw Error('Invalid test fields')
      if (counter&&(canvas||submit||selected.length!==1||selected[0]!=='profile')) throw Error('Invalid counter mode')
      if (canvas&&submit) throw Error('Canvas cannot submit a form')
      const browser=process.env.DSH_SWARM_BROWSER_DEPS ?
        await openBrowserFixture(process.env.DSH_SWARM_BROWSER_DEPS,exec.signal) : null
      if ((canvas||counter)&&!browser) throw Error('Browser fixture required')
      const values=new Map(), cursors=new Set()
      let active=0,peak=0,submitted=0,readback
      const tasks = selected.map(id=>({id,goal:id,window:fixtureWindow,mode:'interact'}))
      if(submit)tasks.push({id:'submit',goal:'Validate and submit',mode:'interact',window:fixtureWindow,after:[...selected]})
      return {
        tasks, maxWorkers:4,
        describe:({id})=>fields.includes(id)?{isolated:true,resources:[id]}:null,
        async run({id},scope){
          const o=scope.recordObservation(fixtureWindow)
          if(id==='submit'){
            await scope.commit(fixtureWindow,o,async()=>{
              if(!selected.every(field=>values.get(field)===('fixture:'+field))) throw Error('Incorrect fields')
              if(browser) await browser.submit(selected)
              submitted++
            })
            return
          }
          cursors.add(scope.cursorSession)
          active++; peak=Math.max(active,peak)
          try {
            if (canvas) await scope.commit(fixtureWindow,o,()=>browser.pointer(id,scope.slot,'pointerdown'),{resource:id})
            await wait(35,undefined,{signal:scope.signal})
            const last=canvas?scope.recordObservation(fixtureWindow):o
            await scope.commit(fixtureWindow,last,async()=>{
              if(canvas) await browser.pointer(id,scope.slot,'pointerup')
              else if(counter){
                const before=await browser.readCounter()
                await browser.clickCounter()
                const after=await browser.readCounter()
                if(before!==0||after!==1) throw Error('Counter did not advance exactly once')
                readback={before,after}
                return
              }
              else if(browser) await browser.write(id)
              values.set(id,'fixture:'+id)
            },{resource:id})
          } finally {active--}
        },
        report:async()=>({fixture:true,peakWorkers:peak,distinctCursors:cursors.size,written:[...values.keys()],
          submitted,readback,route:currentRoute(exec),browser:await browser?.state()}),
        dispose:()=>browser?.close(),
      }
    }
  })
}
