import test from 'node:test'
import assert from 'node:assert/strict'
import { archive } from './archive.mjs'

const source = 'https://portfolio.example'
const cdn = 'https://mirror.example'
const jquery = cdn + '/wp-includes/js/jquery/jquery.min.js?ver=3'
const frontend = cdn + '/wp-content/plugins/elementor/assets/js/frontend.min.js?ver=4'
const effects = cdn + '/wp-content/plugins/elementor-pro/assets/js/elements-handlers.min.js?ver=4'
const plugin = '/wp-content/plugins/elementor/assets/'
const hat = '/wp-content/uploads/2025/07/animation.json'
const escaped = (value) => value.replaceAll('/', '\\/')
const script = (path) => '<script defer src="' + path + '"></script>'
function response(url, type = 'script', mime = 'text/javascript', body = 'window.test=1') {
  return {
    url: () => url,
    status: () => 200,
    headers: () => ({ 'content-type': mime }),
    body: async () => Buffer.from(body),
    request: () => ({
      resourceType: () => type,
      method: () => 'GET',
      frame: () => ({ parentFrame: () => null }),
    }),
  }
}
async function capture(markup, responses) {
  const pack = archive()
  const files = new Map()
  await pack.record(response(source, 'document', 'text/html', markup), 0)
  for (const r of responses) await pack.observe(r, source)
  const report = pack.write(new Map(), (name, data) => files.set(name, data.toString()))
  return { report, files, html: files.get('public/__capture/page-1.html') }
}
test('inline CSS does not prevent observed WordPress mirror scripts, Elementor chunks or Lottie from loading locally', async () => {
  const api = escaped(source + '/wp-admin/admin-ajax.php')
  const html =
    '<html><head><style>.layer{position:absolute}</style>' +
    [jquery, frontend, effects].map(script).join('') +
    '<script>var elementorFrontendConfig={"urls":{"assets":"' +
    escaped(source + plugin) +
    '","ajaxurl":"' +
    api +
    '"}};</script></head>' +
    '<body><div data-settings="{&quot;url&quot;:&quot;' +
    escaped(source + hat) +
    '&quot;}"></div></body></html>'
  const fresh = await capture(html, [
    ...[jquery, frontend, effects].map((u) => response(u)),
    response(source + plugin + 'js/chunks/video.min.js'),
    response(source + hat, 'xhr', 'application/json', '{}'),
  ])
  assert.equal(fresh.report.localized.length, 3)
  for (const { path } of fresh.report.localized) {
    assert.ok(fresh.files.has('public' + path))
    assert.ok(fresh.html.includes(script(path)))
  }
  assert.ok(fresh.html.includes('"assets":"' + escaped(plugin) + '"'))
  assert.ok(fresh.html.includes('&quot;url&quot;:&quot;' + escaped(hat) + '&quot;'))
  assert.ok(fresh.html.includes(api))
  assert.ok(!fresh.html.includes(cdn))
})
test('unrelated, unobserved, tracker and non-JavaScript resources cannot join a WordPress mirror', async () => {
  const tracker = cdn + '/wp-content/plugins/analytics/metrics.js'
  const invalid = cdn + '/wp-content/plugins/untrusted/index.js'
  const unrelated = cdn + '/some-plugin.js'
  const missing = cdn + '/wp-content/themes/custom/unknown.js'
  const other = 'https://other.example/wp-content/plugins/some-plugin.js'
  const html = [jquery, frontend, tracker, invalid, unrelated, missing, other].map(script).join('')
  const result = await capture(
    html,
    [jquery, frontend, tracker, unrelated, other, effects]
      .map((u) => response(u))
      .concat(response(invalid, 'script', 'text/plain')),
  )
  assert.equal(result.report.localized.length, 2)
  for (const src of [tracker, invalid, unrelated, missing, other])
    assert.ok(result.html.includes(script(src)))
  const isolated = await capture(script(frontend), [response(frontend)])
  assert.equal(isolated.report.localized.length, 0)
})
