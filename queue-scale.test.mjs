import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createFlow } from './portfolio-flow.mjs'
import { createQueue, QueueFullError } from './queue.mjs'
import { preset } from './portfolio/model.mjs'

const workers = [1, 2, 3, 4].includes(Number(process.env.NORMIE_CAPTURE_WORKERS))
  ? Number(process.env.NORMIE_CAPTURE_WORKERS)
  : 1
const owners = Array.from({ length: 100 }, (_, i) => 'applicant' + i)
const address = (owner) => 'https://work.example/?page=' + owner
const capture = (url, preview = Buffer.from('preview')) => ({
  host: 'work.example',
  archive: 'a'.repeat(64),
  elements: [{ id: 'e1', kind: 'text', tag: 'h1', text: url }],
  theme: preset(2),
  preview,
})

function fixture(t, read, mapper) {
  const receipts = new Map()
  const flow = createFlow({
    hosted: true,
    read,
    mapper,
    left: (owner) => 10 - Number(receipts.has(owner)),
    credited: { get: (owner, id) => receipts.get(owner) === id },
    month: () => '2026-01',
    saveClone(owner, id) {
      assert.equal(receipts.has(owner), false)
      receipts.set(owner, id)
    },
  })
  t.after(() => flow.close())
  const prepare = (owner, url = address(owner)) => flow.prepare(owner, { requestId: randomUUID(), url })
  return { flow, prepare, receipts }
}

test('100 distinct captures and concurrent matches keep worker bounds, credit isolation and retry identity', async (t) => {
  const captureGate = Promise.withResolvers()
  const matchGate = Promise.withResolvers()
  let reads = 0,
    calls = 0,
    reading = 0,
    matching = 0,
    maxReads = 0,
    maxMatches = 0
  const { flow, prepare, receipts } = fixture(
    t,
    async (url) => {
      reads++
      maxReads = Math.max(maxReads, ++reading)
      await captureGate.promise
      reading--
      return capture(url)
    },
    async ({ text, elements }) => {
      calls++
      maxMatches = Math.max(maxMatches, ++matching)
      assert.equal(elements[0].text, address(text))
      await matchGate.promise
      matching--
      return { fields: { name: text, headline: 'Writer' }, bindings: { e1: 'name' } }
    },
  )
  const sources = owners.map((owner) => prepare(owner))
  await setImmediate()
  assert.equal(reads, workers)
  assert.equal(sources.at(-1).position, 100 - workers)
  assert.ok(sources.every((job) => job.state === 'working'))
  captureGate.resolve()
  await setImmediate()
  assert.ok(sources.every((job) => job.state === 'ready' && !job.position))
  assert.equal(reads, 100)
  assert.equal(maxReads, workers)

  const inputs = sources.map(({ id }, i) => ({ requestId: randomUUID(), sourceId: id, text: owners[i] }))
  const jobs = owners.map((owner, i) => flow.generate(owner, inputs[i]))
  await setImmediate()
  assert.equal(calls, 3)
  assert.equal(jobs.at(-1).position, 97)
  assert.equal(receipts.size, 0)
  assert.equal(flow.generate(owners[99], inputs[99]), jobs[99])
  matchGate.resolve()
  await setImmediate()
  assert.equal(calls, 100)
  assert.equal(maxMatches, 3)
  for (const [i, owner] of owners.entries()) {
    assert.equal(flow.generate(owner, inputs[i]), jobs[i])
    assert.equal(flow.job(owner).state, 'done')
    assert.equal(jobs[i].position, undefined)
    assert.equal(jobs[i].project.fields.name, owner)
    assert.equal(jobs[i].remaining, 9)
    assert.equal(receipts.get(owner), sources[i].id)
  }
})

test('100 equivalent URLs share one preview encoding and late listeners see current progress', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) })
  let reads = 0
  const gate = Promise.withResolvers()
  const preview = Buffer.from('example')
  const encode = t.mock.method(preview, 'toString')
  const { prepare, flow } = fixture(t, async (url, progress) => {
    reads++
    progress('Measuring the page')
    await gate.promise
    return capture(url, preview)
  })
  const shared = prepare(owners[0], 'https://WORK.example:443')
  await setImmediate()
  const jobs = owners.slice(1).map((owner) => prepare(owner, 'https://work.example/#' + owner))
  await setImmediate()
  assert.ok(jobs.every((job) => job.status === 'Measuring the page'))
  gate.resolve()
  await setImmediate()
  assert.equal(shared.preview, 'data:image/jpeg;base64,ZXhhbXBsZQ==')
  assert.ok(jobs.every((job) => job.state === 'ready' && job.preview === shared.preview))
  prepare('cache-hit', 'https://work.example/')
  await setImmediate()
  assert.equal(reads, 1)
  assert.equal(encode.mock.callCount(), 1)
  t.mock.timers.tick(10 * 60 * 1000)
  prepare('cache-reset', 'https://work.example/')
  await setImmediate()
  assert.equal(reads, 2)
  assert.equal(flow.job(owners[0]), shared)
  t.mock.timers.tick(10 * 60 * 1000)
  assert.equal(flow.job(owners[0]), undefined)
  assert.equal(flow.job('cache-reset').state, 'ready')
})

test('saturated capture and AI queues return specific no-credit errors and admit shared work', async (t) => {
  const readGate = Promise.withResolvers()
  const aiGate = Promise.withResolvers()
  const { prepare, flow, receipts } = fixture(
    t,
    async (url) => {
      await readGate.promise
      return capture(url)
    },
    async ({ text }) => {
      await aiGate.promise
      return { fields: { name: text, headline: 'Creator' }, bindings: { e1: 'name' } }
    },
  )
  const batch = Array.from({ length: 136 }, (_, i) => 'client' + i)
  const sources = batch.map((owner) => prepare(owner))
  await setImmediate()
  const accepted = workers + 128
  assert.equal(sources.filter((s) => s.state === 'working').length, accepted)
  assert.match(sources.at(-1).message, /capture queue is full.*No credit used/)
  const shared = batch.slice(accepted).map((owner) => prepare(owner, address(batch[accepted - 1])))
  await setImmediate()
  assert.ok(shared.every((s) => s.position === 128))
  readGate.resolve()
  await setImmediate()
  const results = batch.map((owner) =>
    flow.generate(owner, {
      sourceId: flow.job(owner).id,
      requestId: randomUUID(),
      text: owner,
    }),
  )
  await setImmediate()
  assert.equal(results.filter((job) => job.state === 'working').length, 131)
  assert.match(results.at(-1).message, /AI matching is busy.*No credit used/)
  aiGate.resolve()
  await flow.drain()
  assert.equal(receipts.size, 131)
  assert.equal(receipts.has(batch.at(-1)), false)
})

test('appending queued jobs only notifies the new listener and preserves FIFO on rejection', async () => {
  const queue = createQueue(1, 2)
  const gate = Promise.withResolvers()
  const first = queue(() => gate.promise)
  const events = []
  const second = queue(
    () => events.push('second'),
    (position) => events.push('second=' + position),
  )
  const third = queue(
    () => events.push('third'),
    (position) => events.push('third=' + position),
  )
  await assert.rejects(
    queue(() => {}),
    QueueFullError,
  )
  assert.deepEqual(events, ['second=1', 'third=2'])
  gate.reject(Error('failed'))
  await assert.rejects(first, /failed/)
  await Promise.all([second, third])
  assert.deepEqual(events, ['second=1', 'third=2', 'third=1', 'second', 'third'])
})
