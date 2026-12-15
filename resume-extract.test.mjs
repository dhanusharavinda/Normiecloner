import assert from 'node:assert/strict'
import test from 'node:test'
import { extractResume } from './resume-extract.mjs'

const options = { apiKey: 'fixture-key' }
const text = [
  'Nia Byrne | nia@example.org | +353 123 456 789',
  'Address: private apartment',
  'Product designer',
  'Sky Maps',
  'Built a map.',
  'https://example.org/p/123456789',
  '2020 - 2025',
].join('\n')
const selection = (field, id, quote = '') => ({ field, lines: [id], quote })
const response = (selections) =>
  Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ selections }) }] }],
  })

test('one optional OpenAI call reads résumé evidence only, without receiving a template', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () =>
    response([
      selection('name', 0, 'Nia Byrne'),
      selection('headline', 1),
      selection('role', 1),
      selection('title1', 2),
      selection('body1', 3),
      selection('link1', 4),
    ]),
  )
  const result = await extractResume(text, { ...options, elements: [{ text: 'PRIVATE TEMPLATE' }] })
  assert.deepEqual(result, {
    name: 'Nia Byrne',
    email: 'nia@example.org',
    headline: 'Product designer',
    title1: 'Sky Maps',
    body1: 'Built a map.',
    link1: 'https://example.org/p/123456789',
  })
  assert.equal(request.mock.callCount(), 1)
  const [url, init] = request.mock.calls[0].arguments
  assert.equal(url, 'https://api.openai.com/v1/responses')
  assert.equal(init.redirect, 'error')
  assert.equal(init.headers.Authorization, 'Bearer fixture-key')
  const body = JSON.parse(init.body)
  assert.equal(body.store, false)
  assert.deepEqual(body.text.format.schema.required, ['selections'])
  assert.ok(body.max_output_tokens <= 1000)
  assert.doesNotMatch(
    init.body,
    /PRIVATE TEMPLATE|fixture-key|private apartment|123 456 789|nia@example.org|rewrites|bindings|questions/,
  )
  assert.match(body.input, /2020 - 2025/)
})

test('invented quotes, unsafe links, bogus IDs and missing identity do not block genuine partial results', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    response([
      null,
      selection('name', 0, 'Different person'),
      selection('headline', 100),
      selection('skills', 1, 'designer'),
      selection('title1', 2),
      selection('link1', 3),
      selection('profile', 4),
      selection('alt1', 1),
      selection('email', 0, 'Nia Byrne'),
    ]),
  )
  assert.deepEqual(
    await extractResume(
      text.replace('example.org/p/', 'user:password@example.org/p/').replace('nia@example.org', ''),
      options,
    ),
    { skills: 'designer', title1: 'Sky Maps' },
  )
})

test('a single header address stays local, ambiguous or reference emails are skipped', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => response([selection('name', 0)]))
  assert.deepEqual(await extractResume('Eli Arbor\neli@example.org\nReferences\nref@example.org', options), {
    name: 'Eli Arbor',
    email: 'eli@example.org',
  })
  assert.deepEqual(await extractResume('Eli Arbor\neli@example.org\nother@example.org', options), {
    name: 'Eli Arbor',
  })
  assert.deepEqual(await extractResume('Eli Arbor\nReferences\nref@example.org', options), {
    name: 'Eli Arbor',
  })
  for (const {
    arguments: [, init],
  } of request.mock.calls)
    assert.doesNotMatch(init.body, /@example.org/)
})

test('invalid input or no OpenAI access makes no provider request', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => {})
  for (const raw of [null, ' ', 'a'.repeat(9001), 'row\n'.repeat(161), 'Mobile: 00123456789'])
    await assert.rejects(extractResume(raw, options), { status: 400 })
  await assert.rejects(extractResume(text, { ollamaModel: 'test' }), { status: 503 })
  assert.equal(request.mock.callCount(), 0)
})

test('empty, refused and failed extractions allow manual editing and never leak provider text', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => {})
  for (const [status, send] of [
    [400, () => response([])],
    [503, () => response(null)],
    [503, () => Response.json({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })],
    [
      503,
      () =>
        Response.json({
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'private upstream' }] }],
        }),
    ],
    [
      503,
      () => {
        throw new DOMException('private upstream', 'TimeoutError')
      },
    ],
    [503, () => new Response('private upstream', { status: 401 })],
    [429, () => new Response('private upstream', { status: 429 })],
  ]) {
    request.mock.mockImplementation(send)
    await assert.rejects(extractResume(text, options), (error) => {
      assert.equal(error.status, status)
      assert.match(error.message, /manually/)
      assert.doesNotMatch(error.message, /private upstream|fixture-key|Nia Byrne/)
      return true
    })
  }
})
