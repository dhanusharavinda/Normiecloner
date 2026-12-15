import assert from 'node:assert/strict'
import test from 'node:test'
import { templateSource } from './portfolio-source.mjs'
import {
  MatchingError,
  completeMatch,
  normalizeTemplate,
  personalize,
  templateFields,
  validateTemplateMap,
} from './portfolio-ai.mjs'

const credentials = { apiKey: 'fixture-key' }
const elements = [
  { id: 'e1', kind: 'text', tag: 'strong', text: 'Old name', section: 'header' },
  { id: 'e2', kind: 'text', tag: 'h1', text: 'Short hero', section: 'intro', size: 84 },
  { id: 'e3', kind: 'image', tag: 'img', text: 'Portrait', src: 'private-file' },
  { id: 'e4', kind: 'text', tag: 'h3', text: 'First card', group: 10, collection: 2, groupIndex: 1 },
  { id: 'e5', kind: 'image', tag: 'div', group: 10, groupIndex: 1, context: 'First card' },
  { id: 'e6', kind: 'link', tag: 'a', text: 'Explore', href: 'private-destination', group: 10 },
  { id: 'e7', kind: 'text', tag: 'h3', text: 'Next card', group: 11, collection: 2, groupIndex: 2 },
  { id: 'e8', kind: 'text', tag: 'p', text: 'Old client list', selector: 'private-selector' },
  { id: 'e9', kind: 'link', tag: 'a', text: 'Contact', section: 'nav' },
  { id: 'e10', kind: 'text', tag: 'button', text: 'Restart' },
  { id: 'e11', kind: 'image', tag: 'svg', text: 'Decoration' },
  { id: 'e12', kind: 'canvas', tag: 'canvas' },
  { id: 'e13', kind: 'text', tag: 'strong', text: 'OLD NAME', section: 'footer' },
  { id: 'e14', kind: 'text', tag: 'p', text: 'Menu' },
  { id: 'e15', kind: 'link', tag: 'a', text: 'Get in touch', control: true },
]
const bindings = {
  e1: 'name',
  e2: 'headline',
  e3: 'portrait',
  e4: 'title1',
  e5: 'photo1',
  e6: 'link1',
  e7: 'title2',
  e13: 'name',
}
const proposal = {
  bindings: {
    name: 'e1',
    headline: 'e2',
    portrait: 'e3',
    title1: 'e4',
    photo1: 'e5',
    link1: 'e6',
    title2: 'e7',
  },
  repeated: [{ id: 'e13', field: 'name' }],
  omit: ['e8'],
}
function response(data) {
  return Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }],
  })
}

test('native editions use a short writing brief and apply at most two answers without remapping', async (t) => {
  const provider = t.mock.method(globalThis, 'fetch')
  const text = 'Nia Byrne\nCartographer\nCity Walk'
  for (const [index, edition, tone, expected] of [
    [10, 'motion', /showreel/, 'role'],
    [11, 'portrait', /portrait-led/i, 'bio'],
    [12, 'product', /case studies/, 'body1'],
  ]) {
    const design = templateSource(index)
    assert.equal(design.theme.edition, edition)
    assert.equal(new Set(Object.values(design.plan.bindings)).size, 19)
    assert.deepEqual(validateTemplateMap(design.elements, design.plan), design.plan)
    provider.mock.mockImplementation(async () =>
      response({
        selections: ['name', 'headline', 'title1'].map((field, id) => ({ field, lines: [id], quote: '' })),
        rewrites: [],
        questions: {
          optional: [
            { field: 'body2', question: 'What is your second project about?' },
            { field: 'role', question: 'Which photo would you upload?' },
            { field: expected, question: 'What should the introduction say about your contribution?' },
            { field: 'profile', question: 'Which email or profile URL would you like to share?' },
            { field: 'email', question: 'Which contact email should people use?' },
          ],
        },
      }),
    )
    const result = await personalize(
      { text, elements: design.elements, edition: design.theme.edition },
      credentials,
    )
    assert.deepEqual(result.bindings, design.plan.bindings)
    assert.deepEqual(
      result.questions.map((q) => q.field),
      [expected, 'profile'],
    )
    assert.match(result.questions[1].question, /profile URL/)
    assert.doesNotMatch(result.questions[1].question, /email/)
    const final = completeMatch(result, result.questions, ['I made the maps.', ''])
    assert.equal(final.fields[expected], 'I made the maps.')
    assert.equal(final.fields.profile, undefined)
    assert.deepEqual(final.questions, [])
    const payload = JSON.parse(provider.mock.calls.at(-1).arguments[1].body)
    assert.match(payload.instructions, tone)
    assert.deepEqual(Object.keys(JSON.parse(payload.input)), ['applicant', 'final'])
    assert.deepEqual(payload.text.format.schema.required, ['selections', 'questions', 'rewrites'])
    assert.equal(payload.text.format.schema.properties.questions.properties.optional.maxItems, 2)
    assert.ok(payload.max_output_tokens <= 1600)
  }
  assert.equal(provider.mock.callCount(), 3)
})

