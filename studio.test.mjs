import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createStudio } from './studio.mjs'
import { VerificationError } from './clone-analysis.mjs'
import { createQueue } from './queue.mjs'
import { preset } from './portfolio/model.mjs'

const url = 'https://portfolio.example/'
const design = {
  host: 'portfolio.example',
  theme: preset(3),
  elements: [
    {
      id: 'e1',
      kind: 'text',
      tag: 'strong',
      section: 'header',
      text: 'Source name',
      x: 24,
      y: 30,
      w: 240,
      h: 35,
      size: 18,
    },
    {
      id: 'e2',
      kind: 'text',
      tag: 'h1',
      section: 'hero',
      text: 'Source title',
      x: 24,
      y: 150,
      w: 700,
      h: 100,
      size: 88,
    },
  ],
  preview: Buffer.from([255, 216, 255, 217]),
}

// Keep both capture and AI behind their normal queue boundaries, with no network calls.
async function mapper({ text, elements }) {
  const [name, headline] = text.split('\n')
  const title = elements.find((element) => element.tag === 'h1')
  return {
    fields: { name, headline },
    bindings: { [elements[0].id]: 'name', [title.id]: 'headline' },
  }
}

function client(request) {
  async function finish(id) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const job = await request('job?id=' + id)
      if (job.state !== 'working') return job
      await delay(10)
    }
    assert.fail('Mock job did not finish')
  }
  async function run(action, body, state) {
    const input = { requestId: randomUUID(), ...body }
    const job = await request(action, input)
    assert.equal(job.id, input.requestId)
    const result = await finish(job.id)
    assert.equal(result.state, state, result.message)
    return result
  }
  async function generate(template, text) {
    const source = await run('prepare', { template }, 'ready')
    assert.equal(source.template, template)
    const job = await run('import', { text, sourceId: source.id }, 'done')
    assert.equal(job.template, template)
    assert.equal(job.project.generation, source.id)
    assert.deepEqual(job.project.theme, preset(template))
    assert.equal(job.project.layout, undefined)
    return job.project
  }
  return { request, finish, run, generate }
}

async function studio(t, { read = async () => design, match = mapper } = {}) {
  let handle
  const server = createServer((req, res) => handle(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    handle?.close()
  })
  handle = createStudio({ origin, directory: ':memory:', read, mapper: match })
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
      if (Array.isArray(status)) assert.ok(status.includes(response.status), action + ' ' + response.status)
      else assert.equal(response.status, status, action)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      return response.json()
    }
    return { owner: me.owner, ...client(request) }
  }
  return { origin, api, account, drain: handle.drain }
}

test('shutdown leaves a poll window for a recently completed match', async (t) => {
  const { account, drain } = await studio(t)
  const owner = await account()
  await owner.generate(3, 'Ari\nDesigner')
  assert.equal(await drain(), true)
  assert.equal((await owner.request('me')).remaining, 9)
})

test('oversized chunked requests get a readable 413 without closing Studio', async (t) => {
  const { origin, api } = await studio(t)
  const session = await fetch(api + 'me', { headers: { 'x-studio': '1' } })
  const cookie = session.headers.get('set-cookie').split(';')[0]
  await session.text()
  const req = request(api + 'prepare', {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json', 'x-studio': '1' },
  })
  const reply = once(req, 'response')
  req.write('{"url":"')
  req.end('x'.repeat(20000) + '"}')
  const [res] = await reply
  assert.equal(res.statusCode, 413)
  let text = ''
  for await (const chunk of res) text += chunk
  assert.match(JSON.parse(text).error, /too large/)
})

