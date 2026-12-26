// Optional browser QA. The Playwright install and Edge/Chromium stay outside
// the game and MCP. Use a disposable, offline browser context on the local file.
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import {readFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {dir,work,sha} from '../mcp.mjs'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core')
const target=pathToFileURL(join(dir,'dist','Asterfall.html')).href
const save=join(work,'qa')
mkdirSync(save,{recursive:true})
const report=[]
async function test(webgl){
  const browser=await chromium.launch({
    channel:process.env.ASTERFALL_BROWSER||'msedge',headless:true,chromiumSandbox:true,
    args:webgl?['--enable-unsafe-swiftshader']:['--disable-webgl']
  })
  try{
    const context=await browser.newContext({offline:true,viewport:{width:1440,height:940},reducedMotion:'reduce'})
    const page=await context.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.stack?.slice(0,600)||e.message))
    page.on('console',msg=>{if(['error','warning'].includes(msg.type()))console.log('browser',msg.text().slice(0,320))})
    page.on('request',req=>{if(!req.url().startsWith('data:')&&req.url()!==target)errors.push('Unexpected request')})
    page.setDefaultTimeout(11000)
    await page.goto(target)
    const $=q=>page.locator(q)
    const tick=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))))
    const snap=async(name,q)=>{
      await tick()
      const options={path:join(save,name+'.jpg'),type:'jpeg',quality:90}
      if(q)await $(q).screenshot(options)
      else await page.screenshot(options)
    }
    await snap('start'+(+webgl))
    console.log('mode',await $('#field').getAttribute('data-ready'),errors)
    assert.equal(await $('#field').getAttribute('data-ready'),webgl?'3d':'2d')
    await snap(webgl?'map':'flat','.atlas')
    if(webgl){
      for(const seat of ['court','forge','stairs','sun','koi','docks','root']){
        await $('#seat').selectOption(seat)
        await tick()
        await $('#mesh').press('Enter')
        const text=await $('#block').textContent()
        const pos=await $('#where').textContent()
        report.push({seat,text,pos,visible:await $('#sample').isVisible()})
        await snap(seat,'#field')
        if(seat==='court')assert.equal(text,'waxed_copper_grate')
        await $('#mesh').press('f')
        await $('#mesh').press('Home')
      }
      await $('#style').selectOption('1')
      await snap('delta','#field')
      await $('#style').selectOption('3')
      await $('#seat').selectOption('lamp')
      await snap('lamp','#field')
      await $('#mesh').press('Enter')
      assert.equal(await $('#block').textContent(),'ochre_froglight')
      assert.match(await $('#prior').textContent(),/lantern/)
      await $('#reset').click()
      await $('#flight').click()
      await $('#mesh').press('w')
      await $('#mesh').press('q')
      await tick()
      assert.equal(await $('#movement').isVisible(),true)
      await $('#flight').click()
    }else{
      assert(await $('#fallback').isVisible())
      assert(await $('#three').isDisabled())
      await $('#style').selectOption('3')
      assert.match(await $('#modeNote').textContent(),/Y 99/)
      await $('#slice').press('Home')
      for(let i=67;i<99;i++)await $('#slice').press('ArrowRight')
      assert.equal(await $('#slice').inputValue(),'99')
      await tick()
      const box=await $('#plan').boundingBox()
      const step=Math.min(box.width,box.height)*.965/181
      await $('#plan').click({position:{x:box.width/2+9*step,y:box.height/2+12*step}})
      assert.equal(await $('#block').textContent(),'ochre_froglight')
      assert.match(await $('#prior').textContent(),/lantern/)
      await $('#reset').click()
    }
    await $('#routes').click()
    await tick()
    assert(await $('#plan').isVisible())
    assert.equal(await $('#slice').inputValue(),'96')
    assert.equal(await $('#style').inputValue(),'2')
    const n=()=>$('#quantity').textContent().then(s=>Number(s.replace(/\D/g,'')))
    const withWool=await n()
    await snap('routes','.atlas')
    await $('#plan').press('Enter')
    assert(await $('#sample').isVisible())
    await $('#focus').click()
    await $('#style').selectOption('0')
    assert.equal(withWool-await n(),200)
    await $('[data-layer="145"]').click()
    assert.equal(await n(),82088)
    await $('#reset').click()
    if(webgl)await $('#three').click()
    await snap('build','#baukunst')
    for(let i=0;i<6;i++) {
      await $('#next').click()
      await $('#photo').evaluate(e=>e.decode())
      assert(await $('#photo').evaluate(e=>e.naturalWidth>0))
    }
    await $('#expand').click()
    assert(await $('#large').isVisible())
    await page.keyboard.press('Escape')
    await $('[data-percent="0"]').click()
    assert.equal(await $('#split').inputValue(),'0')
    await $('[data-percent="48"]').click()
    for(const k of ['elapsed','tokens','media','calls']){
      await $('#metric').selectOption(k)
      const metrics=await $('#bars b').allTextContents()
      assert.equal(metrics.length,2)
      assert(metrics.every(v=>/^[\d,.]+( ms| KB)?$/.test(v)))
      if(k==='calls')assert.deepEqual(metrics,['74','1'])
      if(k==='media')assert(metrics.every(v=>v.endsWith(' KB')))
      if(k==='elapsed')assert(metrics.every(v=>v.endsWith(' ms')))
    }
    await $('#supply').selectOption('1')
    assert.deepEqual(await $('#bars b').allTextContents(),['14','1'])
    await $('#metric').selectOption('elapsed')
    assert((await $('#measureNote').textContent()).includes('95. Perzentil'))
    await $('#metric').selectOption('tokens')
    assert.deepEqual(await $('#bars b').allTextContents(),['2.733','170'])
    await $('#supply').selectOption('0')
    await $('#metric').selectOption('calls')
    await snap('critique','.compare')
    const gem=$('#variants figure').last()
    assert.match(await gem.locator('p').textContent(),/1\.008 px/)
    await $('[data-pose="1"]').click()
    assert.match(await gem.locator('p').textContent(),/9\.077 px .* 144 px/)
    for(const img of await $('#variants img').all()){
      await img.evaluate(e=>e.decode())
      assert.equal(await img.evaluate(e=>e.naturalWidth),512)
    }
    await snap('koi-compare','.pendants')
    await gem.locator('img').click()
    assert.match(await $('#largeText').textContent(),/aus der Nähe/)
    await $('#close').click()
    await $('[data-pose="0"]').click()
    assert.equal(await $('[data-pose="0"]').getAttribute('aria-pressed'),'true')
    assert.match(await gem.locator('p').textContent(),/1\.008 px/)
    const saveFile=page.waitForEvent('download')
    await $('[download]').click()
    const doc=await saveFile
    assert.equal(doc.suggestedFilename(),'Asterfall-26.3.schem')
    const digest=sha(readFileSync(await doc.path()))
    assert.equal(digest,'210d3a693bd163ad24563d334053e528f8471e08c7c844fa7bbe913579e87dba')
    for(const width of [1440,1120,960,760,560,390,320]){
      await page.setViewportSize({width,height:844})
      await page.evaluate(()=>window.scrollTo(0,0))
      await tick()
      if(width===390||width===320){
        await snap('portrait'+width+'-'+Number(webgl))
        await snap('view'+width+'-'+Number(webgl),'.atlas')
      }
      const overflow=await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(e=>{
        const r=e.getBoundingClientRect()
        return r.left<-.51||r.right>innerWidth+.51
      }).map(e=>e.tagName+'.'+e.className+'#'+e.id).slice(0,8))
      if(overflow.length)console.log(width,overflow)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    }
    assert.deepEqual(errors,[])
    console.log('verified',webgl?'3D':'2D',report)
    await context.close()
  } finally {await browser.close()}
}
await test(true)
await test(false)
