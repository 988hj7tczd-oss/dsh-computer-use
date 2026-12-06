import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import assert from 'node:assert/strict'
const require=createRequire(join(resolve(process.argv[2]),'package.json'))
const {default:binary}=await import(require.resolve('@sparticuz/chromium'))
const {default:{chromium}}=await import(require.resolve('playwright-core'))
const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args})
const fixture=await readFile(new URL('./native-acceptance.html',import.meta.url),'utf8')
try {
 for(let run=1;run<=5;run++){
  const page=await browser.newPage({offline:true})
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  try{
   await page.setContent(fixture)
   const counter=page.getByRole('textbox',{name:'Verified counter',exact:true})
   assert.equal(await counter.inputValue(),'0')
   await page.getByRole('button',{name:'Record one click',exact:true}).click()
   assert.equal(await counter.inputValue(),'1')
   const put=async (name,value)=>page.getByRole('textbox',{name,exact:true}).fill(value)
   await put('Profile','ALPHA');await put('Address','BETA');await put('Order','WRONG')
   await page.getByRole('button',{name:'Finalize test form'}).click()
   await put('Order','GAMMA')
   await page.getByRole('button',{name:'Add test field'}).click()
   await put('Extra','DELTA')
   await page.getByRole('button',{name:'Remove test field'}).click()
   assert.equal(await page.getByRole('textbox',{name:'Extra',exact:true}).count(),0)
   await page.getByRole('button',{name:'Add test field'}).click()
   await put('Extra','DELTA')
   await page.getByRole('button',{name:'Finalize test form'}).click()
   await page.getByRole('button',{name:'Finalize test form'}).click()
   assert.equal(await page.getByRole('textbox',{name:'Finalized counter'}).inputValue(),'1')
   const tile=page.getByText('Tile A',{exact:true}), box=await tile.boundingBox()
   await page.mouse.move(box.x+20,box.y+20);await page.mouse.down()
   await page.mouse.move(box.x+65,box.y+90,{steps:6});await page.mouse.up()
   for(const [id,pointerId] of [['tile-b',21],['tile-c',22]])await page.locator('#'+id).dispatchEvent('pointerdown',{pointerId,clientX:130,clientY:30})
   for(const [id,pointerId] of [['tile-b',21],['tile-c',22]]) {
    await page.locator('#'+id).dispatchEvent('pointermove',{pointerId,clientX:160,clientY:60})
    await page.locator('#'+id).dispatchEvent('pointerup',{pointerId})
   }
   await page.getByRole('button',{name:'Cancel test scenario'}).click()
   await put('Address','WRONG')
   await page.getByRole('button',{name:'Record one click',exact:true}).click()
   assert.equal(await page.getByRole('textbox',{name:'Address',exact:true}).inputValue(),'BETA')
   assert.equal(await counter.inputValue(),'1')
   const ev=await page.evaluate(()=>fixtureEvidence())
   assert.equal(ev.clicks,1);assert.equal(ev.unrelated,0);assert.equal(ev.submits,1);assert.equal(ev.peak,2);assert.ok(ev.postCancel>=2)
   assert.ok(ev.completedDrags[0].browserTrusted)
   assert.deepEqual(ev.completedDrags[0].to,[60,88])
   const [a,b]=ev.completedDrags.slice(1)
   assert.ok(a.start<b.end&&b.start<a.end)
   assert.equal(a.browserTrusted,false)
   assert.equal(b.browserTrusted,false)
   assert.equal(ev.log.filter(x=>x.kind==='rejected-submit').length,2)
   assert.deepEqual(errors,[])
   console.log(JSON.stringify({run,oneClick:true,oneSubmit:true,trustedSingleDrag:true,syntheticTwoDragOverlap:true,rejectedWritesAfterCancel:ev.postCancel}))
  } finally {await page.close()}
 }
}finally {await browser.close()}
