import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { DatabaseSync } from 'node:sqlite'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { editions, preset } from './portfolio/model.mjs'
import { createVideos } from './studio-videos.mjs'

async function temporary(t, close) {
  const work = join(import.meta.dirname, 'work')
  await mkdir(work, { recursive: true })
  const directory = await mkdtemp(join(work, 'studio-media-'))
  t.after(async () => {
    await close?.()
    assert.equal(dirname(directory), work)
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  return directory
}

// A small ISO media container with a selectable track handler. We do not
// need a particular browser codec or a transcoder to exercise the media API.
function box(name, data) {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(data.length + 8)
  header.write(name, 4)
  return Buffer.concat([header, data])
}
function mp4(n, type = 'vide') {
  return Buffer.concat([
    box('ftyp', Buffer.from('isom0000isommp42')),
    box('mdat', Buffer.alloc(64, n)),
    box('moov', box('trak', box('mdia', box('hdlr', Buffer.from('00000000' + type))))),
  ])
}

test('storage quota, duplicate handling and expiry preserve published video', async (t) => {
  const directory = await temporary(t)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE sites(owner TEXT PRIMARY KEY, version TEXT, project TEXT)')
  const videos = createVideos(db, directory)
  const owner = 'test',
    generation = randomUUID()
  const send = async (data, type = 'video/mp4', length = data.length) => {
    const req = Readable.from([data])
    req.headers = { 'content-type': type, 'content-length': String(length) }
    return videos.upload(owner, generation, req)
  }
  await assert.rejects(send(mp4(0), 'video/mp4', 20 * 1024 * 1024 + 1), { status: 413 })
  await assert.rejects(send(mp4(0, 'soun')), { status: 400 })
  await assert.rejects(send(Buffer.alloc(50), 'video/webm'), { status: 400 })
  const { id } = await send(mp4(1))
  assert.equal((await send(mp4(1))).id, id)
  for (let n = 2; n <= 16; n++) await send(mp4(n))
  await assert.rejects(send(mp4(17)), { status: 413 })
  const folder = join(directory, 'videos')
  assert.equal((await readdir(folder)).length, 16)
  db.prepare('INSERT INTO sites VALUES (?,?,?)').run(
    owner,
    'first',
    JSON.stringify({ generation, layers: { ntest: { video: id } } }),
  )
  db.exec('UPDATE studio_videos SET used=0')
  for (const name of await readdir(folder)) await utimes(join(folder, name), 1, 1)
  await videos.sweep()
  assert.deepEqual(await readdir(folder), [id])
  db.prepare('UPDATE sites SET project=?').run(JSON.stringify({ generation, reel: id }))
  await videos.sweep()
  assert.deepEqual(await readdir(folder), [id])
  db.exec('DELETE FROM sites')
  await videos.sweep()
  assert.deepEqual(await readdir(folder), [])
})

test('video upload, seeking and publication stay scoped to the owner, clone and published version', async (t) => {
  const { createStudio } = await import('./studio.mjs')
  let studio
  const server = createServer((req, res) => studio(req, res))
  const directory = await temporary(t, async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve))
    studio?.close()
  })
  const zip = zipSync({
    'public/__capture/page-1.html': strToU8(
      '<!doctype html><head></head><body><h1>Title</h1><video></video></body>',
    ),
  })
  const archive = createHash('sha256').update(zip).digest('hex')
  await mkdir(join(directory, 'playback'))
  await writeFile(join(directory, 'playback', archive + '.zip'), zip)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  studio = createStudio({
    origin,
    directory,
    read: async () => ({
      host: 'layout.example',
      archive,
      preview: Buffer.from('test'),
      elements: [{ id: 'e1', kind: 'text', tag: 'h1', text: 'Title', selector: 'body>h1:nth-of-type(1)' }],
    }),
    mapper: async () => ({ fields: { name: 'Mo', headline: 'Designer' }, bindings: { e1: 'headline' } }),
  })
  const api = origin + '/studio/api/'
  async function account() {
    const headers = { 'x-studio': '1', origin }
    const res = await fetch(api + 'me', { headers })
    await res.json()
    headers.cookie = res.headers.get('set-cookie').split(';')[0]
    return async (action, body, status = 200, type = 'application/json') => {
      const response = await fetch(api + action, {
        headers: { ...headers, 'content-type': type },
        method: body ? 'POST' : 'GET',
        body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
      })
      const value = await response.json()
      assert.equal(response.status, status, action + ' ' + (value.error || ''))
      return value
    }
  }
  const owner = await account(),
    other = await account()
  async function clone() {
    async function run(action, body, state) {
      let job = await owner(action, { ...body, requestId: randomUUID() })
      for (let i = 0; i < 20 && job.state === 'working'; i++) job = await owner('job?id=' + job.id)
      assert.equal(job.state, state, job.message)
      return job
    }
    const source = await run('prepare', { url: 'https://layout.example' }, 'ready')
    return (await run('import', { text: 'Mo\nDesigner', sourceId: source.id }, 'done')).project
  }
  const project = await clone()
  const action = 'video?generation=' + project.generation
  await other(action, mp4(1), 404, 'video/mp4')
  await owner(action, mp4(1), 415, 'text/html')
  const draft = new URL((await owner('play', { id: project.generation })).url)
  const { id } = await owner(action, mp4(1), 200, 'video/mp4')
  const { id: unused } = await owner(action, mp4(2), 200, 'video/mp4')
  const { id: hidden } = await owner(action, mp4(3), 200, 'video/mp4')
  assert.match(id, /^[a-f0-9]{32}$/)
  function read(url, key, range, dest = 'video') {
    const headers = { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': dest }
    if (range) headers.range = range
    return fetch(new URL('/__normie-video/' + key, url), { headers })
  }
  const range = await read(draft, id, 'bytes=12-20')
  assert.equal(range.status, 206)
  assert.equal(range.headers.get('content-type'), 'video/mp4')
  assert.equal(range.headers.get('content-range'), 'bytes 12-20/' + mp4(1).length)
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), mp4(1).subarray(12, 21))
  assert.equal((await read(draft, id, 'bytes=300-')).status, 416)
  assert.equal((await read(draft, id, null, 'script')).status, 403)
  assert.equal((await read(draft, unused)).status, 200)
  const second = await clone()
  const secondView = new URL((await owner('play', { id: second.generation })).url)
  assert.equal((await read(secondView, id)).status, 404)
  const layers = { ntest: { video: id }, nother: { video: hidden, hidden: true } }
  await owner('publish', { slug: 'mo-portfolio', version: null, project: { ...second, layers } }, 400)
  const site = await owner('publish', {
    slug: 'mo-portfolio',
    version: null,
    project: { ...project, layers },
  })
  const shell = await (await fetch(site.url)).text()
  assert.ok(!shell.includes(hidden))
  const live = new URL(shell.match(/"url":"(http:\/\/127\.0\.0\.1:[^"]+)"/)[1])
  assert.notEqual(live.origin, draft.origin)
  assert.equal((await read(live, id)).status, 200)
  assert.equal((await read(live, unused)).status, 404)
  assert.equal((await read(live, hidden)).status, 404)
  assert.equal((await read(draft, hidden)).status, 200)
  await owner('unpublish', { version: site.version })
  assert.equal((await read(draft, id)).status, 200)
  assert.equal((await owner('me')).remaining, 8)
})

