import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createStudio } from './studio.mjs'
import { createQueue } from './queue.mjs'
import { preset } from './portfolio/model.mjs'

const url = 'https://portfolio.example/'
const design = { host: 'portfolio.example', theme: preset(3), hasMotion: false, hasWebGL: false }
const mapper = async (text) => ({ mode: 'local', fields: { name: text } })

async function studio(t, read = async () => design) {
  let handle
  const server = createServer((req, res) => handle(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    handle?.close()
  })
  handle = createStudio({ origin, directory: ':memory:', read, mapper })
  const api = origin + '/studio/api/'
  async function account() {
    const headers = { origin, 'x-studio': '1', 'content-type': 'application/json' }
    const session = await fetch(api + 'me', { headers })
    assert.equal(session.status, 200)
    headers.cookie = session.headers.get('set-cookie').split(';')[0]
    const me = await session.json()
    assert.equal(me.remaining, 10)
    async function request(action, body, status = 200) {
      const options = body ? { method: 'POST', body: JSON.stringify(body) } : {}
      const response = await fetch(api + action, { headers, ...options })
      assert.equal(response.status, status, action)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      return response.json()
    }
    async function finish(id) {
      for (let attempt = 0; attempt < 50; attempt++) {
        const job = await request('job?id=' + id)
        if (job.state !== 'working') return job
        await delay(10)
      }
      assert.fail('Mock import did not finish')
    }
    return { owner: me.owner, request, finish }
  }
  return { origin, api, account }
}

test('50 overlapping imports share the public design but keep identities, jobs and credits separate', async (t) => {
  const gate = Promise.withResolvers()
  let reads = 0
  const { account } = await studio(t, async (address) => {
    assert.equal(address, url)
    reads++
    await gate.promise
    return design
  })
  const users = await Promise.all(Array.from({ length: 50 }, account))
  assert.equal(new Set(users.map((u) => u.owner)).size, 50)
  const inputs = users.map(() => ({ url, text: randomUUID(), requestId: randomUUID() }))
  try {
    const started = await Promise.all(users.map((u, i) => u.request('import', inputs[i])))
    assert.ok(started.every((job) => job.state === 'working'))
    assert.equal(reads, 1)
    const retry = await users[0].request('import', inputs[0])
    assert.equal(retry.id, inputs[0].requestId)
    await users[0].request('import', inputs[1], 409)
    await users[1].request('job?id=' + inputs[0].requestId, undefined, 404)
  } finally {
    gate.resolve()
  }
  await Promise.all(
    users.map(async (user, i) => {
      const job = await user.finish(inputs[i].requestId)
      assert.equal(job.state, 'done')
      assert.equal(job.remaining, 9)
      assert.deepEqual(job.design, design)
      assert.deepEqual(job.fields, { name: inputs[i].text })
      assert.equal(JSON.stringify(job).includes(inputs[(i + 1) % users.length].text), false)
    }),
  )
  const cached = { url, text: 'Different résumé', requestId: randomUUID() }
  await users[0].request('import', cached)
  const again = await users[0].finish(cached.requestId)
  assert.equal(again.fields.name, cached.text)
  assert.equal(again.remaining, 8)
  await users[0].request('import', inputs[0], 409)
  assert.equal((await users[0].request('me')).remaining, 8)
  assert.equal(reads, 1)
})

test('monthly allowance counts successful imports once and leaves local editing available', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2030, 0, 31) })
  let attempts = 0
  const { account } = await studio(t, async () => {
    if (++attempts === 1) throw Error('private upstream details')
    return design
  })
  const { request, finish } = await account()
  await request('import', { url, text: '   ', requestId: randomUUID() }, 400)
  assert.equal(attempts, 0)
  const text = 'Name: Alex Lane\nRole: Product Designer\nSkills: Prototyping'
  const failed = await request('import', { url, text, requestId: randomUUID() })
  const failure = await finish(failed.id)
  assert.equal(failure.state, 'failed')
  assert.doesNotMatch(failure.message, /private upstream details/)
  assert.equal((await request('me')).remaining, 10)
  for (let i = 1; i <= 10; i++) {
    const input = { url, text, requestId: randomUUID() }
    await request('import', input)
    assert.equal((await finish(input.requestId)).remaining, 10 - i)
    assert.equal((await request('import', input)).remaining, 10 - i)
  }
  await request('import', { url, text, requestId: randomUUID() }, 429)
  const local = await request('import', { text: 'A résumé', requestId: randomUUID() })
  assert.equal((await finish(local.id)).remaining, 0)
  t.mock.timers.tick(86_400_000)
  assert.equal((await request('me')).remaining, 10)
  const next = await request('import', { url, text, requestId: randomUUID() })
  assert.equal((await finish(next.id)).remaining, 9)
})

