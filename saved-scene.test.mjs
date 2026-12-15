import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, unlink, rmdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { PNG } from 'pngjs'
import { zipSync } from 'fflate'
import { savedSceneStill } from './saved-scene.mjs'
import { analyzeClone } from './clone-analysis.mjs'
import { previewAPI } from './preview-server.mjs'

function frame(width, empty = false) {
  const image = new PNG({ width, height: 300 })
  image.data.fill(255)
  if (!empty) for (let i = 0; i < image.data.length / 2; i += 4) image.data[i] = 0
  return PNG.sync.write(image)
}
const original = '<!doctype html><html><head></head><body><div id="preloader">Waiting</div></body></html>'
const files = {
  'TOUR.md': Buffer.from('- https://samsy.ninja/ → / · Interactive capture'),
  'quality.json': Buffer.from(
    JSON.stringify({ summary: { build: 'passed', canvas: true, missing: ['/vrm/owo7.vrm'] } }),
  ),
  'public/models/cyberfix.glb': Buffer.from('environment'),
  'public/__capture/page-1.html': Buffer.from(original),
  ...Object.fromEntries(
    [1440, 1024, 390].map((width) => ['public/assets/canvas-0-4-' + width + '.png', frame(width)]),
  ),
}

test('a still requires the affected capture, missing model, passed build, and usable artwork at all widths', async () => {
  const apply = (changes, routes = new Map()) => {
    const map = new Map(Object.entries({ ...files, ...changes }))
    return savedSceneStill(map, routes, async (name) => map.get(name))
  }
  const desktop = 'public/assets/canvas-0-4-1440.png'
  assert.ok(await apply({}))
  assert.equal(
    await apply({ 'TOUR.md': Buffer.from('- https://samsy.ninja.example/ → / · Capture') }),
    undefined,
  )
  assert.equal(await apply({ 'public/vrm/owo7.vrm': Buffer.from('present') }), undefined)
  assert.equal(await apply({}, new Map([['/vrm/owo7.vrm', 'public/local/model.vrm']])), undefined)
  assert.equal(
    await apply({
      'quality.json': Buffer.from('{"summary":{"build":"failed","canvas":true,"missing":["/vrm/owo7.vrm"]}}'),
    }),
    undefined,
  )
  assert.equal(await apply({ [desktop]: frame(1440, true) }), undefined)
  assert.equal(await apply({ [desktop]: frame(390) }), undefined)
  assert.equal(await apply({ [desktop]: Buffer.alloc(64) }), undefined)
})

test(
  'Samsy still passes the normal browser checks and keeps the original ZIP and source viewer intact',
  { timeout: 30000 },
  async (t) => {
    const directory = await mkdtemp(resolve(import.meta.dirname, 'work', 'still-'))
    const file = join(directory, 'saved.zip')
    const bytes = Buffer.from(zipSync(files))
    await writeFile(file, bytes)
    const origin = 'http://127.0.0.1:4177'
    const call = (action, params = {}) =>
      previewAPI(
        { method: 'POST', headers: { origin, 'x-local': '1' } },
        new URL('/local/preview?' + new URLSearchParams({ action, file: 'saved.zip', ...params }), origin),
        origin,
        () => file,
        (data) => data,
      )
    const session = await call('open')
    t.after(async () => {
      await call('close', { key: session.key })
      await unlink(file)
      await rmdir(directory)
    })
    assert.equal(session.still, true)
    const source = await call('code', { key: session.key, name: 'public/__capture/page-1.html' })
    assert.equal(source.text, original)
    const design = await analyzeClone(file)
    assert.equal(design.still, true)
    assert.equal(design.review, true)
    assert.ok(design.preview.length > 100)
    assert.deepEqual(
      design.elements.map((el) => el.tag),
      ['img', 'h1', 'p'],
    )
    assert.deepEqual(await readFile(file), bytes)
  },
)