test('one AI call normalizes a page into reusable fields while preserving decorative layers and controls', async (t) => {
  const provider = t.mock.method(globalThis, 'fetch', async () => response(proposal))
  const result = await normalizeTemplate({ elements, text: 'private-resume' }, credentials)
  assert.deepEqual(result, { bindings, omit: ['e8'] })
  assert.equal(provider.mock.callCount(), 1)
  const [url, options] = provider.mock.calls[0].arguments
  assert.equal(url, 'https://api.openai.com/v1/responses')
  assert.equal(options.headers.Authorization, 'Bearer fixture-key')
  assert.doesNotMatch(options.body, /private-|fixture-key|Decoration|Restart/)
  const payload = JSON.parse(options.body)
  assert.equal(payload.text.format.strict, true)
  assert.equal(payload.store, false)
  assert.ok(payload.max_output_tokens <= 1600)
  const { columns, rows } = JSON.parse(payload.input)
  assert.equal(rows.find(([id]) => id === 'e5')[columns.indexOf('context')], 'First card')
  assert.equal(rows.find(([id]) => id === 'e4')[columns.indexOf('group')], 10)
  const schema = payload.text.format.schema.properties
  for (const field of ['name', 'headline', 'portrait', 'bio', 'skills', 'link1', 'title2'])
    assert.ok(schema.bindings.required.includes(field))
  assert.ok(!schema.omit.items.enum.includes('e3'))
  assert.doesNotMatch(JSON.stringify(result), /Old name|First card|private-/)
})

test('a bulk clear suggestion cannot remove hero headings, calls to action or most page copy', async (t) => {
  const layout = Array.from({ length: 100 }, (_, i) => ({
    id: 'e' + (i + 1),
    tag: 'p',
    text: 'Old entry ' + i,
    kind: 'text',
  }))
  layout[0].tag = 'h1'
  layout[1].tag = 'h2'
  layout[2] = { ...layout[2], kind: 'link', tag: 'a', text: 'SEE THE WORK' }
  layout[3].text = 'Get in touch today'
  const provider = t.mock.method(globalThis, 'fetch', async () =>
    response({
      bindings: { name: 'e5', headline: 'e6', bio: 'e7', skills: 'e8' },
      repeated: [],
      omit: layout.map((slot) => slot.id),
    }),
  )
  const result = await normalizeTemplate({ elements: layout }, credentials)
  const schema = JSON.parse(provider.mock.calls[0].arguments[1].body).text.format.schema.properties
  for (const id of ['e1', 'e2', 'e3', 'e4']) assert.ok(!schema.omit.items.enum.includes(id))
  assert.ok(result.omit.length <= 20 && result.omit.length > 0)
  assert.ok(result.omit.every((id) => Number(id.slice(1)) > 8))
  assert.deepEqual(result.bindings, { e5: 'name', e6: 'headline', e7: 'bio', e8: 'skills' })
  assert.deepEqual(validateTemplateMap(layout, { bindings: result.bindings, omit: ['e3'] }).omit, ['e3'])
})

test('developer corrections obey player support, card grouping and identity requirements', () => {
  assert.deepEqual(templateFields(elements[2]), ['portrait', 'photo1', 'photo2'])
  for (const n of [9, 10, 11, 12, 14, 15]) assert.deepEqual(templateFields(elements[n - 1]), [])
  assert.ok(!templateFields(elements[0]).includes('email'))
  assert.ok(templateFields({ kind: 'text', text: 'hello@example.org' }).includes('email'))
  assert.deepEqual(validateTemplateMap(elements, { bindings: { e1: 'name' }, omit: ['e8'] }), {
    bindings: { e1: 'name' },
    omit: ['e8'],
  })
  for (const mapping of [
    { bindings: { e4: 'title1' } },
    { bindings: { ...bindings, e3: 'headline' } },
    { bindings: { ...bindings, e8: 'alt1' } },
    { bindings: { ...bindings, e8: 'name' } },
    { bindings: { ...bindings, e9: 'email' } },
    { bindings: { ...bindings, e6: 'link2' } },
    { bindings: { ...bindings, e7: 'body1' } },
    { bindings: { ...bindings, e30: 'bio' } },
    ...['e1', 'e9', 'e11', 'e15', '__proto__'].map((id) => ({ bindings, omit: [id] })),
    { bindings: { e1: 'name' }, omit: ['e3'] },
  ])
    assert.throws(() => validateTemplateMap(elements, mapping), { name: 'Error', status: 400 })
})

