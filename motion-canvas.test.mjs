import test from 'node:test'
import assert from 'node:assert/strict'
import { launchBrowser } from './browser.mjs'
import { state, tagCanvas } from './motion.mjs'

test('motion checks see connected WebGL canvases while preserving closed shadow roots', async (t) => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.addInitScript(tagCanvas)
  await page.goto('data:text/html,<body style="margin:0"><div></div></body>')
  await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.id = 'internal-canvas'
    canvas.width = 120
    canvas.height = 80
    const gl = canvas.getContext('webgl')
    gl.clearColor(1, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    canvas.getContext('webgl')
    document.querySelector('div').attachShadow({ mode: 'closed' }).append(canvas)
  })

  const report = await state(page)
  assert.equal(report.blank, false)
  assert.deepEqual(report.canvases, [
    { id: 'canvas', x: 0, y: 0, w: 120, h: 80, kind: 'webgl', buffer: [120, 80] },
  ])
  assert.equal(await page.evaluate(() => document.querySelector('div').shadowRoot), null)
  assert.equal(await page.locator('canvas').count(), 0)
  assert.ok(!JSON.stringify(report).includes('internal-canvas'))

  for (const style of ['opacity:0', 'visibility:hidden', 'display:none', 'transform:translateX(-200vw)']) {
    await page.evaluate((css) => {
      document.querySelector('div').style.cssText = css
    }, style)
    const hidden = await state(page)
    assert.deepEqual(hidden.canvases, [])
    assert.equal(hidden.blank, true)
  }
  await page.evaluate(() => document.querySelector('div').remove())
  assert.deepEqual((await state(page)).canvases, [])
})

test('motion tracking bounds shadow measurements and avoids duplicate light DOM canvases', async (t) => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.addInitScript(tagCanvas)
  await page.goto('data:text/html,<body><canvas id="main"></canvas><div></div></body>')
  await page.evaluate(() => {
    const shadow = document.querySelector('div').attachShadow({ mode: 'open' })
    for (let i = 0; i < 140; i++) {
      const canvas = document.createElement('canvas')
      canvas.style.position = 'absolute'
      canvas.getContext('2d')
      shadow.append(canvas)
    }
    document.querySelector('canvas').getContext('2d')
  })

  const report = await state(page)
  assert.equal(report.canvases.filter((item) => item.id === 'canvas').length, 128)
  assert.equal(report.canvases.filter((item) => item.id === 'canvas#main').length, 1)
  assert.ok(report.canvases.every((item) => item.kind === '2d'))
  await page.evaluate(() => {
    const shadow = document.querySelector('div').shadowRoot
    const canvas = document.createElement('canvas')
    shadow.replaceChildren(canvas)
    canvas.transferControlToOffscreen()
  })
  assert.deepEqual(
    (await state(page)).canvases.map((item) => item.kind),
    ['2d', 'offscreen'],
  )
})
