import test from 'node:test'
import assert from 'node:assert/strict'
import { launchBrowser } from './browser.mjs'
import { archive } from './archive.mjs'
import { repairStiffScroll } from './scroll-compat.mjs'

// A synthetic pair of scripts with the same conflicting breakpoint checks.
const origin = 'https://stiff.madebybuzzworthy.com'
const vars = `
let smoother
function isMobile() { return /TestPhone/i.test(navigator.userAgent); }
function smoothScroll() {
  if(!isMobile() && window.innerWidth > 768 ) {
    smoother = ScrollSmoother.create({})
  }
}`
const entry = `
if(!isMobile() && document.querySelector(".home")) {
  smoothScroll()
  smoother.paused(true)
  smoother.paused(false)
}
if(isMobile() && document.querySelector(".home")) events.push('mobile')`

test('repair matches only the affected home page and conflicting script pair', () => {
  const bytes = Buffer.from(vars)
  const patched = repairStiffScroll(origin, bytes, Buffer.from(entry))
  assert.ok(Buffer.isBuffer(patched))
  assert.equal(bytes.toString(), vars)
  assert.equal(patched.toString(), vars.replace('return /', 'return window.innerWidth <= 768 || /'))
  assert.equal(repairStiffScroll(origin, patched, entry), null)
  for (const url of [undefined, 'not a URL', origin + '.example', origin + '/work', 'https://example.org'])
    assert.equal(repairStiffScroll(url, vars, entry), null)
  for (const code of [
    null,
    vars.repeat(2),
    vars.replace('768', '1024'),
    vars.replace('navigator.userAgent', 'navigator.platform'),
    vars + '\uFFFD',
    vars.padEnd(16_385),
  ])
    assert.equal(repairStiffScroll(origin, code, entry), null)
  for (const main of [null, entry.replace('paused(true)', 'resume()'), entry.replace('.home', '.work')])
    assert.equal(repairStiffScroll(origin, vars, main), null)
})

test('narrow desktop frames use the mobile intro and wide desktops still pause and resume', async (t) => {
  const browser = await launchBrowser({ chromiumSandbox: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', (route) => route.abort())
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const bundle = archive()
  await bundle.record(
    {
      url: () => origin + '/',
      body: async () =>
        Buffer.from('<script src="/js/vars.js"></script><script src="/js/main-stiff.js"></script>'),
    },
    0,
  )
  const sources = new Map([
    [origin + '/js/vars.js', { type: 'script', data: Buffer.from(vars) }],
    [origin + '/js/main-stiff.js', { type: 'script', data: Buffer.from(entry) }],
  ])
  const exported = new Map()
  bundle.write(sources, (key, bytes) => exported.set(key, bytes.toString()))
  const patched = exported.get('public/js/vars.js')
  assert.equal(patched, repairStiffScroll(origin + '/', vars, entry).toString())
  for (const width of [390, 768, 769, 1440]) {
    await page.setContent('<iframe style="border:0" width="' + width + '"></iframe>')
    const frame = page.frames()[1]
    await frame.setContent(
      '<body class="home"><script>const events = []; const ScrollSmoother = {' +
        'create: () => ({paused: value => events.push(value)})};' +
        patched +
        exported.get('public/js/main-stiff.js') +
        '</script>',
    )
    assert.deepEqual(await frame.evaluate(() => events), width <= 768 ? ['mobile'] : [true, false])
    assert.equal(
      await frame.evaluate(() => navigator.userAgent),
      await page.evaluate(() => navigator.userAgent),
    )
  }
  assert.deepEqual(errors, [])
})