test('one imperfect AI response preserves valid assignments for review without another request', async (t) => {
  const provider = t.mock.method(globalThis, 'fetch', async () =>
    response({
      bindings: {
        name: 'e1',
        role: 'e1',
        headline: 'e2',
        education: 'e3',
        title1: 'e4',
        body1: 'e7',
        profile: 'e9',
        bio: 'e100',
      },
      omit: ['e1', 'e8', 'e8', 'e9', 'e10'],
    }),
  )
  const result = await normalizeTemplate({ elements }, credentials)
  assert.deepEqual(result, { bindings: { e1: 'name', e2: 'headline', e4: 'title1' }, omit: ['e8'] })
  assert.deepEqual(validateTemplateMap(elements, result), result)
  assert.equal(provider.mock.callCount(), 1)
})

test('invalid layouts stop before sending a request, provider failures never expose source text or keys', async (t) => {
  const provider = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('private-source')
  })
  for (const input of [[elements[2]], elements.concat(elements[0]), Array(101).fill(elements[0])])
    await assert.rejects(normalizeTemplate({ elements: input }, credentials), { status: 400 })
  await assert.rejects(normalizeTemplate({ elements }, { apiKey: '' }), { status: 503 })
  assert.equal(provider.mock.callCount(), 0)
  for (const [status, reply] of [
    [
      502,
      () => {
        throw Error('private-source')
      },
    ],
    [502, () => response({ ...proposal, bindings: { portrait: 'e3' } })],
    [502, () => response({ ...proposal, bindings: { name: '<script>private-source</script>' } })],
    [502, () => response({})],
    [429, () => new Response('private-source', { status: 429 })],
    [503, () => new Response('private-source', { status: 401 })],
  ]) {
    provider.mock.mockImplementation(reply)
    await assert.rejects(normalizeTemplate({ elements }, credentials), (error) => {
      assert.ok(error instanceof MatchingError)
      assert.equal(error.status, status)
      assert.doesNotMatch(error.message, /private-source|Old name|fixture-key/)
      return true
    })
  }
})

test('late template fields reach the local normalizer and outrank ordinary resume layout hints', async (t) => {
  const layout = Array.from({ length: 100 }, (_, i) => ({
    id: 'e' + (i + 1),
    kind: 'text',
    tag: 'p',
    text: 'Original label ' + i + ' 作品'.repeat(46),
    context: '紹介'.repeat(25),
  }))
  const provider = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      done: true,
      message: { content: JSON.stringify({ bindings: { headline: 'e100' }, omit: [] }) },
    }),
  )
  const result = await normalizeTemplate({ elements: layout }, { ...credentials, ollamaModel: 'qwen3:8b' })
  const [url, local] = provider.mock.calls[0].arguments
  assert.equal(url, 'http://127.0.0.1:11434/api/chat')
  assert.equal(local.headers.Authorization, undefined)
  const source = JSON.parse(local.body).messages[1].content
  assert.ok(Buffer.byteLength(source) <= 14000)
  assert.equal(JSON.parse(source).rows.length, 100)
  assert.deepEqual(result.bindings, { e100: 'headline' })
  layout[0].templateField = 'unknown'
  layout[99].templateField = result.bindings.e100
  provider.mock.mockImplementation(async () =>
    response({
      selections: [
        { field: 'name', lines: [0], quote: '' },
        { field: 'headline', lines: [1], quote: '' },
      ],
      rewrites: [{ field: 'headline', lines: [1], text: 'I design maps.' }],
      questions: { optional: [] },
    }),
  )
  const matched = await personalize({ elements: layout, text: 'Nia Byrne\nMap designer' }, credentials)
  const payload = JSON.parse(provider.mock.calls[1].arguments[1].body)
  assert.match(payload.instructions, /templateField/)
  assert.deepEqual(payload.text.format.schema.required, ['selections', 'questions', 'rewrites'])
  assert.ok(Buffer.byteLength(payload.input) <= 14000)
  assert.ok(JSON.parse(payload.input).website_layout_only.length > 1)
  const hints = JSON.parse(payload.input).website_layout_only.filter((e) => e.templateField)
  assert.equal(hints.length, 1)
  assert.equal(hints[0].id, 'e100')
  assert.deepEqual(matched.bindings, { e100: 'headline' })
  assert.equal(matched.fields.headline, 'I design maps.')
})
