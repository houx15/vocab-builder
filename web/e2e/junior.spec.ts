import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { ROOT, teacherApi, studentLogin, unlock } from './helpers'

const book = process.env.JUNIOR_BOOK ?? ''
const bookId = 'pep-test-' + book
const root = process.env.E2E_CONTENT || ROOT + '/data/junior-live/production/content'
test.skip(!/^g[7-9][ab]$/.test(book), 'opt-in accelerated junior walkthrough')
test.use({reducedMotion:'reduce',serviceWorkers:'block', permissions:[], launchOptions:{args:['--autoplay-policy=no-user-gesture-required']}})
test('all words and core texts, with server-confirmed completions', async ({page,request})=>{
  test.setTimeout(60*60*1000)
  const catalog = JSON.parse(readFileSync(root + '/pep-test/index.json','utf8'))
  const units = catalog.units.filter((x: any)=>x.book.id===bookId && (!process.env.ONLY || process.env.ONLY.split(',').includes(x.unit.id.split('-').pop())))
  expect(units.length).toBeGreaterThan(0)
  const teacher = await teacherApi(request)
  const password = randomBytes(8).toString('hex')
  const studentNumber = 'e2ejr-' + book + '-' + Date.now().toString(36)
  const group = await teacher.post('/groups',{name: studentNumber})
  const { student } = await teacher.post('/students',{studentNumber,displayName:'验收'+book,password,bookIds:[bookId],groupIds:[group.id]})
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.text().startsWith('walk:')) console.log(m.text())})
  page.on('response',async r=>{
    if(r.status()>=400 && !r.url().includes('/auth/me')) errors.push(r.status()+' '+new URL(r.url()).pathname)
    if(r.url().includes('attempts:batch') && r.ok()) {
      const bad=(await r.json().catch(()=>({}))).rejected
      if(bad?.length)errors.push('rejected '+JSON.stringify(bad.slice(0,2)))
    }
  })
  await studentLogin(page,studentNumber,password)
  // Keep the normal page, learner plan, API and completion checks. Shorten playback and transitions.
  await page.addInitScript(()=>{
    const timer=window.setTimeout.bind(window)
    ;(window as any).delayReal=(ms:number)=>new Promise(r=>timer(r,ms))
    window.setTimeout=((fn:TimerHandler,ms=0,...args:any[])=>timer(fn,ms>=20000 && ms%1000===0 ? ms : ms/130,...args)) as typeof setTimeout
    const animate=Element.prototype.animate
    Element.prototype.animate=function(...args){
      const a=animate.apply(this,args)
      a.updatePlaybackRate(80)
      return a
    }
    // Use the app's no-microphone fallback. Never record from a real mic in the test.
    Object.defineProperty(navigator,'mediaDevices',{value:undefined})
  })
  // Full media hashes are independently checked against the published objects. A local
  // cache avoids hammering the public CDN during the fast walkthrough.
  if(process.env.JUNIOR_CACHE==='1') await page.route(/\/content\/.*\.(mp3|webp|svg)(\?.*)?$/,r=>{
    const key=decodeURIComponent(new URL(r.request().url()).pathname).replace(/^\/content\//,'')
    if(key.includes('..') || !/^(pep-test\/pep-test-g[789][ab]-|shared\/)/.test(key))return r.continue()
    if (!existsSync(root+'/'+key)) return r.continue()
    return r.fulfill({path:root+'/'+key})
  })
  for(const {unit,wordCount,pack} of units) {
    const id=unit.id, t0=Date.now()
    console.log('start', id, wordCount)
    await teacher.post('/assignments',{unitId:id,studentIds:[student.id]})
    const expected=JSON.parse(readFileSync(root+'/'+pack,'utf8'))
    const remotePack=await page.request.get('/content/'+pack,{timeout:60000})
    await page.goto('/unit/'+id)
    await unlock(page)
    expect(await remotePack.json()).toEqual(expected)
    await page.waitForSelector('[data-stage]',{timeout:90000})
    const result=await page.evaluate(async()=>{
      const delay=(window as any).delayReal
      let last:any, changed=Date.now(), total=0, prev=''
      const stages:Record<string,Set<string>>={}
      const evt=(key:string)=>window.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
      let bucket=-1
      while(!location.pathname.endsWith('/complete')){
        const el=document.querySelector<HTMLElement>('[data-qa-type]') ?? document.querySelector<HTMLElement>('[data-qa-next]')
        const stage=document.querySelector<HTMLElement>('[data-stage]')
        const key=stage?.dataset.stage ?? ''
        const ident=stage?.dataset.wordId||stage?.dataset.textId||''
        if(stage) (stages[key]??=new Set()).add(ident)
        const status=key+' '+ident
        if(status!==prev){changed=Date.now();prev=status}
        // A complete T3 paragraph can take over 30 seconds. Wait for the real
        // playback to end before looking for the shadow-reading action.
        const waitForAudio = key === 'T3' || document.querySelector('[data-qa-busy]')
        if(Date.now()-changed>(waitForAudio?180000:30000))throw new Error('stuck '+status+' '+document.body.innerText.slice(-480)+' target='+el?.outerHTML.slice(0,200))
        if(!el || (last===el && Date.now()-changed<700)){await delay(5);continue}
        if(last!==el){changed=Date.now();last=el} else {await delay(200);if (!el.isConnected)continue}
        total++
        if(bucket!==Math.floor(total/250)){bucket=Math.floor(total/250);console.log('walk:',total,status)}
        if(el.dataset.qaType) {
          for(const c of el.dataset.qaType)evt(c)
          await delay(10)
          evt('Enter')
        } else {
          if(el.classList.contains('cursor-grab')){
            const point={bubbles:true,cancelable:true,pointerId:1,isPrimary:true,pointerType:'mouse',button:0}
            el.dispatchEvent(new PointerEvent('pointerdown',{...point,buttons:1}))
            el.dispatchEvent(new PointerEvent('pointerup',{...point,buttons:0}))
          } else el.click()
        }
        await delay(5)
      }
      return {total, stages:Object.fromEntries(Object.entries(stages).map(([k,v])=>[k,v.size]))}
    })
    await expect(page.getByText('单元完成！')).toBeVisible({timeout:20000})
    console.log('completed', id, Date.now()-t0, JSON.stringify(result))
    for(const stage of ['S1','S5']) expect(result.stages[stage]).toBe(wordCount)
    for(const stage of ['T1','T3','T4']) expect(result.stages[stage]).toBe(expected.texts.length)
    const dash=await teacher.get('/units/'+id+'/dashboard?groupId='+group.id)
    expect(dash.students[0].status).toBe('completed')
    expect(errors.slice(0,5)).toEqual([])
  }
})
