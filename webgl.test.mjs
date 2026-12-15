import test from 'node:test'
import assert from 'node:assert/strict'
import { archive, localPath, reservedPath } from './archive.mjs'
import { launchBrowser } from './browser.mjs'
import { state, tagCanvas } from './motion.mjs'

const origin = 'https://scene.example'

function response(path, mime, body, headers = {}) {
  return {
    url: () => new URL(path, origin).href,
    status: () => 200,
    headers: () => ({ 'content-type': mime }),
    body: async () => Buffer.from(body),
    request: () => ({
      headers: () => headers,
      resourceType: () => 'fetch',
      method: () => 'GET',
      frame: () => ({ parentFrame: () => null }),
    }),
  }
}

test('scene dependencies stay in approved paths and preserve Next asset isolation', async () => {
  for (const ext of ['frag', 'glsl', 'vert', 'wgsl', 'basis', 'ktx', 'exr', 'drc', 'vrm']) {
    const path = '/models/part.' + ext
    assert.equal(localPath(origin + path, origin), path)
    assert.equal(reservedPath(origin + '/api/media' + path, origin), null)
  }
  const pack = archive()
  await pack.record(response('/', 'text/html', '<html><head></head></html>'), 0)
  const shader = '/_next/static/media/cloud.frag'
  await pack.observe(response(shader, 'text/plain', 'void main(){}'), origin)
  await pack.observe(response('/_next/static/media/error.frag', 'text/html', 'error'), origin)
  await pack.observe(
    response('/private.glb', 'model/gltf-binary', 'private', { authorization: 'private' }),
    origin,
  )
  const manifest = pack.write(new Map(), () => {})
  assert.deepEqual(manifest.assetRoutes, { [shader]: '/__source' + shader })
  assert.deepEqual(
    manifest.files.map((row) => row.file),
    ['/__source' + shader],
  )
})

test('VRM avatar requests are saved locally and keep the original model bytes', async () => {
  const pack = archive()
  const model = '/vrm/avatar.vrm'
  const bytes = Buffer.from([103, 108, 84, 70, 2, 0, 0, 0])
  await pack.record(response('/', 'text/html', '<html><head></head></html>'), 0)
  await pack.observe(response(model, 'application/octet-stream', bytes), origin)
  await pack.observe(response('/vrm/error.vrm', 'text/html', 'wrong file'), origin)
  const files = new Map()
  pack.write(new Map(), (name, data) => files.set(name, data))
  assert.deepEqual(files.get('public' + model), bytes)
  assert.equal(files.has('public/vrm/error.vrm'), false)
})

test('only observed HTTPS scene files referenced by the document get local CDN paths', async () => {
  const pack = archive()
  const files = new Map()
  const asset = 'https://models.example/scene.glb'
  await pack.record(
    response('/', 'text/html', '<html><head></head><body data-model="' + asset + '"></body></html>'),
    0,
  )
  for (const url of [asset, 'https://models.example/unused.glb', 'http://models.example/skip.glb']) {
    await pack.observe(response(url, 'model/gltf-binary', 'model'), origin)
  }
  const report = pack.write(new Map(), (path, data) => files.set(path, data))
  assert.equal(report.localized.length, 1)
  const [model] = report.localized
  assert.ok(files.get('public/__capture/page-1.html').includes(model.path))
  assert.equal(files.get('public' + model.path).toString(), 'model')
})

test('supplement requests only bounded same-origin asset URLs from scene manifests', async () => {
  const pack = archive()
  const buffers = [
    { uri: 'mesh.bin' },
    { uri: 'https://cdn.example/skip.ktx2' },
    { uri: 'https://login@scene.example/skip.glb' },
    { uri: '/api/private.frag' },
    { uri: 'data:image/png;base64,AAAA' },
    { uri: '/__capture/payload.js' },
    { uri: '/__source/payload.js' },
  ]
  await pack.observe(response('/assets/scene.gltf', 'model/gltf+json', JSON.stringify({ buffers })), origin)
  const requested = []
  await pack.supplement({
    url: () => origin + '/',
    evaluate: async (fn, urls) => {
      if (urls) requested.push(...urls)
      return []
    },
  })
  assert.deepEqual(requested, [origin + '/assets/mesh.bin'])
})

test('lazy assets use at most four concurrent requests and a fixed per-page budget', async (t) => {
  const pack = archive()
  const code = Array.from({ length: 140 }, (_, i) => 'import("./chunk' + i + '.mjs")').join('\n')
  await pack.observe(response('/entry.js', 'text/javascript', code), origin)
  let busy = 0,
    peak = 0
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    peak = Math.max(peak, ++busy)
    await new Promise((resolve) => setImmediate(resolve))
    busy--
    return new Response('asset')
  })
  await pack.supplement({
    url: () => origin + '/',
    evaluate: async (fn, urls) => (urls ? fn(urls) : []),
  })
  assert.equal(peak, 4)
  assert.equal(fetch.mock.callCount(), 100)
  for (const {
    arguments: [, options],
  } of fetch.mock.calls) {
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
  }
})

