import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { dirname, join, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { strToU8, zipSync } from 'fflate'
import { closePortfolios } from './preview-server.mjs'
import { createStudio } from './studio.mjs'

test('hosted clones separate Studio, published pages and revocable wildcard playback origins', async (t) => {
  const origin = 'https://editor.example.org',
    domain = 'sites.example.com'
  const work = join(import.meta.dirname, 'work')
  await mkdir(work, { recursive: true })
  const directory = await mkdtemp(join(work, 'hosted-playback-'))
  const zip = zipSync({
    'public/__capture/page-1.html': strToU8(
      '<!doctype html><head></head><body><h1>Source</h1><script src="/scene.js"></script></body>',
    ),
    'public/scene.js': strToU8('document.body.dataset.ready="yes"'),
  })
  const archive = createHash('sha256').update(zip).digest('hex')
  await mkdir(join(directory, 'playback'))
  await writeFile(join(directory, 'playback', archive + '.zip'), zip)
  const studio = createStudio({
    origin,
    domain,
    directory,
    read: async () => ({
      host: 'layout.example',
      archive,
      preview: Buffer.from('fixture'),
      elements: [{ id: 'e1', kind: 'text', tag: 'h1', text: 'Source', selector: 'body>h1:nth-of-type(1)' }],
    }),
    mapper: async () => ({ fields: { name: 'Ari', headline: 'Designer' }, bindings: { e1: 'headline' } }),
  })
  const server = createServer(studio)
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    studio.close()
    assert.equal(dirname(directory), work)
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  // Simulate the TLS proxy. Host routing never leaves this local listener.
  let cookie
  async function proxy(target, headers = {}, body) {
    const url = new URL(target, origin)
    const req = request({
      hostname: '127.0.0.1',
      port: server.address().port,
      path: url.pathname + url.search,
      method: body ? 'POST' : 'GET',
      headers: { host: url.host, 'x-real-ip': '192.0.2.10', ...headers },
    })
    req.end(body && JSON.stringify(body))
    const [res] = await once(req, 'response')
    const chunks = []
    for await (const chunk of res) chunks.push(chunk)
    const bytes = Buffer.concat(chunks)
    const data = (res.headers['content-encoding'] === 'gzip' ? gunzipSync(bytes) : bytes).toString()
    return { status: res.statusCode, headers: res.headers, data }
  }
  async function api(action, body) {
    const headers = { origin, 'x-studio': '1', 'content-type': 'application/json' }
    if (cookie) headers.cookie = cookie
    const response = await proxy('/studio/api/' + action, headers, body)
    assert.equal(response.status, 200, action)
    if (response.headers['set-cookie']) cookie = response.headers['set-cookie'][0].split(';')[0]
    return JSON.parse(response.data)
  }
  async function run(action, body, state) {
    let job = await api(action, { ...body, requestId: randomUUID() })
    for (let i = 0; job.state === 'working' && i < 10; i++) job = await api('job?id=' + job.id)
    assert.equal(job.state, state, job.message)
    return job
  }
  await api('signup', { username: 'ari', password: randomUUID() })
  const { id } = await run('prepare', { url: 'https://layout.example' }, 'ready')
  const { project } = await run('import', { sourceId: id, text: 'Ari\nDesigner' }, 'done')
  const draft = new URL((await api('play', { id })).url)
  project.layers = {
    a0123456789ab: {
      add: { after: 'e1', tag: 'a' },
      hidden: true,
      text: 'Private replacement',
      href: 'https://example.org/private-asset',
    },
  }
  const site = await api('publish', { slug: 'ari', version: null, project })
  assert.equal(site.url, 'https://ari.' + domain)
  const [shell, ...peers] = await Promise.all(
    Array.from({ length: 12 }, (_, i) => proxy(site.url, i ? { 'accept-encoding': 'gzip' } : {})),
  )
  assert.equal(shell.status, 200)
  for (const peer of peers) {
    assert.equal(peer.headers['content-encoding'], 'gzip')
    assert.equal(peer.data, shell.data)
    assert.equal(peer.headers['content-security-policy'], shell.headers['content-security-policy'])
  }
  assert.doesNotMatch(shell.data, /Private replacement|private-asset/)
  assert.equal((await api('me')).site.project.layers.a0123456789ab.text, 'Private replacement')
  const playback = (response) => new URL(response.data.match(/"url":"(https:\/\/play-[^"]+)"/)[1])
  const live = playback(shell)
  assert.notEqual(live.host, draft.host)
  assert.ok(shell.headers['content-security-policy'].includes('frame-src ' + live.origin + ';'))
  assert.equal((await proxy(site.url + '/studio/api/me')).status, 404)
  const iframe = { 'sec-fetch-dest': 'iframe' }
  const internal = { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'script' }
  for (const [url, parent] of [
    [draft, origin],
    [live, site.url],
  ]) {
    assert.match(url.origin, /^https:\/\/play-[a-f0-9-]{36}\.sites\.example\.com$/)
    const frame = await proxy(url, iframe)
    assert.equal(frame.status, 200)
    assert.match(frame.data, /<h1>Source<\/h1>/)
    assert.ok(frame.headers['content-security-policy'].includes('frame-ancestors ' + parent + ';'))
    assert.equal(frame.headers['set-cookie'], undefined)
    assert.equal((await proxy(url, { ...internal, 'sec-fetch-dest': 'document' })).status, 403)
    assert.equal((await proxy(url.origin, iframe)).status, 403)
    assert.equal((await proxy(url.origin + '/scene.js', internal)).status, 200)
    assert.equal((await proxy(url.origin + '/studio/api/me', internal)).status, 404)
  }
  // Simulate playback expiry while the visitor shell is still cached.
  closePortfolios(join(directory, 'playback') + sep)
  assert.equal((await proxy(live, iframe)).status, 404)
  const refreshed = await proxy(site.url)
  const reopened = playback(refreshed)
  assert.notEqual(reopened.host, live.host)
  assert.ok(refreshed.headers['content-security-policy'].includes('frame-src ' + reopened.origin + ';'))
  assert.equal((await proxy(reopened, iframe)).status, 200)
  project.fields.headline = 'New work'
  const update = await api('publish', { slug: site.slug, project, version: site.version })
  assert.equal((await proxy(reopened, iframe)).status, 404)
  const edited = await proxy(site.url, { 'accept-encoding': 'gzip' })
  assert.match(edited.data, /<title>Ari \| New work<\/title>/)
  assert.doesNotMatch(edited.data, /Private replacement|private-asset/)
  const latest = playback(edited)
  assert.notEqual(latest.host, reopened.host)
  assert.equal((await proxy(latest, iframe)).status, 200)
  await api('unpublish', { version: update.version })
  const removed = await proxy(site.url)
  assert.equal(removed.status, 404)
  assert.match(removed.data, /This portfolio is unavailable/)
  assert.doesNotMatch(removed.data, /Private replacement|Ari|Designer/)
  assert.equal((await proxy(latest, iframe)).status, 404)
})