test('publication escapes text, isolates ownership, prevents stale writes and revokes links', async (t) => {
  const { origin, api, account } = await studio(t)
  const [alice, bob] = await Promise.all([account(), account()])
  assert.equal((await fetch(api + 'me')).status, 404)
  const wrongOrigin = await fetch(api + 'publish', {
    method: 'POST',
    headers: { origin: 'https://elsewhere.example', 'x-studio': '1' },
  })
  assert.equal(wrongOrigin.status, 403)
  const fields = {
    name: 'A & B',
    headline: 'I build <script>example()</script>',
    text: 'Unpublished raw input',
  }
  const input = { slug: 'My-Folio', version: null, project: { fields, theme: preset(3) } }
  const published = await alice.request('publish', input)
  assert.equal(published.url, origin + '/p/my-folio')
  await bob.request('publish', input, 409)
  await bob.request('unpublish', { version: published.version }, 409)
  assert.equal((await bob.request('me')).site, null)
  const other = await bob.request('publish', { ...input, slug: 'other-site' })
  const page = await fetch(published.url)
  assert.equal(page.status, 200)
  const html = await page.text()
  assert.match(html, /A &amp; B/)
  assert.match(html, /&lt;script&gt;example\(\)&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<script>|Unpublished raw input/)
  const etag = { 'If-None-Match': page.headers.get('etag') }
  assert.equal((await fetch(published.url, { headers: etag })).status, 304)
  await alice.request('publish', input, 409)
  fields.headline = 'My second draft'
  const updated = await alice.request('publish', { ...input, version: published.version })
  assert.notEqual(updated.version, published.version)
  await alice.request('unpublish', { version: published.version }, 409)
  assert.match(await (await fetch(updated.url, { headers: etag })).text(), /My second draft/)
  await alice.request('unpublish', { version: updated.version })
  assert.equal((await fetch(updated.url)).status, 404)
  assert.equal((await fetch(other.url)).status, 200)
  assert.equal((await alice.request('me')).remaining, 10)
})

test('bounded queue rejects overflow and frees lanes after work errors', async () => {
  const submit = createQueue(2, 2)
  const gate = Promise.withResolvers()
  const started = []
  const tasks = [0, 1, 2, 3].map((id) =>
    submit(async () => {
      started.push(id)
      await gate.promise
      if (id === 0) throw Error('Job failed')
      return id
    }),
  )
  await assert.rejects(
    submit(() => 4),
    /Queue full/,
  )
  assert.deepEqual(started, [0, 1])
  gate.resolve()
  const results = await Promise.allSettled(tasks)
  assert.equal(results[0].reason.message, 'Job failed')
  assert.deepEqual(
    results.slice(1).map((job) => job.value),
    [1, 2, 3],
  )
  assert.deepEqual(started, [0, 1, 2, 3])
  assert.equal(await submit(() => 'ready'), 'ready')
})

test('hosted accounts publish to a wildcard host without exposing the builder or internal files', async (t) => {
  const host = 'editor.example.org'
  const origin = 'https://' + host
  const handle = createStudio({ origin, domain: 'sites.example.com', directory: ':memory:' })
  const server = createServer(handle)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    handle.close()
  })
  let cookie
  async function proxy(path, body, hostname = host) {
    const headers = { host: hostname, origin, 'content-type': 'application/json', 'x-studio': '1' }
    if (cookie && hostname === host) headers.cookie = cookie
    const req = request({
      hostname: '127.0.0.1',
      port: server.address().port,
      path,
      headers,
      method: body ? 'POST' : 'GET',
    })
    req.end(body ? JSON.stringify(body) : undefined)
    const [res] = await once(req, 'response')
    if (res.headers['set-cookie']) cookie = res.headers['set-cookie'][0].split(';')[0]
    let data = ''
    for await (const chunk of res) data += chunk
    return { status: res.statusCode, data, headers: res.headers }
  }
  const publish = {
    slug: 'reader',
    version: null,
    project: { fields: { name: 'Reader', headline: 'Hello' }, theme: preset(0) },
  }
  assert.equal((await proxy('/studio/api/publish', publish)).status, 401)
  assert.equal(
    (await proxy('/studio/api/signup', { username: 'reader', password: randomUUID() })).status,
    200,
  )
  const result = await proxy('/studio/api/publish', publish)
  assert.equal(JSON.parse(result.data).url, 'https://reader.sites.example.com')
  const site = await proxy('/', null, 'reader.sites.example.com')
  assert.match(site.data, /<h1>Hello<\/h1>/)
  assert.ok(site.data.length < 15000)
  assert.match(site.headers['content-security-policy'], /script-src 'sha256-/)
  for (const path of ['/studio/api/me', '/studio/app.mjs', '/studio']) {
    assert.equal((await proxy(path, null, 'reader.sites.example.com')).status, 404)
  }
  for (const path of [
    '/local/history',
    '/server.mjs',
    '/studio/app.mjs.map',
    '/resume.mjs',
    '/studio.sqlite',
    '/.env',
    '/p/reader',
  ]) {
    assert.equal((await proxy(path)).status, 404)
  }
  const client = await proxy('/studio/app.mjs')
  assert.equal(client.status, 200)
  assert.doesNotMatch(client.data, /sourceMappingURL|OPENAI_API_KEY|api\.openai\.com|scrypt/)
})