test('a deferred WebGL scene loads and animates from captured files offline', async () => {
  const sources = new Map([
    [
      '/',
      [
        'text/html',
        '<button>Play</button><canvas width="16" height="16"></canvas>' +
          '<script type="module">document.querySelector("button").onclick = () => import("./art/play.mjs")</script>',
      ],
    ],
    [
      '/art/play.mjs',
      [
        'text/javascript',
        [
          'import { paint } from "./draw.js"',
          'const scene = new URL("scene.gltf", import.meta.url)',
          'const { buffers } = await (await fetch(scene)).json()',
          'const data = await (await fetch(new URL(buffers[0].uri, scene))).arrayBuffer()',
          'const shader = await (await fetch(new URL("./spot.frag", import.meta.url))).text()',
          'const module = await (await fetch("/decoder.wasm")).arrayBuffer()',
          'await WebAssembly.compile(module)',
          'paint(shader, new Uint8Array(data)[0])',
        ].join('\n'),
      ],
    ],
    ['/art/scene.gltf', ['model/gltf+json', '{"buffers":[{"uri":"data/red.bin"}]}']],
    ['/art/data/red.bin', ['application/octet-stream', Buffer.from([255])]],
    ['/decoder.wasm', ['application/wasm', Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])]],
    [
      '/art/spot.frag',
      ['text/plain', 'precision mediump float; uniform float r; void main(){gl_FragColor=vec4(r,0.,0.,1.);}'],
    ],
    [
      '/art/draw.js',
      [
        'text/javascript',
        [
          'export function paint(source, red) {',
          '  const canvas = document.querySelector("canvas")',
          '  const gl = canvas.getContext("webgl")',
          '  if (!gl) { window.result = "WebGL unavailable"; return }',
          '  const program = gl.createProgram()',
          '  function attach(type, code) {',
          '    const shader = gl.createShader(type)',
          '    gl.shaderSource(shader, code)',
          '    gl.compileShader(shader)',
          '    gl.attachShader(program, shader)',
          '  }',
          '  attach(gl.VERTEX_SHADER, "void main(){gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=8.;}")',
          '  attach(gl.FRAGMENT_SHADER, source)',
          '  gl.linkProgram(program)',
          '  gl.useProgram(program)',
          '  const r = gl.getUniformLocation(program, "r")',
          '  function draw(value) {',
          '    gl.uniform1f(r, value)',
          '    gl.drawArrays(gl.POINTS, 0, 1)',
          '    const pixel = new Uint8Array(4)',
          '    gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)',
          '    return pixel[0]',
          '  }',
          '  const first = draw(0)',
          '  requestAnimationFrame(() => { window.result = [first, draw(red / 255)] })',
          '}',
        ].join('\n'),
      ],
    ],
  ])
  const browser = await launchBrowser()
  try {
    const pack = archive(),
      files = new Map(),
      pending = []
    const input = await browser.newPage()
    await input.route('**/*', (route) => {
      const file = sources.get(new URL(route.request().url()).pathname)
      return file ? route.fulfill({ contentType: file[0], body: file[1] }) : route.abort()
    })
    input.on('response', (resource) => pending.push(pack.observe(resource, origin)))
    await pack.record(await input.goto(origin), 0)
    await pack.supplement(input)
    await Promise.all(pending)
    await input.close()
    const report = pack.write(new Map(), (path, data) => files.set(path, data))
    assert.equal(report.files.length, sources.size - 1)

    const replay = await browser.newPage()
    await replay.addInitScript(tagCanvas)
    const errors = []
    replay.on('pageerror', (error) => errors.push(error.message))
    const config = await import(
      'data:text/javascript;base64,' + Buffer.from(files.get('next.config.mjs')).toString('base64')
    )
    const rules = await config.default.headers()
    const headers = Object.fromEntries(
      rules.find((rule) => rule.source === '/').headers.map(({ key, value }) => [key, value]),
    )
    await replay.route('**/*', (route) => {
      const url = new URL(route.request().url())
      const path = url.pathname === '/' ? '/__capture/page-1.html' : url.pathname
      const body = files.get('public' + path)
      if (!body || url.origin !== 'https://offline.example') return route.abort()
      return route.fulfill({ headers, contentType: sources.get(url.pathname)[0], body })
    })
    await replay.goto('https://offline.example/')
    await replay.getByRole('button').click()
    await replay.waitForFunction(() => window.result !== undefined, null, { timeout: 5000 })
    assert.deepEqual(errors, [])
    assert.deepEqual(await replay.evaluate(() => window.result), [0, 255])
    assert.equal((await state(replay)).canvases[0].kind, 'webgl')
  } finally {
    await browser.close()
  }
})
