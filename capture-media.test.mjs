import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { archive } from './archive.mjs'

const source = 'https://portfolio.example'
const cdn = 'https://media.example'
function response(url, type, data, mime = 'text/javascript') {
  return {
    url: () => url,
    status: () => 200,
    headers: () => ({ 'content-type': mime }),
    body: async () => Buffer.from(data),
    request: () => ({
      resourceType: () => type,
      method: () => 'GET',
      frame: () => ({ parentFrame: () => null }),
    }),
  }
}

async function capture(html, resources) {
  const pack = archive()
  await pack.record(response(source, 'document', html, 'text/html'), 0)
  for (const entry of resources) await pack.observe(entry, source)
  const requested = []
  await pack.supplement({
    url: () => source,
    evaluate: async (fn, urls) => {
      if (urls) requested.push(...urls)
      return []
    },
  })
  const files = new Map()
  const manifest = pack.write(new Map(), (key, value) => files.set(key, value.toString()))
  return { html: files.get('public/__capture/page-1.html'), requested, files, manifest }
}

test('scene loaders and responsive galleries use captured data without changing navigation or API settings', async () => {
  const config = {
    assets_route: source + '/theme/assets',
    themeRoute: source + '/missing',
    ajax_url: source + '/theme/assets',
    assetUrl: cdn + '/theme/assets',
  }
  const gallery = [
    {
      large: source + '/img/art.webp',
      small: source + '/img/small.webp',
      other: cdn + '/img/art.webp',
      link: source + '/script.js?cover=.png',
    },
  ]
  const encode = (data) => JSON.stringify(data).replaceAll('/', '\\/').replaceAll('"', '&quot;')
  const html =
    '<script>const config=' +
    JSON.stringify(config) +
    '</script>' +
    '<div data-work-images="' +
    encode(gallery) +
    '" data-work-video="' +
    source +
    '/clip.mp4"></div>' +
    '<a href="' +
    source +
    '/clip.mp4">View</a>'
  const result = await capture(html, [
    response(source + '/theme/assets/fonts/scene.json', 'fetch', '{}', 'application/json'),
    response(source + '/img/art.webp', 'image', 'art', 'image/webp'),
    response(source + '/clip.mp4', 'media', 'clip', 'video/mp4'),
  ])
  assert.deepEqual(result.requested, [source + '/img/small.webp'])
  assert.ok(result.html.includes(JSON.stringify({ ...config, assets_route: '/theme/assets' })))
  assert.ok(result.html.includes(encode([{ ...gallery[0], large: '/img/art.webp' }])))
  assert.ok(result.html.includes('data-work-video="/clip.mp4"'))
  assert.ok(result.html.includes('href="' + source + '/clip.mp4"'))
})

test('a JS-only dependency CDN needs the exact script and matching integrity', async () => {
  const code = 'window.active=true'
  const sri = 'sha384-' + createHash('sha384').update(code).digest('base64')
  const src = (n) => cdn + '/js/library-' + n + '.js'
  const tag = (n, pin) => '<script integrity="' + pin + '" src="' + src(n) + '"></script>'
  const result = await capture(
    tag(1, sri) + tag(2, sri) + tag(3, sri) + tag(4, '') + '<!-- ' + tag(5, sri) + ' -->',
    [
      response(src(1), 'script', code),
      response(src(2), 'script', 'window.active=false'),
      response(src(3), 'script', code, 'text/plain'),
      response(src(4), 'script', code),
      response(src(5), 'script', code),
    ],
  )
  assert.equal(result.manifest.localized.length, 1)
  const path = result.manifest.localized[0].path
  assert.equal(result.files.get('public' + path), code)
  assert.ok(result.html.includes('src="' + path + '"'))
  for (const n of [2, 3, 4, 5]) assert.ok(result.html.includes(src(n)))
})

test('extensionless CSS resolves captured font files, additional images stay inside observed folders', async () => {
  const style = 'https://styles.example/css2?family=Space&display=swap'
  const font = 'https://fonts.example/type.woff2'
  const script = 'https://styles.example/other.js'
  const icon = cdn + '/images/favicon.png'
  const img = cdn + '/images/hero%20(1).webp'
  const html =
    '<link rel="stylesheet" href="' +
    style.replaceAll('&', '&amp;') +
    '">' +
    '<img src="' +
    img +
    '">' +
    [icon, cdn + '/other/cover.png', cdn + '/images/extra.js', cdn + '/images/cover.png?secret=test']
      .map((url) => '<link rel="icon" href="' + url + '">')
      .join('')
  const result = await capture(html, [
    response(style, 'stylesheet', '@font-face{src:url(' + font + ')}', 'text/css; charset=utf-8'),
    response(script, 'script', 'window.active=true'),
    response(font, 'font', 'font', 'font/woff2'),
    response(img, 'image', 'image', 'image/webp'),
  ])
  assert.deepEqual(result.requested, [icon])
  const path = result.manifest.localized.find((row) => row.path.endsWith('.css')).path
  assert.ok(result.html.includes('href="' + path + '"'))
  assert.ok(result.html.includes('/images/hero%20(1).webp'))
  assert.ok(!result.files.get('public' + path).includes(font))
  assert.ok(!result.manifest.localized.some((row) => row.path.endsWith('.js')))
  assert.ok(result.manifest.localized.some((row) => row.path.endsWith('/images/hero (1).webp')))
})

test('lazy font variants must be in observed CSS on a preconnected host, up to eight files', async () => {
  const style = 'https://styles.example/css?family=Label'
  const urls = Array.from({ length: 10 }, (_, n) => cdn + '/fonts/label-' + n + '.woff2')
  const html = '<link rel="preconnect" href="' + cdn + '"><link href="' + style + '" rel="stylesheet">'
  const css = [
    'https://another.example/label.woff2',
    cdn + '/fonts/bad.js',
    cdn + '/fonts/lazy.woff2?secret=x',
    cdn + '/api/private.woff2',
    ...urls,
  ]
    .map((url) => '@font-face{src:url("' + url + '")}')
    .join('')
  const result = await capture(html, [
    response(style, 'stylesheet', css, 'text/css'),
    response(urls[0], 'font', 'font', 'font/woff2'),
    response(urls[1], 'fetch', 'second', 'font/woff2'),
  ])
  assert.deepEqual(result.requested, urls.slice(2))
  const local = result.manifest.localized.find((row) => row.path.endsWith('.css')).path
  assert.ok(!result.files.get('public' + local).includes(urls[1]))
  const unlinked = await capture('<link href="' + style + '" rel="stylesheet">', [
    response(style, 'stylesheet', css, 'text/css'),
  ])
  assert.deepEqual(unlinked.requested, [])
})
