import test from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { launchBrowser } from './browser.mjs'
import { cloneVisuals } from './portfolio/clone-visuals.mjs'
import { andreyVisuals } from './portfolio/clone-andrey.mjs'

test('serialized clone adapter edits the original WebGL textures, preserves renderer state and ignores unrelated uploads', async (t) => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const image = PNG.sync.write(new PNG({ width: 1204, height: 250 }))
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body:
          '<div class="Header__logo"><a><svg viewBox="0 0 1000 209"><path/></svg></a></div>' +
          '<div class="Footer__logo"><img src="/common/alche_logo.svg"></div>',
      })
    return route.fulfill({ contentType: 'image/png', body: image })
  })
  await page.addInitScript({ content: 'window.update = (' + cloneVisuals.toString() + ')()' })
  await page.goto('http://scene.invalid/')
  const result = await page.evaluate(async () => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const framebuffer = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    async function add(path) {
      const img = new Image()
      img.src = path
      await img.decode()
      const tex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texStorage2D(gl.TEXTURE_2D, 11, gl.RGBA8, 1204, 250)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, img)
      gl.generateMipmap(gl.TEXTURE_2D)
      return tex
    }
    function coverage(texture) {
      // Read a downsampled level to check that edits also update mipmaps.
      const bytes = new Uint8Array(150 * 31 * 4)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 3)
      gl.readPixels(0, 0, 150, 31, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      let count = 0
      for (let i = 3; i < bytes.length; i += 4) count += bytes[i]
      return count
    }
    const a = await add('/top/logo.png')
    const initial = coverage(a)
    window.update({ name: 'I' })
    const b = await add('/top/logo.png?scene=2')
    const other = await add('/else/logo.png')
    const short = [coverage(a), coverage(b)]
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 100)
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer)
    window.update({ name: 'Morgan' })
    const restored =
      gl.getParameter(gl.TEXTURE_BINDING_2D) === other &&
      gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING) === buffer &&
      gl.getParameter(gl.UNPACK_ROW_LENGTH) === 100 &&
      gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) &&
      !gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL)
    const long = [coverage(a), coverage(b), coverage(other)]
    const records = new MutationObserver(() => {})
    records.observe(document.body, { subtree: true, attributes: true, childList: true })
    window.update({ name: 'Morgan', headline: 'Different role' })
    const repeated = records.takeRecords().length
    records.disconnect()
    window.update({ name: '</text><script>' })
    const safe =
      document.querySelector('svg').textContent === '</TEXT><SCRIPT>' &&
      !document.querySelector('script') &&
      document.querySelectorAll('[data-normie-field="name"]').length === 2 &&
      document.querySelector('img').alt === '</TEXT><SCRIPT>'
    gl.deleteTexture(a)
    window.update({ name: '' })
    return { initial, short, long, restored, repeated, safe, blank: coverage(b), error: gl.getError() }
  })
  assert.equal(result.initial, 0)
  assert.ok(result.short[0] > 0)
  assert.equal(result.short[0], result.short[1])
  assert.ok(result.long[0] > result.short[0])
  assert.equal(result.long[0], result.long[1])
  assert.equal(result.long[2], 0)
  assert.ok(result.restored)
  assert.equal(result.repeated, 0)
  assert.ok(result.safe)
  assert.equal(result.blank, 0)
  assert.equal(result.error, 0)
})

test('scene adapter reuses animated letter meshes and changes only the two portrait shapes', async (t) => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setContent('<header><button class="demo__home">Before</button></header>')
  await page.addScriptTag({ content: 'window.update=(' + andreyVisuals.toString() + ')()' })
  await page.evaluate(() => {
    window.update({ name: 'Sam Lee', email: 'a@example.org' })
    const glyphs = Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ .@'].map((c) => [c, { ha: 700 }]))
    class Geometry {
      constructor(text) {
        this.text = text
        this.userData = {}
        this.parameters = { options: { font: { data: { glyphs, resolution: 1000 } } } }
        this.boundingBox = { min: { x: 0, z: 0 }, max: { x: 1, y: 1, z: 0.5 } }
      }
      scale() {}
      translate() {}
      computeBoundingBox() {}
      dispose() {
        this.disposed = true
      }
    }
    const group = (mail) => ({
      isGroup: true,
      children: Array.from({ length: 8 }, () => ({
        layers: { mask: 1 },
        userData: { letter: { mail } },
        geometry: new Geometry('x'),
      })),
    })
    const data = new Float32Array(4 * 32 * 9).fill(2)
    window.texture = { image: { width: 32, height: 9, data } }
    const points = {
      isPoints: true,
      geometry: { attributes: { aLum: { array: new Float32Array(96), count: 96 } } },
      material: { uniforms: { uLoaded: { value: 1 }, uPos: { value: window.texture } } },
    }
    window.groups = [group(false), group(false), group(true)]
    const scene = { isScene: true, traverse: (visit) => [points, ...window.groups].forEach(visit) }
    window.texts = () =>
      window.groups.map((g) =>
        g.children
          .filter((m) => m.layers.mask)
          .map((m) => m.geometry.text)
          .join(''),
      )
    window.mount = () =>
      window.__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent('observe', { detail: scene }))
  })
  assert.equal(await page.locator('button').innerText(), 'Before')
  await page.evaluate(() => window.mount())
  await page.waitForFunction(() => window.texture.needsUpdate)
  assert.equal(await page.locator('button').innerText(), 'Sam Lee')
  assert.deepEqual(await page.evaluate(() => window.texts()), ['SAMLEE', 'xxxxxxxx', 'A@EXAMPLE.ORG'])
  assert.ok(
    await page.evaluate(() => {
      const { data } = window.texture.image
      return (
        data[0] !== 2 &&
        data[0] === data[4 * 96 * 2] &&
        data[4 * 96] === 2 &&
        window.groups[2].children.every((mesh) => !mesh.userData.letter.mail)
      )
    }),
  )
  await page.evaluate(() => window.update({ name: 'Grace Hopper', email: 'a+demo@example.org' }))
  await page.waitForFunction(() => window.texts()[2] === 'CONTACT')
  assert.equal(await page.evaluate(() => window.texts()[0].replaceAll(' ', '')), 'GRACEHOPPER')
  assert.deepEqual(errors, [])
})
