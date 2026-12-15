import test from 'node:test'
import assert from 'node:assert/strict'
import { launchBrowser } from './browser.mjs'
import { repairElementorMotion } from './elementor-motion.mjs'

const cdn = 'https://scripts.invalid/assets/elementor-pro/assets/js/elements-handlers.min.js?v=1'
const runtime = (src) => '<script src="' + src + '" defer></script>'
const widget = (id, reverse = false) =>
  '<div id="' +
  id +
  '" class="elementor-element elementor-invisible keep" data-settings=\'' +
  JSON.stringify({
    motion_fx_motion_fx_scrolling: 'yes',
    motion_fx_translateY_effect: 'yes',
    motion_fx_translateY_speed: { size: 7.7 },
    motion_fx_translateY_direction: reverse ? 'negative' : 'positive',
    motion_fx_translateY_affectedRange: { sizes: { start: 0, end: 100 } },
    motion_fx_devices: ['desktop'],
  }) +
  "'></div>"

test('only repairs active Elementor motion with an external bootstrap and no local replacement', () => {
  const local = runtime('/__cdn/local/wp-content/plugins/elementor-pro/assets/js/elements-handlers.min.js')
  const box = widget('balloon')
  for (const html of [
    box,
    runtime(cdn),
    local + box,
    local + runtime(cdn) + box,
    '<!--' + runtime(cdn) + '-->' + box,
    runtime(cdn) + box.replace('translateY_effect":"yes', 'translateY_effect":"no'),
    runtime(cdn) + box.replace('motion_fx_scrolling":"yes', 'motion_fx_scrolling":"no'),
    runtime(cdn) + '<div data-settings="motion_fx_translateY_effect"></div>',
    runtime('/widget.js?external=' + cdn) + box,
  ]) {
    assert.deepEqual(repairElementorMotion(html), { html, repaired: false })
  }
  const repaired = repairElementorMotion(runtime('//cdn.invalid/elementor/assets/js/frontend.js') + box)
  assert.ok(repaired.repaired)
  assert.deepEqual(repairElementorMotion(repaired.html), { html: repaired.html, repaired: false })
})

test('offline replay restores opposing layers, local lazy images and known WP hooks without external fetches', async (t) => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = [],
    requests = []
  page.on('pageerror', (err) => errors.push(err.message))
  const { html } = repairElementorMotion(
    '<!doctype html><html><head>' +
      runtime(cdn) +
      '<script id="wp-i18n-js-after">wp.i18n.setLocaleData({})</script>' +
      '<script id="jquery-ui-core-js-before">window.addEventListener("DOMContentLoaded", function(){jQuery.uiBackCompat = true})</script>' +
      '<style>body{margin:0;height:3000px}section{position:absolute;top:865px;height:600px}</style></head>' +
      '<body><img data-lazy-src="/__cdn/local/art.svg"><img data-lazy-src="//external.invalid/o.svg">' +
      '<section>' +
      widget('up') +
      widget('down', true) +
      '</section></body></html>',
  )
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    requests.push(url.href)
    if (url.hostname !== 'archive.invalid') return route.abort()
    if (url.pathname === '/__cdn/local/art.svg')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>',
      })
    return route.fulfill({
      contentType: 'text/html',
      headers: { 'Content-Security-Policy': "default-src 'self' 'unsafe-inline'" },
      body: html,
    })
  })
  await page.goto('http://archive.invalid/')
  await page.waitForFunction(() => document.images[0].naturalWidth === 40)
  const sample = (y) =>
    page.evaluate(async (y) => {
      scrollTo(0, y)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return [...document.querySelectorAll('section div')].map(
        (el) => new DOMMatrix(getComputedStyle(el).transform).m42,
      )
    }, y)
  const [a, b] = await sample(800)
  const [c, d] = await sample(1050)
  assert.ok(Math.abs(a + 43.66) < 1 && Math.abs(c + 171.94) < 1)
  assert.ok(a - c > 100 && d - b > 100 && Math.abs(a + b) < 1 && Math.abs(c + d) < 1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.deepEqual(await sample(2000), [0, 0])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  assert.deepEqual(await sample(2100), [-385, 385])
  await page.setViewportSize({ width: 390, height: 844 })
  assert.deepEqual(await sample(800), [0, 0])
  assert.equal(await page.locator('.keep:not(.elementor-invisible)').count(), 2)
  assert.deepEqual(requests, ['http://archive.invalid/', 'http://archive.invalid/__cdn/local/art.svg'])
  assert.deepEqual(errors, [])
  // With the libraries present, both hooks must still run normally.
  await page.addInitScript(() => {
    window.wp = {
      i18n: {
        setLocaleData() {
          window.loadedLocale = true
        },
      },
    }
    window.jQuery = {}
  })
  await page.reload()
  assert.ok(await page.evaluate(() => window.loadedLocale && window.jQuery.uiBackCompat))
  assert.deepEqual(errors, [])
})