test('parallel template publishes protect the address and reject stale edits', async (t) => {
  const { account } = await studio(t)
  const owners = await Promise.all([account(), account()])
  const projects = await Promise.all(
    owners.map((owner, i) => owner.generate(3, 'Person ' + i + '\nDesigner')),
  )
  const publish = (owner, project, version) =>
    owner.request('publish', { slug: 'shared', version, project }, [200, 409])
  const claims = await Promise.all(owners.map((owner, i) => publish(owner, projects[i], null)))
  const winner = claims.findIndex((claim) => claim.version)
  assert.ok(winner >= 0)
  assert.match(claims[1 - winner].error, /address is taken/)
  const project = projects[winner]
  const version = claims[winner].version
  const edits = await Promise.all(
    ['Painter', 'Writer'].map((headline) =>
      publish(owners[winner], { ...project, fields: { ...project.fields, headline } }, version),
    ),
  )
  assert.equal(edits.filter((edit) => edit.version).length, 1)
  assert.match(edits.find((edit) => edit.error).error, /Another tab/)
  const response = await fetch(claims[winner].url)
  assert.equal(response.headers.get('etag'), '"' + edits.find((edit) => edit.version).version + '"')
  assert.ok((await response.text()).includes(edits[0].version ? 'Painter' : 'Writer'))
})

test('reports actionable playback failures and successful rechecks without charging for verification', async (t) => {
  let attempts = 0
  const { account } = await studio(t, {
    read: async () => {
      if (!attempts++) throw new VerificationError('scene')
      return { ...design, review: true }
    },
  })
  const user = await account()
  const failed = await user.run('prepare', { url }, 'failed')
  assert.match(failed.message, /scene could not load/)
  assert.match(failed.message, /No credit used/)
  const checked = await user.run('prepare', { url }, 'ready')
  assert.equal(checked.review, true)
  assert.equal((await user.request('me')).remaining, 10)
})

test('a stale local-AI tab cannot send résumé text to a newly configured OpenAI provider', async (t) => {
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'synthetic-server-token'
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  })
  const { account } = await studio(t, { match: null })
  const client = await account()
  const me = await client.request('me')
  assert.equal(me.ai, 'openai')
  assert.doesNotMatch(JSON.stringify(me), /synthetic-server-token/)
  const { id } = await client.run('prepare', { template: 0 }, 'ready')
  for (const provider of ['ollama', undefined]) {
    const result = await client.request(
      'import',
      {
        requestId: randomUUID(),
        text: 'Example Person',
        sourceId: id,
        provider,
      },
      409,
    )
    assert.match(result.error, /provider changed/)
  }
  assert.equal((await client.request('me')).remaining, 10)
})

