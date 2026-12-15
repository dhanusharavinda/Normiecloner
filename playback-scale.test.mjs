import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { join, sep } from 'node:path'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import * as playback from './preview-server.mjs'

const domain = 'screens.example.org'
const parent = 'https://editor.example.net'
const body = '<!doctype html><!-- naïve --><head lang="en"></head><body><h1>Design</h1></body>'
const media = Buffer.alloc(512 * 1024, 17)
media.set([1, 2, 3], media.length - 3)

async function fixture(t, api = playback) {
  const work = join(import.meta.dirname, 'work')
  await mkdir(work, { recursive: true })
  const directory = await mkdtemp(join(work, 'playback-scale-'))
  const bytes = zipSync({
    'public/__capture/page-1.html': strToU8(body),
    'public/film.mp4': [media, { level: 0 }],
  })
  const file = join(directory, createHash('sha256').update(bytes).digest('hex') + '.zip')
  await writeFile(file, bytes)
  const server = createServer((req, res) => {
    if (!api.portfolioHost(req, res)) res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    api.closePortfolios(directory + sep)
    await new Promise((resolve) => server.close(resolve))
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  async function get(url, headers = { 'sec-fetch-dest': 'iframe' }) {
    const target = new URL(url)
    const req = request({
      hostname: '127.0.0.1',
      port: server.address().port,
      path: target.pathname + target.search,
      headers: { host: target.host, ...headers },
    })
    req.end()
    const [res] = await once(req, 'response')
    const chunks = []
    for await (const chunk of res) chunks.push(chunk)
    return { status: res.statusCode, headers: res.headers, data: Buffer.concat(chunks) }
  }
  function open(i, live = false, hosted = true) {
    return api.playPortfolio(file, live ? 'https://owner' + i + '.' + domain : parent, {
      domain: hosted ? domain : '',
      script: 'window.label="' + (live ? 'live' : 'draft') + i + '"',
      owner: 'owner' + i,
      generation: 'build' + i,
      version: live ? 'v1' : undefined,
      getVideo: () => undefined,
    })
  }
  return { directory, open, get }
}

test('100 simultaneous editors and 100 visitor origins share the same archive with independent scripts and revocation', async (t) => {
  const { directory, open, get } = await fixture(t)
  const visitors = await Promise.all(Array.from({ length: 200 }, (_, i) => open(i % 100, i >= 100)))
  assert.equal(new Set(visitors).size, 200)
  assert.ok(visitors.every((url) => playback.touchPortfolio(url)))
  assert.equal(playback.touchPortfolio(visitors[0].replace('play-', 'expired-')), false)
  const duplicates = await Promise.all(Array.from({ length: 100 }, () => open(1)))
  assert.ok(duplicates.every((url) => url === visitors[1]))
  await Promise.all(
    visitors.map(async (url, i) => {
      const response = await get(url)
      const expected = body.replace(
        '</head>',
        '<script>window.label="' + (i >= 100 ? 'live' : 'draft') + (i % 100) + '"</script></head>',
      )
      assert.equal(response.status, 200)
      assert.equal(response.headers['content-length'], String(Buffer.byteLength(expected)))
      assert.equal(response.data.toString(), expected)
      const allowed = i >= 100 ? 'https://owner' + (i % 100) + '.' + domain : parent
      assert.ok(response.headers['content-security-policy'].includes('frame-ancestors ' + allowed + ';'))
    }),
  )
  const headers = { 'sec-fetch-site': 'same-origin', range: 'bytes=25-72' }
  const page = await get(visitors[0], headers)
  assert.equal(page.status, 206)
  assert.deepEqual(page.data, (await get(visitors[0])).data.subarray(25, 73))
  const asset = await get(new URL('/film.mp4', visitors[5]), { ...headers, range: 'bytes=-3' })
  assert.equal(asset.status, 206)
  assert.deepEqual(asset.data, Buffer.from([1, 2, 3]))
  await Promise.all(Array.from({ length: 56 }, (_, i) => open(i + 100)))
  await assert.rejects(open(156), { status: 503 })
  playback.closePortfolios(directory + sep, 'owner1', 'v1')
  assert.equal((await get(visitors[101])).status, 404)
  assert.equal(playback.touchPortfolio(visitors[101]), false)
  assert.equal((await get(visitors[1])).status, 200)
  assert.ok(playback.touchPortfolio(await open(156)))
})

test('in-flight revocation prevents publication and leaves other concurrent readers running', async (t) => {
  const { directory, open, get } = await fixture(t)
  const live = open(1, true)
  const draft = open(1)
  playback.closePortfolios(directory + sep, 'owner1', 'v1')
  await assert.rejects(live, { status: 404 })
  assert.equal((await get(await draft)).status, 200)
  const local = await open(2, false, false)
  assert.ok(playback.touchPortfolio(local))
  playback.closePortfolios(directory + sep, 'owner2', undefined)
  assert.equal(playback.touchPortfolio(local), false)
})

test('only an exact cached playback URL renews the lease and idle readers expire independently', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.UTC(2030, 0, 1) })
  const api = await import('./preview-server.mjs?expiry-test')
  const { open, get } = await fixture(t, api)
  const [active, idle] = await Promise.all([open(1), open(1, true)])
  t.mock.timers.tick(180000)
  assert.equal(api.touchPortfolio(active), true)
  assert.equal(api.touchPortfolio(idle.replace('/?preview=', '/wrong?preview=')), false)
  t.mock.timers.tick(90000)
  assert.equal(api.touchPortfolio(idle), false)
  assert.equal((await get(active)).status, 200)
  assert.notEqual(await open(1, true), idle)
})
