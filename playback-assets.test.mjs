import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { archive } from './archive.mjs'
import { linkPage } from './playback-assets.mjs'
import { emit } from './emit.mjs'
import { settle } from './ready.mjs'

const origin = 'https://portfolio.example'
const response = (path, type, content) => ({
  url: () => origin + path,
  status: () => 200,
  headers: () => ({ 'content-type': type }),
  body: async () => Buffer.from(content),
  request: () => ({ resourceType: () => 'fetch', method: () => 'GET' }),
})
const sri = (code) => 'sha384-' + createHash('sha384').update(code).digest('base64')

test('a JS-only shell boots from its saved module, styles, fonts and lazy dependencies', async () => {
  const bundle = archive(),
    files = new Map()
  const app = [
    'const css = "@font-face{src:url(' + origin + '/face.woff2)}"',
    'const route = "' + origin + '/"',
    'fetch("' + origin + '/api/stats")',
    'import("' + origin + '/scene.js")',
  ].join('\n')
  const html =
    '<head><link rel="modulepreload" href="//portfolio.example/scene.js">' +
    '<link rel="stylesheet" href="' +
    origin +
    '/app.css">' +
    '<script type="module" crossorigin integrity="' +
    sri(app) +
    '" src="' +
    origin +
    '/app.js?x=1&amp;y=2#init"></script></head><body></body>'
  await bundle.record(response('/', 'text/html', html), 0)
  await bundle.observe(response('/app.js?x=1&y=2', 'text/javascript', app), origin)
  await bundle.observe(
    response('/app.css', 'text/css', 'a{background:url(' + origin + '/space%20here.png)}'),
    origin,
  )
  const requested = []
  await bundle.supplement({
    url: () => origin + '/',
    evaluate: async (fn, urls) => {
      if (urls) requested.push(...urls)
      return []
    },
  })
  assert.deepEqual(
    new Set(requested),
    new Set(['/face.woff2', '/scene.js', '/space%20here.png'].map((s) => origin + s)),
  )
  await bundle.observe(response('/scene.js', 'text/javascript', 'export default 1'), origin)
  await bundle.observe(response('/face.woff2', 'font/woff2', 'Font'), origin)
  await bundle.observe(response('/space%20here.png', 'image/png', 'Picture'), origin)
  const report = bundle.write(new Map(), (path, value) => files.set(path, value.toString()))
  const page = files.get('public/__capture/page-1.html')
  const code = files.get('public/app.js')
  assert.ok(page.includes('src="/app.js?x=1&amp;y=2#init"'))
  assert.ok(page.includes('href="/scene.js"'))
  assert.ok(page.includes('href="/app.css"'))
  assert.ok(page.includes('integrity="' + sri(code) + '"'))
  assert.ok(code.includes('url(/face.woff2)'))
  assert.ok(code.includes('import("/scene.js")'))
  assert.ok(code.includes('fetch("' + origin + '/api/stats")'))
  assert.ok(code.includes('const route = "' + origin + '/"'))
  assert.equal(files.get('public/app.css'), 'a{background:url(/space%20here.png)}')
  assert.equal(
    report.files.find((r) => r.file === '/app.js').sha256,
    createHash('sha256').update(code).digest('hex'),
  )
  assert.equal(linkPage(page, origin, (p) => files.has('public' + p)).repaired, false)
})

test('asset links resolve relative to the document base and keep existing Next rewrites', () => {
  const known = new Set(['/dist/start.js', '/dist/main.css', '/_next/static/main.js'])
  const raw =
    '<base href="../dist/"><script src=start.js></script>' +
    '<link rel="stylesheet" href="main.css"><script type="module">import "' +
    origin +
    '/_next/static/main.js"</script>'
  const result = linkPage(raw, origin + '/portfolio/home', (path) => known.has(path))
  assert.ok(result.repaired)
  assert.ok(result.html.includes('src="/dist/start.js"'))
  assert.ok(result.html.includes('href="/dist/main.css"'))
  assert.ok(result.html.includes('import "/_next/static/main.js"'))
})

