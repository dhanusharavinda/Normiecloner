import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import fs from 'node:fs'
import path from 'node:path'
import { previewAPI } from './preview-server.mjs'
const origin = 'http://127.0.0.1:4177'
const req = { method: 'POST', headers: { origin, 'x-local': '1' } }
const root = path.resolve(import.meta.dirname, 'work')
async function project(t, files) {
  const dir = fs.mkdtempSync(path.join(root, 'preview-test-'))
  const file = path.join(dir, 'test.zip')
  fs.writeFileSync(
    file,
    zipSync(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strToU8(data)]))),
  )
  const call = (action, params = {}, r = req) =>
    previewAPI(
      r,
      new URL('/local/preview?' + new URLSearchParams({ action, file: 'test.zip', ...params }), origin),
      origin,
      () => file,
      (value, type, status = 200) => ({ value, status }),
    )
  const { value: s, status } = await call('open')
  t.after(async () => {
    await call('close', { key: s.key })
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  })
  assert.equal(status, 200)
  return { call, s }
}
const local = { 'Sec-Fetch-Site': 'same-origin' }
test('older JS-only archives relink saved entry scripts in memory without changing the saved source', async (t) => {
  const html = '<script type="module" src="https://portfolio.example/site.js"></script><body></body>'
  const name = 'public/__capture/page-1.html'
  const { s, call } = await project(t, {
    [name]: html,
    'public/site.js': 'document.body.textContent = "Ready"',
    'TOUR.md': '- https://portfolio.example/ → / · React snapshot at /snapshot',
  })
  assert.equal(s.repaired, true)
  const live = await fetch(s.base + '/?preview=' + s.key, { headers: { 'Sec-Fetch-Dest': 'iframe' } })
  const expected = html.replace('https://portfolio.example', '')
  assert.equal(live.headers.get('content-length'), String(Buffer.byteLength(expected)))
  assert.equal(await live.text(), expected)
  assert.match(live.headers.get('content-security-policy'), /connect-src 'self' blob: data:;/)
  const piece = await fetch(s.base, { headers: { ...local, Range: 'bytes=14-39' } })
  assert.equal(piece.status, 206)
  assert.equal(await piece.text(), expected.slice(14, 40))
  assert.equal((await call('code', { key: s.key, name })).value.text, html)
})
test('interactive playback honors page aliases, media ranges, isolation and cleanup', async (t) => {
  const { s, call } = await project(t, {
    'public/__capture/page-1.html': 'Hello',
    'public/__capture/page-2.html': 'Next',
    'public/movie.mp4': '0123456789',
    'pages/snapshot.jsx': 'export default function Page(){}',
    'capture.json': JSON.stringify({
      routes: [{ source: '/about', destination: '/__capture/page-2.html' }],
      assetRoutes: { '/video.mp4': '/movie.mp4' },
    }),
  })
  assert.deepEqual(s.pages, ['/', '/page-2'])
  const get = (pathname, headers = local) => fetch(s.base + pathname, { headers })
  assert.equal((await get('/', {})).status, 403)
  const home = await get('/?preview=' + s.key, { 'Sec-Fetch-Dest': 'iframe' })
  assert.match(home.headers.get('content-security-policy'), /sandbox allow-scripts/)
  assert.equal(await home.text(), 'Hello')
  assert.equal(await (await get('/about')).text(), 'Next')
  const piece = await get('/video.mp4', { ...local, Range: 'bytes=2-4' })
  assert.equal(piece.status, 206)
  assert.equal(piece.headers.get('content-range'), 'bytes 2-4/10')
  assert.equal(await piece.text(), '234')
  assert.equal((await get('/movie.mp4', { ...local, Range: 'bytes=11-' })).status, 416)
  assert.equal((await get('/pages/snapshot.jsx')).status, 404)
  assert.equal((await get('/movie.mp4', { ...local, 'service-worker': 'script' })).status, 403)
  assert.equal((await call('code', { key: s.key, name: '../server.mjs' })).status, 404)
  assert.match((await call('code', { key: s.key, name: 'pages/snapshot.jsx' })).value.text, /export default/)
  assert.equal((await call('open', {}, { method: 'GET', headers: {} })).status, 403)
  await call('close', { key: s.key })
  assert.equal((await call('keep', { key: s.key })).status, 410)
})
test('React-only playback uses saved production HTML with scripts disabled', async (t) => {
  const { s } = await project(t, { 'reference/preview-1.html': '<h1>Rendered</h1>' })
  const response = await fetch(s.base, { headers: local })
  assert.match(response.headers.get('content-security-policy'), /script-src 'none'/)
  assert.equal(await response.text(), '<h1>Rendered</h1>')
})
test('earlier source-only exports can be browsed without running scripts', async (t) => {
  const { s } = await project(t, {
    'pages/index.jsx': 'export default function Page(){}',
    'secret.env': 'excluded',
  })
  assert.deepEqual(s.pages, [])
  assert.deepEqual(s.code, ['pages/index.jsx'])
  assert.equal(s.base, undefined)
})
