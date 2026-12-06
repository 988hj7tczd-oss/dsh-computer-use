import { createRequire } from 'node:module'
import { join } from 'node:path'

export async function openBrowserFixture(root,signal) {
  const require=createRequire(join(root,'package.json'))
  const {default:binary}=await import(require.resolve('@sparticuz/chromium'))
  const {default:{chromium}}=await import(require.resolve('playwright-core'))
  signal.throwIfAborted()
  const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true,timeout:8_000})
  const close=()=>browser.close()
  const onAbort=()=>{void close().catch(()=>{})}
  signal.addEventListener('abort',onAbort,{once:true})
  try{
    signal.throwIfAborted()
    const page=await browser.newPage({offline:true})
    await page.setContent(`
      <form><input id="profile"><input id="address"><input id="order"><button>Submit</button></form>
      <section aria-label="Isolated click target">
        <button type="button">Record one click</button>
        <output aria-label="Verified counter">0</output>
        <button type="button">Unrelated button</button>
      </section>
      <canvas width="240" height="120"></canvas>
      <script>
      globalThis.fixture={submitted:0,active:new Map(),strokes:[],peakPointers:0,clicks:[],unrelated:0};
      const target=document.querySelector('section');
      target.querySelectorAll('button')[0].addEventListener('click',e=>{
        fixture.clicks.push({trusted:e.isTrusted,target:e.currentTarget.textContent});
        target.querySelector('output').textContent=String(fixture.clicks.length);
      });
      target.querySelectorAll('button')[1].addEventListener('click',()=>fixture.unrelated++);
      document.querySelector('form').addEventListener('submit', e=>{e.preventDefault();fixture.submitted++});
      const canvas=document.querySelector('canvas'), ctx=canvas.getContext('2d');
      canvas.addEventListener('pointerdown',e=>{fixture.active.set(e.pointerId,[e.clientX,e.clientY]);fixture.peakPointers=Math.max(fixture.peakPointers,fixture.active.size)});
      canvas.addEventListener('pointerup',e=>{
        const start=fixture.active.get(e.pointerId); if(!start)return;
        fixture.active.delete(e.pointerId);ctx.beginPath();ctx.moveTo(...start);
        ctx.lineTo(e.clientX,e.clientY);ctx.stroke();
        fixture.strokes.push({pointer:e.pointerId,from:start,to:[e.clientX,e.clientY]});
      });
      </script>`)
    return {
      async readCounter(){
        const scope=page.getByRole('region',{name:'Isolated click target',exact:true});
        return Number(await scope.getByRole('status',{name:'Verified counter',exact:true}).textContent());
      },
      async clickCounter(){
        const scope=page.getByRole('region',{name:'Isolated click target',exact:true});
        await scope.getByRole('button',{name:'Record one click',exact:true}).click();
      },
      async write(id){
        await page.locator('#'+id).evaluate(el=>{
          el.value='fixture:'+el.id
          el.dispatchEvent(new Event('input',{bubbles:true}))
        })
      },
      async pointer(id,pointerId,event){
        const x={profile:20,address:85,order:150}[id]
        await page.locator('canvas').dispatchEvent(event,{
          pointerId,pointerType:'mouse',clientX:x+(event==='pointerup'?30:0),
          clientY:event==='pointerup'?45:20,buttons:event==='pointerup'?0:1
        })
      },
      async submit(selected){
        await page.locator('form').evaluate((form,ids)=>{
          if(ids.some(id=>form.elements.namedItem(id)?.value!=='fixture:'+id)) throw Error('Form mismatch')
          form.requestSubmit()
        },selected)
      },
      state:()=>page.evaluate(()=>({
        submitted:fixture.submitted,
        clicks:fixture.clicks,unrelated:fixture.unrelated,
        fields:Object.fromEntries([...document.querySelectorAll('input')].map(el=>[el.id,el.value])),
        strokes:fixture.strokes,peakPointers:fixture.peakPointers,
        hasInk:document.querySelector('canvas').getContext('2d').getImageData(0,0,240,120).data.some((v,i)=>i%4===3&&v>0),
      })),
      async close(){signal.removeEventListener('abort',onAbort);await close()},
    }
  } catch(e){signal.removeEventListener('abort',onAbort);await close();throw e}
}