test('uncaptured, cross-origin and invalid script URLs never map to a saved file by accident', () => {
  const href = origin + '/a.js'
  const other = [
    'https://foreign.example/a.js',
    origin + '.example/a.js',
    'https://user@portfolio.example/a.js',
    origin + '/nope.js',
    origin + '/picture.png',
    origin + '/__capture/worker-init.js',
    origin + '/%2fa.js',
  ]
  const html =
    other.map((url) => '<script src="' + url + '"></script>').join('') +
    '<script>const text = `<script src="' +
    href +
    '">`</script>' +
    '<!-- <script src="' +
    href +
    '"></script> -->' +
    '<a href="' +
    href +
    '">Download</a><link rel="canonical" href="' +
    href +
    '">'
  const result = linkPage(html, origin, (path) => path !== '/nope.js')
  assert.deepEqual(result, { html, repaired: false })
})

test('scene fetches, workers and responsive images use stored files without breaking absolute URL constructors', () => {
  const raw =
    '<script type="module">' +
    'const url = new URL("' +
    origin +
    '/face.woff2");' +
    'new Worker("' +
    origin +
    '/worker.js");' +
    'fetch("' +
    origin +
    '/model.glb");' +
    'fetch("' +
    origin +
    '/user.json")</script>' +
    '<img srcset="' +
    origin +
    '/photo.webp 1x, //portfolio.example/big.webp 2x">'
  const { html } = linkPage(raw, origin, () => true)
  assert.ok(html.includes('new URL("' + origin + '/face.woff2")'))
  assert.ok(html.includes('new Worker("/worker.js")'))
  assert.ok(html.includes('fetch("/model.glb")'))
  assert.ok(html.includes('fetch("' + origin + '/user.json")'))
  assert.ok(html.includes('srcset="/photo.webp 1x, /big.webp 2x"'))
})

test('React fallback for a scene-only web component is a responsive still image', async () => {
  const files = new Map()
  const page = {
    url: origin,
    title: 'Test scene',
    sceneOnly: true,
    styles: [],
    body: { attrs: {}, children: [] },
  }
  await emit(page, 0, [page], (name, value) => files.set(name, value))
  const poster = [...files.values()].find((code) => code.includes('<picture'))
  assert.match(poster, /Still image of Test scene/)
  for (const width of [390, 1024, 1440]) assert.ok(poster.includes('/__capture/scene-1-' + width + '.png'))
})

test('scene readiness uses the last texture time and stays bounded on streaming pages', async () => {
  const { runInNewContext } = await import('node:vm')
  async function simulate(resource, limit) {
    let ms = 10000
    const root = { matches: () => false }
    return settle(
      {
        waitForTimeout() {},
        evaluate: (fn, arg) =>
          runInNewContext('(' + fn.toString() + ')(arg)', {
            arg,
            document: {
              documentElement: root,
              body: root,
              elementFromPoint: () => null,
              querySelectorAll: () => [],
              querySelector: () => null,
              fonts: { ready: Promise.resolve() },
            },
            performance: { now: () => ms, getEntriesByType: () => [resource(ms)] },
            innerWidth: 1000,
            innerHeight: 900,
            setTimeout: (callback, delay) => {
              if (delay !== 3200) {
                ms += delay
                callback()
              }
            },
          }),
      },
      0,
      limit,
    )
  }
  assert.equal((await simulate((ms) => ({ name: '/site.js', responseEnd: ms }))).waited, 0)
  const ready = await simulate(() => ({ name: '/model.glb?v=2', responseEnd: 5000 }))
  assert.ok(ready.waited >= 1500 && ready.waited < 1800)
  const streaming = await simulate((ms) => ({ name: '/texture.ktx2', responseEnd: ms }))
  assert.ok(streaming.waited >= 10500 && streaming.waited < 11000)
  const bounded = await simulate((ms) => ({ name: '/texture.ktx2', responseEnd: ms }), 800)
  assert.ok(bounded.waited >= 800 && bounded.waited < 1080)
})