test('50 users share one capture while their queued matches, jobs and credits stay private', async (t) => {
  const capture = Promise.withResolvers()
  const matching = Promise.withResolvers()
  let reads = 0,
    calls = 0,
    active = 0,
    peak = 0
  const { account } = await studio(t, {
    async read(address) {
      assert.equal(address, url)
      reads++
      await capture.promise
      return design
    },
    async match(input) {
      calls++
      peak = Math.max(peak, ++active)
      try {
        await matching.promise
        return await mapper(input)
      } finally {
        active--
      }
    },
  })
  const users = await Promise.all(Array.from({ length: 50 }, account))
  assert.equal(new Set(users.map((u) => u.owner)).size, 50)
  const sources = users.map(() => ({ url, requestId: randomUUID() }))
  const inputs = sources.map(({ requestId }) => ({
    sourceId: requestId,
    text: randomUUID() + '\nDesigner',
    requestId: randomUUID(),
  }))
  const [alice, bob] = users
  try {
    const started = await Promise.all(users.map((u, i) => u.request('prepare', sources[i])))
    assert.ok(started.every((job) => job.state === 'working' && job.stage === 'prepare'))
    assert.equal(reads, 1)
    assert.equal(calls, 0)
    assert.equal((await alice.request('prepare', sources[0])).id, sources[0].requestId)
    await alice.request('prepare', sources[1], 409)
    await bob.request('job?id=' + sources[0].requestId, undefined, 404)
  } finally {
    capture.resolve()
  }
  await Promise.all(
    users.map(async (user, i) => {
      const ready = await user.finish(sources[i].requestId)
      assert.equal(ready.state, 'ready')
      assert.equal(ready.host, design.host)
      assert.equal(ready.count, design.elements.length)
      assert.equal(ready.preview, 'data:image/jpeg;base64,' + design.preview.toString('base64'))
      assert.equal(ready.elements, undefined)
    }),
  )
  assert.equal((await alice.request('me')).remaining, 10)
  await bob.request('import', inputs[0], 409)
  try {
    const started = await Promise.all(users.map((u, i) => u.request('import', inputs[i])))
    assert.ok(started.every((job) => job.state === 'working' && job.stage === 'match'))
    assert.equal((await alice.request('me')).job, inputs[0].requestId)
    assert.equal((await alice.request('import', inputs[0])).id, inputs[0].requestId)
    await alice.request('import', { ...inputs[0], requestId: randomUUID() }, 409)
    await alice.request('prepare', { url, requestId: randomUUID() }, 409)
    await bob.request('job?id=' + inputs[0].requestId, undefined, 404)
    assert.equal(calls, 3)
  } finally {
    matching.resolve()
  }
  await Promise.all(
    users.map(async (user, i) => {
      const job = await user.finish(inputs[i].requestId)
      assert.equal(job.state, 'done')
      assert.equal(job.remaining, 9)
      assert.equal(job.project.generation, sources[i].requestId)
      assert.deepEqual(job.project.theme, design.theme)
      assert.deepEqual(job.project.fields, { name: inputs[i].text.split('\n')[0], headline: 'Designer' })
      assert.deepEqual(
        job.project.layout.map(({ id, field, y }) => [id, field, y]),
        [
          ['e1', 'name', 30],
          ['e2', 'headline', 150],
        ],
      )
      assert.doesNotMatch(JSON.stringify(job), /Source name|Source title|data:image/)
      assert.equal(JSON.stringify(job).includes(inputs[(i + 1) % users.length].text.split('\n')[0]), false)
    }),
  )
  assert.equal(peak, 3)
  assert.equal(calls, users.length)
  assert.equal((await alice.request('import', inputs[0])).remaining, 9)
  assert.equal(calls, users.length)
  const cached = await alice.run('prepare', { url }, 'ready')
  await alice.request('import', inputs[0], 409)
  const again = await alice.run('import', { sourceId: cached.id, text: 'Different résumé\nWriter' }, 'done')
  assert.equal(again.project.fields.name, 'Different résumé')
  assert.equal(again.remaining, 8)
  await alice.request('prepare', sources[0], 409)
  assert.equal((await alice.request('me')).remaining, 8)
  assert.equal((await bob.request('me')).remaining, 9)
  assert.equal(reads, 1)
})

test('failed or incomplete sources and failed AI matches use no credit and can be retried', async (t) => {
  let reads = 0,
    calls = 0
  const { account } = await studio(t, {
    async read() {
      if (++reads === 1) throw Error('private upstream details')
      return reads === 2 ? { ...design, preview: null } : design
    },
    async match(input) {
      if (++calls === 1) throw Error('private model details')
      if (calls === 2) return { fields: { name: 'Alex' }, bindings: {} }
      return mapper(input)
    },
  })
  const { request, run } = await account()
  const text = 'Alex Lane\nProduct Designer'
  for (const body of [{}, { url, template: 0 }, { file: '../invalid.zip' }, { template: -1 }]) {
    await request('prepare', { ...body, requestId: randomUUID() }, 400)
  }
  assert.equal(reads, 0)
  for (let i = 0; i < 2; i++) {
    const failure = await run('prepare', { url }, 'failed')
    assert.doesNotMatch(failure.message, /private upstream details/)
    await request('import', { sourceId: failure.id, text, requestId: randomUUID() }, 409)
  }
  const { id: sourceId } = await run('prepare', { url }, 'ready')
  assert.equal(reads, 3)
  for (const bad of ['   ', 'x'.repeat(9001)]) {
    await request('import', { sourceId, text: bad, requestId: randomUUID() }, 400)
  }
  assert.equal(calls, 0)
  for (let i = 0; i < 2; i++) {
    const failure = await run('import', { sourceId, text }, 'failed')
    assert.doesNotMatch(failure.message, /private model details/)
    assert.equal(failure.project, undefined)
    assert.equal((await request('me')).remaining, 10)
  }
  const done = await run('import', { sourceId, text }, 'done')
  assert.equal(done.remaining, 9)
  assert.equal(calls, 3)
})

