import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { PNG } from 'pngjs'
import { launchBrowser } from './browser.mjs'
import { measure } from './quality-measure.mjs'

test('playback diagnostics distinguish blocked entry scripts from incidental restrictions', async (t) => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const script = '<script type="module" src="https://assets.example/entry.js?key=private-data"></script>'
  const shadowCanvas = `<div></div><script>
    const surface = document.createElement('canvas')
    surface.getContext('2d')
    document.querySelector('div').attachShadow({ mode: 'closed' }).append(surface)
  </script>`
  const fixtures = new Map([
    ['/', script],
    ['/page-2', shadowCanvas + script],
    ['/page-3', '<script type="module" src="/wrong-type.js"></script>'],
    ['/page-4', '<script>throw new TypeError("private-data")</script>'],
    [
      '/page-5',
      '<canvas></canvas><script>console.error("THREE.WebGLRenderer: Error creating WebGL context. private-data")</script>',
    ],
  ])
  const server = createServer((req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'")
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html>' + (fixtures.get(req.url) || ''))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())

  // These static fixtures have no entrance delay. Keep the actual browser and CSP enforcement.
  const fixtureBrowser = {
    async newContext(options) {
      const context = await browser.newContext(options)
      const newPage = context.newPage.bind(context)
      context.newPage = async () => {
        const page = await newPage()
        const wait = page.waitForTimeout.bind(page)
        page.waitForTimeout = (ms) => wait(Math.min(25, ms))
        return page
      }
      return context
    },
  }
  const files = {
    'reference/state-5-1440.json': Buffer.from(JSON.stringify({ canvases: [{ kind: 'webgl2' }] })),
  }
  const reference = PNG.sync.write(new PNG({ width: 1, height: 1 }))
  const pages = Array.from(fixtures.keys(), (_, index) => {
    for (const width of [390, 1024, 1440])
      files['reference/page-' + (index + 1) + '-' + width + '.png'] = reference
    return {}
  })
  const report = await measure(
    { j: {}, files, browser: fixtureBrowser, pages, records: [], put() {}, interactive: true },
    'http://127.0.0.1:' + server.address().port,
  )
  const { errors, external, warnings, frames } = report
  assert.equal(frames.length, 15)
  assert.deepEqual(external, ['assets.example'])
  assert.equal(errors.filter((message) => /^Page 1\..*blocked a script/.test(message)).length, 1)
  assert.ok(errors.includes('Page 1 playback appeared blank in every sampled view.'))
  assert.ok(warnings.includes('No visible content detected at page-1-390'))
  assert.ok(!errors.some((message) => message.startsWith('Page 2')))
  assert.ok(frames.filter((frame) => frame.group === 2).every((frame) => frame.canvas === 1))
  assert.ok(errors.includes('Page 3. A JavaScript module failed to load.'))
  assert.ok(errors.includes('Page 4. Uncaught TypeError.'))
  assert.ok(errors.some((message) => message.startsWith('Page 5. WebGL')))
  assert.ok(warnings.includes('WebGL context absent at page-5-1440'))
  assert.doesNotMatch(JSON.stringify(report), /private-data|entry\.js/)
})
