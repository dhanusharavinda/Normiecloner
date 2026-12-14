import assert from 'node:assert/strict'
import test from 'node:test'
import { mapResume } from './resume.mjs'

const sample = [
  'Résumé',
  'Anne-Marie O’Shea | Junior Developer',
  'Contact',
  'anne+cv@example.org | +353 85 123 4567',
  'Professional summary',
  'I build accessible apps.',
  'Technical Skills: JavaScript, CSS',
  'Selected projects',
  'Library - I designed the lending UI.',
  'https://example.org/books',
  'Calendar: I prototyped a schedule.',
  'https://example.org/calendar',
  'Experience',
  'Retail assistant | 2021 - 2024',
  'Education: BA Visual Design',
  'References',
  'referee@example.org',
].join('\r\n')

test('local matching recognises projects and sections and keeps omitted fields absent', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'))
  const { mode, fields } = await mapResume(sample)
  assert.equal(mode, 'local')
  assert.deepEqual(fields, {
    name: 'Anne-Marie O’Shea',
    role: 'Junior Developer',
    email: 'anne+cv@example.org',
    bio: 'I build accessible apps.',
    skills: 'JavaScript, CSS',
    section: 'Selected projects',
    title1: 'Library',
    body1: 'I designed the lending UI.',
    link1: 'https://example.org/books',
    title2: 'Calendar',
    body2: 'I prototyped a schedule.',
    link2: 'https://example.org/calendar',
    experience: 'Retail assistant | 2021 - 2024',
    education: 'BA Visual Design',
  })
  assert.deepEqual((await mapResume('')).fields, {})
  assert.deepEqual((await mapResume('Name: Mika\nHeadline: My work')).fields, {
    name: 'Mika',
    headline: 'My work',
  })
  assert.equal(network.mock.callCount(), 0)
})

test('local extraction respects limits and avoids publishing credential-bearing project links', async () => {
  const { fields } = await mapResume(
    [
      'Project 1: Weather',
      'Forecast tracker',
      'https://person:pass@example.org',
      'Project 2: Planning',
      'https://example.org/plan',
      'Skills: ' + 'a'.repeat(800),
    ].join('\n'),
  )
  assert.equal(fields.title1, 'Weather')
  assert.equal(fields.link1, undefined)
  assert.equal(fields.link2, 'https://example.org/plan')
  assert.equal(fields.skills.length, 600)
})

function setKey(t, value) {
  const original = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = value
  t.after(() => {
    if (original === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = original
  })
}

test('optional mapping can only select existing source text, with bounded output and local contact extraction', async (t) => {
  setKey(t, 'fictional-key')
  const network = t.mock.method(globalThis, 'fetch', async () => {
    const selections = [
      { field: 'headline', lines: [1] },
      { field: 'bio', lines: [99] },
      { field: 'skills', lines: ['Invented experience'] },
      { field: 'link1', lines: [0] },
    ]
    return Response.json({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ selections }) }] }],
    })
  })
  const result = await mapResume(
    [
      'Alex Gray',
      'I make maps.',
      'alex@example.org',
      '+353 85 123 4567',
      'https://example.org',
      'Professional references',
      'Kelly Smith',
    ].join('\n'),
    { useAI: true },
  )
  assert.equal(network.mock.callCount(), 1)
  const [url, options] = network.mock.calls[0].arguments
  assert.equal(url, 'https://api.openai.com/v1/responses')
  const body = JSON.parse(options.body)
  assert.equal(body.store, false)
  assert.equal(body.text.format.strict, true)
  assert.ok(body.max_output_tokens <= 640)
  assert.doesNotMatch(options.body, /example\.org|4567|fictional-key|Kelly Smith/)
  assert.equal(result.mode, 'openai')
  assert.deepEqual(result.fields, { name: 'Alex Gray', headline: 'I make maps.', email: 'alex@example.org' })
})

test('missing keys, timeouts, refusals and incomplete responses preserve the local draft', async (t) => {
  setKey(t, '')
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('private data')
  })
  const options = { useAI: true }
  const local = await mapResume(sample)
  const missing = await mapResume(sample, options)
  assert.deepEqual(missing.fields, local.fields)
  assert.equal(network.mock.callCount(), 0)
  process.env.OPENAI_API_KEY = 'fictional-key'
  for (const response of [
    () => {
      throw new DOMException('private data', 'TimeoutError')
    },
    () => new Response('private data', { status: 429 }),
    () => Response.json({ status: 'incomplete' }),
    () =>
      Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] }),
  ]) {
    network.mock.mockImplementation(response)
    const result = await mapResume(sample, options)
    assert.equal(result.mode, 'local')
    assert.deepEqual(result.fields, local.fields)
    assert.doesNotMatch(result.warning, /private data|fictional-key/)
  }
})