test('AI questions are bound to the original résumé, owner and round until answers complete the draft', async (t) => {
  const questions = [
    { field: 'name', question: 'What display name should be shown?' },
    { field: 'profile', question: 'Any public profile to link?' },
  ]
  const calls = []
  const { account } = await studio(t, {
    async match(input) {
      calls.push(input)
      if (!input.final) return { questions }
      return mapper({ ...input, text: input.answers[0].answer + '\n' + input.text })
    },
  })
  const [alice, bob] = await Promise.all([account(), account()])
  const text = 'Product Designer'
  const { id: sourceId } = await alice.run('prepare', { template: 0 }, 'ready')
  const initial = { sourceId, text, requestId: randomUUID() }
  const interview = await alice.run('import', initial, 'questions')
  assert.equal(interview.round, 1)
  assert.deepEqual(interview.questions, questions)
  assert.deepEqual((await alice.request('import', initial)).questions, questions)
  assert.equal((await alice.request('me')).remaining, 10)
  const answer = {
    sourceId,
    text,
    round: interview.round,
    answers: ['Alex Lane', ''],
    requestId: randomUUID(),
  }
  await bob.request('job?id=' + interview.id, undefined, 404)
  await bob.request('import', answer, 409)
  await alice.request('import', { ...answer, answers: ['', ''] }, 400)
  await alice.request('import', { ...answer, answers: ['Alex Lane'] }, 400)
  await alice.request('import', { ...answer, round: 0 }, 409)
  await alice.request('import', { ...answer, text: 'Changed' }, 409)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].final, false)
  assert.deepEqual(calls[0].answers, [])
  const done = await alice.run('import', answer, 'done')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].final, true)
  assert.deepEqual(calls[1].questions, questions)
  assert.deepEqual(
    calls[1].answers,
    questions.map(({ question }, i) => ({ question, answer: answer.answers[i] })),
  )
  assert.deepEqual(done.project.fields, { name: answer.answers[0], headline: text })
  assert.equal(done.project.generation, sourceId)
  assert.equal(done.remaining, 9)
  assert.deepEqual(await alice.request('import', answer), done)
  assert.equal((await alice.request('me')).remaining, 9)
  assert.equal((await bob.request('me')).remaining, 10)
})

for (const [scenario, answers, extra] of [
  ['skipped', ['', '', ''], {}],
  [
    'answered',
    [' https://example.org/ari ', '', ' ari@example.org '],
    { profile: 'https://example.org/ari', email: 'ari@example.org' },
  ],
]) {
  test(
    'three optional questions can be ' + scenario + ' without another AI call or double charge',
    async (t) => {
      const questions = [
        { field: 'profile', question: 'Which public profile should I link?' },
        { field: 'skills', question: 'Which skills would you like to highlight?' },
        { field: 'email', question: 'Which public email should I display?' },
      ]
      const fields = { name: 'Ari Moss', headline: 'Designer', bio: 'I design apps.' }
      let calls = 0
      const { account } = await studio(t, {
        async match() {
          if (++calls > 1) throw Error('A complete AI mapping already exists.')
          return { fields: { ...fields }, bindings: { e1: 'name', e2: 'headline' }, questions }
        },
      })
      const [alice, bob] = await Promise.all([account(), account()])
      const { id: sourceId } = await alice.run('prepare', { url }, 'ready')
      await bob.run('prepare', { url }, 'ready')
      const text = 'Ari Moss\nDesigner\nI design apps.'
      const interview = await alice.run('import', { sourceId, text }, 'questions')
      assert.deepEqual(interview.questions, questions)
      assert.equal(interview.project, undefined)
      const input = { sourceId, text, answers, round: interview.round, requestId: randomUUID() }
      await bob.request('import', input, 409)
      await alice.request('import', { ...input, text: 'Changed' }, 409)
      await alice.request('import', { ...input, round: 0 }, 409)
      assert.equal((await alice.request('me')).remaining, 10)

      const done = await alice.run('import', input, 'done')
      assert.deepEqual(done.project.fields, { ...fields, ...extra })
      assert.deepEqual(
        done.project.layout.map(({ id, field }) => [id, field]),
        [
          ['e1', 'name'],
          ['e2', 'headline'],
        ],
      )
      assert.equal(done.project.generation, sourceId)
      assert.equal(done.remaining, 9)
      assert.deepEqual(await alice.request('import', input), done)
      await bob.request('job?id=' + done.id, undefined, 404)
      assert.equal((await alice.request('me')).remaining, 9)
      assert.equal((await bob.request('me')).remaining, 10)
      assert.equal(calls, 1)
    },
  )
}

