import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { unzipSync, zipSync } from 'fflate'
import { launchBrowser } from './browser.mjs'
import { downloadClone } from './clone-export.mjs'

const markup = `<!doctype html><html><head><title>Old title</title>
<link rel="stylesheet" href="/look.css"></head><body>
<h1 id="hero"><span class="magnetic-line"><i class="magnetic-letter">A</i><i class="magnetic-letter">B</i></span>
<span class="magnetic-line"><i class="magnetic-letter">C</i><i class="magnetic-letter">D</i></span></h1>
<p id="bio">Old about</p><p id="blank">Private</p><p id="fixed">Keep</p>
<a id="email" href="mailto:test@example.org">test@example.org</a>
<a id="profile" href="https://example.org/">Open profile</a>
<div id="wNum">01</div><div id="wTitle">Old project</div>
<video data-src="/movie.mp4"></video><canvas></canvas><script src="/_next/static/main.js"></script>
</body></html>`
const files = {
  'public/__capture/page-1.html': Buffer.from(markup),
  'public/__source/_next/static/main.js': Buffer.from('window.played=true'),
  'public/movie.mp4': Buffer.alloc(80000, 42),
  'public/look.css': Buffer.from(
    '.magnetic-line{display:block;width:9rem}.magnetic-letter{display:inline-block}',
  ),
  'public/old.html': Buffer.from('private'),
  'server.js': Buffer.from('private'),
  'diagnostics/report.json': Buffer.from('private'),
}
const slots = [
  ['hero', 'h1', 'headline'],
  ['bio', 'p', 'bio'],
  ['blank', 'p', ''],
  ['fixed', 'p', ''],
  ['email', 'a', 'email', 'test@example.org'],
  ['profile', 'a', 'profile', 'Open profile'],
  ['wTitle', 'div', 'title1'],
].map(([id, tag, field, text = '']) => ({
  id,
  tag,
  kind: tag === 'a' ? 'link' : 'text',
  selector: '#' + id,
  field,
  text,
  textOnly: true,
}))
const row = { matched: 1, archive: 'a'.repeat(64), slots: JSON.stringify(slots) }
const project = {
  fields: {
    name: 'Sam Lee',
    headline: 'Design Engineer',
    bio: '</script><script>window.injected=true</script>',
    profile: 'https://sam.example.com/',
    role: 'private role',
    title1: 'One',
    title2: 'Two',
  },
  edits: { blank: '', unmapped: 'private edit' },
  resume: 'private resume',
  generation: 'private token',
}

async function fixture(t, source) {
  const dir = await mkdtemp(join(tmpdir(), 'normie-text-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'playback'))
  await writeFile(join(dir, 'playback', row.archive + '.zip'), zipSync(source))
  return dir
}

test('standalone template retains local assets and reapplies escaped edits after page updates', async (t) => {
  const dir = await fixture(t, files)
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, next) {
      chunks.push(Buffer.from(chunk))
      next()
    },
  })
  res.writeHead = (status, headers) => {
    assert.equal(status, 200)
    assert.equal(headers['Content-Type'], 'application/zip')
  }
  await downloadClone(res, dir, row, project)
  const out = unzipSync(Buffer.concat(chunks))
  assert.deepEqual(Object.keys(out).sort(), [
    'PORTFOLIO.md',
    '_next/static/main.js',
    'index.html',
    'look.css',
    'movie.mp4',
  ])
  assert.deepEqual(Buffer.from(out['movie.mp4']), files['public/movie.mp4'])
  assert.deepEqual(Buffer.from(out['_next/static/main.js']), files['public/__source/_next/static/main.js'])
  assert.deepEqual(Buffer.from(out['look.css']), files['public/look.css'])
  const html = Buffer.from(out['index.html']).toString()
  assert.doesNotMatch(html, /private (role|edit|resume|token)/)
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    const file = out[url.pathname.slice(1) || 'index.html']
    if (url.origin !== 'https://template.test' || !file) return route.abort()
    return route.fulfill({
      body: Buffer.from(file),
      contentType: url.pathname.endsWith('.js')
        ? 'application/javascript'
        : url.pathname.endsWith('.css')
          ? 'text/css'
          : 'text/html',
    })
  })
  await page.goto('https://template.test/')
  await page.waitForFunction(() => document.querySelector('#wTitle').textContent === 'One', null, {
    timeout: 5000,
  })
  assert.equal(await page.title(), 'Sam Lee | Design Engineer')
  assert.equal(await page.evaluate(() => window.played && !window.injected), true)
  assert.equal(await page.locator('#bio').textContent(), project.fields.bio)
  assert.equal(await page.locator('#blank').textContent(), '')
  assert.equal(await page.locator('#fixed').textContent(), 'Keep')
  assert.equal(await page.locator('#email').textContent(), '')
  assert.equal(await page.locator('#email').getAttribute('href'), '#')
  assert.equal(await page.locator('#profile').getAttribute('href'), project.fields.profile)
  assert.deepEqual(await page.locator('.magnetic-line').allTextContents(), ['Design', 'Engineer'])
  assert.equal(await page.locator('.magnetic-letter').count(), 4)
  assert.equal(await page.locator('canvas').count(), 1)
  assert.equal(await page.locator('video').getAttribute('data-src'), '/movie.mp4')
  await page.evaluate(() => {
    document.querySelector('#wNum').textContent = '02'
    document.querySelector('#bio').outerHTML = '<p id="bio">Original</p>'
  })
  await page.waitForFunction(() => document.querySelector('#wTitle').textContent === 'Two', null, {
    timeout: 5000,
  })
  assert.equal(await page.locator('#bio').textContent(), project.fields.bio)
  assert.deepEqual(errors, [])
})

test('rejects invalid archives, unverified templates, unsafe assets and missing capture pages before streaming', async (t) => {
  const dir = await fixture(t, { ...files, 'public/CON.js': Buffer.from('bad') })
  for (const entry of [
    { ...row, archive: '../fail' },
    { ...row, matched: 0 },
    { ...row, slots: '[]' },
    row,
  ]) {
    await assert.rejects(downloadClone({}, dir, entry, project), { status: 400 })
  }
  const empty = await fixture(t, { 'public/not-a-page.css': Buffer.from('') })
  await assert.rejects(downloadClone({}, empty, row, project), { status: 400 })
})
