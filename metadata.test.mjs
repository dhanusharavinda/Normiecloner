import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { renderShell, publicAsset } from './metadata.mjs'

const site = 'https://normie.example'
test('home pages share one canonical URL and expose a branded HTML heading before scripts run', () => {
  for (const route of ['/', '/start', '/livery-build/start']) {
    const html = renderShell(new URL(route, site), site)
    assert.ok(html.includes('<link rel="canonical" href="' + site + '/">'))
    assert.match(html, /<section id="create">/)
    assert.match(html, /<title>Normie – Turn Websites into Editable Code<\/title>/)
    assert.ok(html.includes('property="og:image" content="' + site + '/normie-card.png"'))
    assert.match(html, /name="twitter:card" content="summary_large_image"/)
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1])
    assert.equal(schema['@graph'][1].name, 'Normie')
  }
})
test('private routes are excluded from indexing and social previews', () => {
  for (const path of [
    '/start?job=private-test',
    '/dashboard',
    '/result?file=private-test',
    '/?url=private-test',
  ]) {
    const html = renderShell(new URL(path, site), site)
    assert.match(html, /name="robots" content="noindex/)
    assert.doesNotMatch(html, /private-test|property="og:|rel="canonical"/)
  }
  publicAsset('/sitemap.xml', site, (xml) =>
    assert.deepEqual(xml.match(/<loc>[^<]+/g), ['<loc>' + site + '/']),
  )
})
test('manifest icons and social preview have the declared sizes', () => {
  const icons = JSON.parse(readFileSync('site.webmanifest', 'utf8')).icons
  for (const { src, sizes } of [
    ...icons,
    { src: '/apple-touch-icon.png', sizes: '180x180' },
    { src: '/normie-card.png', sizes: '1200x630' },
  ]) {
    assert.ok(
      publicAsset(src, site, (bytes) => {
        const png = PNG.sync.read(bytes)
        assert.equal(png.width + 'x' + png.height, sizes)
      }),
    )
  }
})