test('each completed generation costs one monthly credit and editing and publishing stay available at zero', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2030, 0, 31) })
  const { account } = await studio(t)
  const { request, run } = await account()
  const text = 'Alex Lane\nProduct Designer'
  let project
  for (let i = 1; i <= 10; i++) {
    const source = await run('prepare', { template: i - 1 }, 'ready')
    assert.equal((await request('me')).remaining, 11 - i)
    const input = { sourceId: source.id, text, requestId: randomUUID() }
    const job = await run('import', input, 'done')
    assert.equal(job.remaining, 10 - i)
    assert.equal((await request('import', input)).remaining, 10 - i)
    assert.equal(job.project.generation, source.id)
    project = job.project
  }
  await request('prepare', { url, requestId: randomUUID() }, 429)
  await request('prepare', { template: 1, requestId: randomUUID() }, 429)
  project.fields.headline = 'Edited after generation'
  await request('publish', { slug: 'alex', version: null, project })
  const me = await request('me')
  assert.equal(me.remaining, 0)
  assert.equal(me.site.project.fields.headline, project.fields.headline)
  t.mock.timers.tick(86_400_000)
  assert.equal((await request('me')).remaining, 10)
  const next = await run('prepare', { url }, 'ready')
  assert.equal((await run('import', { sourceId: next.id, text }, 'done')).remaining, 9)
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
  const missing = await alice.request('publish', input, 409)
  assert.match(missing.error, /Generate/)
  const unearned = await alice.run('prepare', { template: 3 }, 'ready')
  input.project.generation = unearned.id
  await alice.request('publish', input, 409)
  assert.equal((await alice.request('me')).site, null)
  const generated = await alice.generate(3, 'A & B\nOriginal headline')
  input.project = { ...generated, fields }
  await bob.request('publish', input, 409)
  const published = await alice.request('publish', input)
  assert.equal(published.url, origin + '/p/my-folio')
  const bobProject = await bob.generate(3, 'Bob\nWriter')
  await bob.request('publish', { ...input, project: bobProject }, 409)
  await bob.request('unpublish', { version: published.version }, 409)
  assert.equal((await bob.request('me')).site, null)
  const other = await bob.request('publish', { ...input, slug: 'other-site', project: bobProject })
  const page = await fetch(published.url)
  assert.equal(page.status, 200)
  const html = await page.text()
  assert.match(html, /A &amp; B/)
  assert.match(html, /&lt;script&gt;example\(\)&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<script>|Unpublished raw input/)
  assert.equal(html.includes(generated.generation), false)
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
  assert.equal((await alice.request('me')).remaining, 9)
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
  const handle = createStudio({ origin, domain: 'sites.example.com', directory: ':memory:', mapper })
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
  const user = client(async (action, body, status = 200) => {
    const response = await proxy('/studio/api/' + action, body)
    assert.equal(response.status, status, action)
    return JSON.parse(response.data)
  })
  await user.request('publish', publish, 409)
  await user.request('prepare', { file: 'saved.zip', requestId: randomUUID() }, 400)
  publish.project = await user.generate(0, 'Reader\nHello')
  const result = await proxy('/studio/api/publish', publish)
  assert.equal(result.status, 200)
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
  const app = await proxy('/studio/app.mjs')
  assert.equal(app.status, 200)
  assert.doesNotMatch(app.data, /sourceMappingURL|OPENAI_API_KEY|api\.openai\.com|scrypt/)
})