test('template exports preserve edits, isolate draft videos and revoke published reel URLs', async (t) => {
  const { createStudio } = await import('./studio.mjs')
  let studio
  const server = createServer((req, res) => studio(req, res))
  const directory = await temporary(t, async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve))
    studio?.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const configure = () => {
    studio?.close()
    studio = createStudio({ origin, directory, curatedOnly: true })
  }
  configure()
  const api = origin + '/studio/api/'
  const headers = { origin, 'x-studio': '1', 'content-type': 'application/json' }
  const me = await fetch(api + 'me', { headers })
  assert.equal((await me.json()).curatedOnly, true)
  headers.cookie = me.headers.get('set-cookie').split(';')[0]
  function post(action, body) {
    const video = Buffer.isBuffer(body)
    return fetch(api + action, {
      method: 'POST',
      headers: video ? { ...headers, 'content-type': 'video/mp4' } : headers,
      body: video ? body : JSON.stringify(body),
    })
  }
  async function job(action, input) {
    const response = await post(action, { requestId: randomUUID(), ...input })
    assert.equal(response.status, 200)
    let data = await response.json()
    for (let i = 0; i < 20 && data.state === 'working'; i++)
      data = await (await fetch(api + 'job?id=' + data.id, { headers })).json()
    return data
  }
  for (const request of [{ url: 'https://example.org/' }, { template: 0 }]) {
    const rejected = await post('prepare', { ...request, requestId: randomUUID() })
    assert.equal(rejected.status, 400)
    assert.match((await rejected.json()).error, /portfolio template/i)
  }
  const source = await job('prepare', { template: editions[1] })
  const { project } = await job('import', { manual: true, sourceId: source.id })
  assert.ok(project.generation)
  configure()
  const invalid = { ...project, theme: preset(0) }
  assert.equal((await post('export', { project: invalid })).status, 400)
  assert.equal((await post('publish', { slug: 'films', version: null, project: invalid })).status, 400)
  assert.equal(
    (await post('export', { project: { ...project, layout: [{ field: 'name', id: 'e1' }] } })).status,
    400,
  )
  project.theme = preset(editions[0])
  project.fields.name = 'Ari & Kai'
  project.fields.headline = 'I design <films>'
  project.fields.resume = 'A private note'
  project.fields.photo1 = 'data:image/jpeg;base64,/9j/2Q=='
  project.reelURL = 'https://untrusted.example/reel'
  const video = mp4(7)
  const upload = await post('video?generation=' + project.generation, video)
  assert.equal(upload.status, 200)
  project.reel = (await upload.json()).id
  const draft = origin + '/studio/video/' + project.generation + '/' + project.reel
  assert.equal((await fetch(draft)).status, 404)
  const stream = await fetch(draft, { headers: { ...headers, range: 'bytes=0-9' } })
  assert.equal(stream.status, 206)
  assert.deepEqual(Buffer.from(await stream.arrayBuffer()), video.subarray(0, 10))
  const response = await post('export', { project })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/zip')
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()))
  assert.deepEqual(Object.keys(files), ['index.html', 'reel.mp4'])
  assert.deepEqual(Buffer.from(files['reel.mp4']), video)
  const html = Buffer.from(files['index.html']).toString()
  assert.match(html, /Ari &amp; Kai/)
  assert.match(html, /&lt;films&gt;/)
  assert.match(html, /<script>/)
  assert.ok(html.includes(project.fields.photo1))
  assert.ok(html.includes('src="reel.mp4"'))
  assert.doesNotMatch(html, /A private note|untrusted\.example|\/studio\//)
  assert.ok(!html.includes(project.generation))
  assert.ok(!html.includes(project.reel))
  const profile = await (await fetch(api + 'me', { headers })).json()
  assert.equal(profile.remaining, 9)
  assert.equal(profile.site, null)
  const site = await (await post('publish', { slug: 'films', version: null, project })).json()
  const page = await fetch(site.url)
  const token = site.version.slice(0, 36)
  const live = site.url + '?reel=' + token
  assert.ok((await page.text()).includes('src="?reel=' + token + '"'))
  assert.match(page.headers.get('content-security-policy'), /media-src 'self'/)
  assert.equal((await fetch(live, { headers: { range: 'bytes=900-' } })).status, 416)
  const tail = await fetch(live, { headers: { range: 'bytes=-5' } })
  assert.equal(tail.status, 206)
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()), video.subarray(-5))
  project.templateEdits = { reel: { hidden: true } }
  const revised = await post('publish', { slug: 'films', version: site.version, project })
  assert.equal(revised.status, 200)
  assert.equal((await fetch(live)).status, 404)
  const hidden = await revised.json()
  assert.equal((await fetch(site.url + '?reel=' + hidden.version.slice(0, 36))).status, 404)
  const plain = await post('export', { project })
  assert.deepEqual(Object.keys(unzipSync(new Uint8Array(await plain.arrayBuffer()))), ['index.html'])
})
