// Local release check. The client cannot target a remote server. Use the real
// HTTP, account, storage and playback paths with synthetic captures and matches.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { Agent, createServer, request } from 'node:http'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { strToU8, zipSync } from 'fflate'

const origin = 'https://studio.example.org'
const domain = 'sites.example.org'
const users = Number(process.argv[2] || 100)
assert.ok(Number.isInteger(users) && users >= 1 && users <= 100, 'Choose 1 to 100 users.')
const work = join(import.meta.dirname, 'work')

async function serve(directory) {
  const { createStudio } = await import('./studio.mjs')
  const folder = join(directory, 'playback')
  await mkdir(folder)
  const lag = monitorEventLoopDelay({ resolution: 10 })
  lag.enable()
  let captures = 0,
    matches = 0,
    requests = 0
  const studio = createStudio({
    directory,
    origin,
    domain,
    async read(url) {
      captures++
      await delay(12)
      const host = new URL(url).hostname
      const zip = zipSync({
        'public/__capture/page-1.html': strToU8(
          '<!doctype html><html><head></head><body><h1>Title</h1><p>' + host + '</p></body></html>',
        ),
        'public/media.bin': new Uint8Array(64 * 1024),
      })
      const archive = createHash('sha256').update(zip).digest('hex')
      await writeFile(join(folder, archive + '.zip'), zip)
      return {
        archive,
        host,
        preview: Buffer.alloc(8192),
        elements: [
          { id: 'e1', kind: 'text', tag: 'h1', text: 'Title', selector: 'body>h1:nth-of-type(1)' },
          { id: 'e2', kind: 'text', tag: 'p', text: host, selector: 'body>p:nth-of-type(1)' },
        ],
      }
    },
    async mapper({ text }) {
      matches++
      await delay(18)
      return {
        fields: { name: text, headline: 'Design and development' },
        bindings: { e1: 'headline', e2: 'name' },
      }
    },
  })
  await studio.warm()
  lag.reset()
  const server = createServer((req, res) => {
    requests++
    return studio(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  process.send({ port: server.address().port })
  await once(process, 'message')
  await new Promise((resolve) => server.close(resolve))
  await studio.drain()
  studio.close()
  lag.disable()
  process.send({
    captures,
    matches,
    requests,
    peakRSSMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
    eventLoopP99ms: Math.round(lag.percentile(99) / 1e6),
    eventLoopMaxMs: Math.round(lag.max / 1e6),
  })
  process.disconnect()
}

async function exercise(port, agent) {
  let total = 0
  const clients = Array.from({ length: users }, (_, i) => ({
    slug: 'designer' + i,
    ip: '192.0.2.' + (i + 1),
    name: 'Designer ' + i,
  }))
  const large = process.argv[3] === '--large-images'
  const photo = () =>
    'data:image/jpeg;base64,/9j/' + randomBytes((large ? 320 : 48) * 1024).toString('base64')
  const images = large ? { photo1: photo(), photo2: photo(), portrait: photo() } : { photo1: photo() }
  async function send(url, headers = {}, body, status = 200) {
    total++
    const { host, pathname, search } = new URL(url, origin)
    const req = request({
      host: '127.0.0.1',
      port,
      agent,
      path: pathname + search,
      method: body ? 'POST' : 'GET',
      headers: { host, ...headers },
      signal: AbortSignal.timeout(90000),
    })
    const response = once(req, 'response')
    req.end(body ? JSON.stringify(body) : undefined)
    const [res] = await response
    const chunks = []
    for await (const chunk of res) chunks.push(chunk)
    assert.equal(res.statusCode, status, pathname + ' returned ' + res.statusCode + ' instead of ' + status)
    return { headers: res.headers, bytes: Buffer.concat(chunks) }
  }
  async function api(c, action, body) {
    const headers = { 'x-real-ip': c.ip, origin, 'x-studio': '1', 'content-type': 'application/json' }
    if (c.cookie) headers.cookie = c.cookie
    const response = await send('/studio/api/' + action, headers, body)
    if (response.headers['set-cookie']) c.cookie = response.headers['set-cookie'][0].split(';')[0]
    return JSON.parse(response.bytes)
  }
  async function job(c, action, body, state) {
    let result = await api(c, action, { ...body, requestId: randomUUID() })
    const start = performance.now()
    while (result.state === 'working' && performance.now() - start < 30000) {
      await delay(100)
      result = await api(c, 'job?id=' + result.id)
    }
    assert.equal(result.state, state, result.message || action)
    return result
  }
  async function phase(name, fn, rounds = 1) {
    const times = []
    const start = performance.now()
    for (let i = 0; i < rounds; i++) {
      const results = await Promise.allSettled(
        clients.map(async (c) => {
          const begin = performance.now()
          await fn(c)
          times.push(performance.now() - begin)
        }),
      )
      const failures = results.filter((item) => item.status === 'rejected')
      if (failures.length)
        throw Error(
          name + ' failed for ' + failures.length + '/' + users + ' users. ' + failures[0].reason.message,
        )
    }
    times.sort((a, b) => a - b)
    const elapsed = performance.now() - start
    const percentile = (q) => Math.round(times[Math.ceil(q * times.length) - 1])
    console.log(
      name.padEnd(21),
      'n',
      times.length,
      'p50',
      percentile(0.5),
      'p95',
      percentile(0.95),
      'max',
      percentile(1),
      'ms',
      Math.round((times.length * 1000) / elapsed),
      '/s',
    )
  }
  console.log(users + ' concurrent owners. Local HTTP and SQLite with simulated capture and AI.')
  console.log('Synthetic image payload per owner:', Math.round(JSON.stringify(images).length / 1024), 'KiB')
  await phase('Sign up', async (c) => {
    await api(c, 'signup', { username: c.slug, password: randomUUID() })
    assert.ok(c.cookie)
  })
  await phase('Open Studio', async (c) => {
    const [me, app] = await Promise.all([
      api(c, 'me'),
      send('/studio/app.mjs', { 'accept-encoding': 'gzip' }),
    ])
    assert.equal(me.username, c.slug)
    assert.equal(me.remaining, 10)
    assert.ok(app.bytes.length > 100)
    c.owner = me.owner
  })
  assert.equal(new Set(clients.map((c) => c.owner)).size, users)
  await phase('Prepare', async (c) => {
    const result = await job(c, 'prepare', { url: 'https://' + c.slug + '.example.org/' }, 'ready')
    c.source = result.id
  })
  await phase('Match', async (c) => {
    const result = await job(c, 'import', { sourceId: c.source, text: c.name }, 'done')
    assert.equal(result.remaining, 9)
    assert.equal(result.project.fields.name, c.name)
    c.project = result.project
    Object.assign(c.project.fields, images)
  })
  const iframeHeaders = { 'sec-fetch-dest': 'iframe' }
  async function frame(c, url) {
    const { bytes } = await send(url, iframeHeaders)
    assert.ok(bytes.includes('<p>' + c.slug + '.example.org</p>'))
  }
  await phase('Editor playback', async (c) => {
    c.draft = (await api(c, 'play', { id: c.project.generation })).url
    await frame(c, c.draft)
  })
  await phase('Publish', async (c) => {
    c.site = await api(c, 'publish', { slug: c.slug, version: null, project: c.project })
    assert.equal(c.site.url, 'https://' + c.slug + '.' + domain)
  })
  await phase('Visitor shell + frame', async (c) => {
    const shell = await send(c.site.url)
    assert.ok(shell.bytes.includes('<main>' + c.name + '</main>'))
    c.live = JSON.parse(shell.bytes.toString().match(/"url":("https:\/\/play-[^"]+")/)[1])
    assert.notEqual(c.live, c.draft)
    await frame(c, c.live)
  })
  assert.equal(new Set(clients.flatMap((c) => [c.live, c.draft])).size, users * 2)
  await phase(
    'Repeated gzip visits',
    async (c) => {
      const { headers, bytes } = await send(c.site.url, { 'accept-encoding': 'gzip' })
      assert.equal(headers['content-encoding'], 'gzip')
      assert.ok(bytes.length > 1000)
      assert.ok(headers['content-security-policy'].includes(new URL(c.live).origin))
    },
    5,
  )
  await phase('Reopen + check', async (c) => {
    const me = await api(c, 'me')
    assert.equal(me.owner, c.owner)
    assert.equal(me.remaining, 9)
    assert.equal(me.site.project.fields.name, c.name)
    for (const [key, value] of Object.entries(images)) assert.ok(me.site.project.fields[key] === value)
    await frame(c, c.draft)
  })
  await phase('Revoke + check', async (c) => {
    await api(c, 'unpublish', { version: c.site.version })
    await send(c.site.url, {}, null, 404)
    await send(c.live, iframeHeaders, null, 404)
  })
  return total
}

if (process.send && process.argv[3] === '--fixture') {
  await serve(process.argv[4])
} else {
  await mkdir(work, { recursive: true })
  const directory = await mkdtemp(join(work, 'studio-load-'))
  // The signup barrier can last longer than the server's 5s keep-alive.
  // Retire idle connections first so the next phase cannot reuse a closing
  // socket. Active requests retain the 90s abort deadline and are never retried.
  const agent = new Agent({ keepAlive: true, timeout: 3000, maxSockets: users * 2 })
  const child = fork(import.meta.filename, [String(users), '--fixture', directory], {
    env: { ...process.env, OPENAI_API_KEY: '', NORMIE_OLLAMA_MODEL: '' },
    execArgv: [],
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  })
  const exited = once(child, 'exit')
  const next = () =>
    Promise.race([
      once(child, 'message').then(([value]) => value),
      exited.then(() => {
        throw Error('Studio exited unexpectedly.')
      }),
    ])
  try {
    const { port } = await next()
    const requests = await exercise(port, agent)
    agent.destroy()
    const report = next()
    child.send('stop')
    const result = await report
    console.log(result)
    assert.equal(result.requests, requests)
    assert.equal(result.captures, users)
    assert.equal(result.matches, users)
    assert.equal((await exited)[0], 0)
  } finally {
    agent.destroy()
    if (child.exitCode === null && !child.signalCode) child.kill()
    await exited
    await rm(directory, { recursive: true, force: true, maxRetries: 4 })
  }
}
