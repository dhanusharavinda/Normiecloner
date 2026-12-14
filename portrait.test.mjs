import test from 'node:test'
import assert from 'node:assert/strict'
import { launchBrowser } from './browser.mjs'
import { animatePortrait } from './portfolio/portrait.mjs'

test('standalone portrait animates, honors reduced motion, loads a JPEG and releases its listeners', async t => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 900, height: 640 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.setContent(
    '<style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style>' +
    '<canvas data-portrait data-name="Lena Wilson" data-color="#7bd3ff" data-ink="#ffffff"></canvas>',
  )
  // Published pages invoke the function without a module or any other code.
  await page.addScriptTag({ content: 'window.startScene = ' + animatePortrait.toString() })
  await page.evaluate(() => {
    window.stopScene = window.startScene(document)
    const scene = document.querySelector('canvas')
    window.signature = () => {
      const { width, height } = scene
      const pixels = scene.getContext('2d').getImageData(width * .32, height * .16, width * .36, height * .36)
      let total = 0
      for (let i = 3; i < pixels.data.length; i += 4) total += pixels.data[i] * i
      return total
    }
    window.initial = window.signature()
  })
  assert.ok(await page.evaluate(() => window.initial > 0))
  await page.mouse.move(840, 44)
  await page.waitForTimeout(100)
  assert.ok(await page.evaluate(() => window.initial === window.signature()))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForFunction(() => window.initial !== window.signature())
  await page.evaluate(() => {
    window.stopScene()
    window.paused = window.signature()
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForTimeout(100)
  assert.ok(await page.evaluate(() => window.paused === window.signature()))
  await page.evaluate(() => {
    const source = document.createElement('canvas')
    source.width = source.height = 96
    const paint = source.getContext('2d')
    paint.fillStyle = '#fff'
    paint.fillRect(0, 0, 96, 96)
    paint.fillStyle = '#888'
    paint.fillRect(30, 30, 36, 36)
    document.querySelector('canvas').dataset.photo = source.toDataURL('image/jpeg')
    window.stopScene = window.startScene(document)
  })
  await page.waitForFunction(() => window.initial !== window.signature() && window.signature() > 0)
  await page.setViewportSize({ width: 350, height: 330 })
  await page.waitForFunction(() => document.querySelector('canvas').width <= 700)
  assert.ok(await page.evaluate(() => window.signature() > 0))
  await page.evaluate(() => window.stopScene())
  assert.deepEqual(errors, [])
})
