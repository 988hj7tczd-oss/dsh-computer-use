import { setTimeout as wait } from 'node:timers/promises'
import { registerHarnessSwarm } from '../../lib/harness-swarm.js'
import { currentRoute } from '../../lib/vision.js'

export const name = 'dsh-swarm-test-fixture'
export const inject = ['tools']
const fixtureWindow = Object.freeze({pid:1,windowId:1})
const fields = Object.freeze(['profile','address','order'])
export function apply(ctx) {
  registerHarnessSwarm(ctx,{
    name:'computer_swarm_fixture',
    description:'TEST ONLY. Write selected synthetic fields in the isolated in-memory form, optionally submit once. No OS access.',
    parameters:{
      fields:{type:'array',required:true,items:{type:'string',enum:fields}},
      submit:{type:'boolean',required:true},
    },
    open({fields:selected,submit},exec){
      if (!selected.length || selected.length>fields.length || new Set(selected).size!==selected.length) throw Error('Invalid test fields')
      const values=new Map(), cursors=new Set()
      let active=0,peak=0,submitted=0
      const tasks = selected.map(id=>({id,goal:id,window:fixtureWindow,mode:'interact'}))
      if(submit)tasks.push({id:'submit',goal:'Validate and submit',mode:'interact',window:fixtureWindow,after:[...selected]})
      return {
        tasks, maxWorkers:4,
        describe:({id})=>fields.includes(id)?{isolated:true,resources:[id]}:null,
        async run({id},scope){
          const o=scope.recordObservation(fixtureWindow)
          if(id==='submit'){
            scope.commit(fixtureWindow,o,()=>{
              if(!selected.every(field=>values.get(field)===('fixture:'+field))) throw Error('Incorrect fields')
              submitted++
            })
            return
          }
          cursors.add(scope.cursorSession)
          active++; peak=Math.max(active,peak)
          try {
            await wait(35,undefined,{signal:scope.signal})
            scope.commit(fixtureWindow,o,()=>values.set(id,'fixture:'+id),{resource:id})
          } finally {active--}
        },
        report:()=>({fixture:true,peakWorkers:peak,distinctCursors:cursors.size,written:[...values.keys()],submitted,route:currentRoute(exec)}),
      }
    }
  })
}
