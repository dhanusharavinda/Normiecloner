import assert from 'node:assert/strict'
import test from 'node:test'
import { personalize, completeMatch } from './portfolio-ai.mjs'

const request = {
  text: 'Name: Nia Byrne\nProduct Designer\nnia@example.org\nhttps://example.org/nia\nI design mobile apps.',
  elements: [
    { id: 'e1', kind: 'text', tag: 'h1', section: 'hero', text: 'Your headline' },
    { id: 'e2', kind: 'link', tag: 'a', text: 'Get in touch', href: 'https://other.invalid/private' },
    { id: 'e3', kind: 'image', tag: 'img', src: 'private-original-image' },
    { id: 'e4', kind: 'canvas', tag: 'canvas' },
    { id: 'e5', kind: 'link', tag: 'a', text: 'Profile' },
  ],
}
const credentials = { apiKey: 'fictional-key' }
const ollama = { ollamaModel: 'qwen3.5:9b' }
const prompts = {
  name: 'Which name should appear on the website?',
  headline: 'What headline would you like?',
  optional: [],
}
const mapping = {
  selections: [
    { field: 'name', lines: [0], quote: 'Nia Byrne' },
    { field: 'headline', lines: [1], quote: '' },
    { field: 'email', lines: [2], quote: '' },
    { field: 'profile', lines: [3], quote: '' },
    { field: 'bio', lines: [4], quote: '' },
  ],
  bindings: { headline: 'e1', email: 'e2', photo1: 'e3', portrait: 'e4', profile: 'e5' },
  questions: prompts,
}

function openAIResponse(data) {
  return Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }],
  })
}

test('one AI call maps applicant lines to template placeholders and media slots', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', async () => openAIResponse(mapping))
  const result = await personalize(request, credentials)
  assert.equal(network.mock.callCount(), 1)
  const [url, options] = network.mock.calls[0].arguments
  assert.equal(url, 'https://api.openai.com/v1/responses')
  assert.equal(options.headers.Authorization, 'Bearer fictional-key')
  assert.equal(options.redirect, 'error')
  const body = JSON.parse(options.body)
  assert.equal(body.store, false)
  assert.equal(body.text.format.strict, true)
  assert.ok(body.max_output_tokens <= 3000)
  assert.doesNotMatch(options.body, /other\.invalid|private-original-image|fictional-key/)
  assert.deepEqual(result, {
    fields: {
      name: 'Nia Byrne',
      headline: 'Product Designer',
      bio: 'I design mobile apps.',
      email: 'nia@example.org',
      profile: 'https://example.org/nia',
    },
    bindings: { e1: 'headline', e2: 'email', e3: 'photo1', e4: 'portrait', e5: 'profile' },
    questions: [],
  })
})

test('completed mappings tolerate duplicate closing braces and still reject unrelated or incomplete output', async (t) => {
  const raw = JSON.stringify({
    ...mapping,
    questions: {
      ...prompts,
      optional: [{ field: 'link2', question: 'Which public URL should link to project two?' }],
    },
  })
  let text = raw + '} \n\n'
  const network = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    }),
  )
  const initial = await personalize(request, credentials)
  assert.equal(initial.questions[0].field, 'link2')
  const result = completeMatch(initial, initial.questions, [''])
  assert.equal(result.fields.name, 'Nia Byrne')
  assert.deepEqual(result.questions, [])
  assert.equal(result.bindings.e1, 'headline')
  assert.equal(completeMatch(initial, initial.questions, ['javascript:void(0)']), undefined)
  assert.equal(network.mock.callCount(), 1)
  text = raw + ']}}'
  assert.deepEqual(await personalize(request, credentials), initial)
  for (text of [raw + '{}', raw.slice(0, -1), 'ignore ' + raw, raw + ' arbitrary text']) {
    await assert.rejects(personalize(request, credentials), { status: 502 })
  }
})

test('one identity can replace repeated labels and only obsolete text can be omitted', async (t) => {
  const elements = [
    ...request.elements,
    { id: 'e6', kind: 'text', tag: 'span', text: 'Previous author' },
    { id: 'e7', kind: 'text', tag: 'p', text: 'Previous awards' },
    { id: 'e8', kind: 'text', tag: 'button', text: 'Start motion' },
  ]
  t.mock.method(globalThis, 'fetch', async () =>
    openAIResponse({
      ...mapping,
      repeated: [
        { field: 'name', ids: ['e1', 'e6', 'e4', 'e94'] },
        { field: 'unknown', ids: ['e7'] },
      ],
      omit: ['e2', 'e3', 'e4', 'e7', 'e8', 'e90'],
    }),
  )
  const result = await personalize({ ...request, elements }, credentials)
  assert.deepEqual(result.bindings, {
    e1: 'headline',
    e2: 'email',
    e3: 'photo1',
    e4: 'portrait',
    e5: 'profile',
    e6: 'name',
  })
  assert.deepEqual(result.omit, ['e7'])
})

test('untrusted output cannot add website copy, unsupported bindings, credentials or invented fields', async (t) => {
  const response = {
    selections: [
      { field: 'name', lines: [0], quote: 'Invented Name' },
      { field: 'headline', lines: [1], quote: 'Your headline' },
      { field: 'link1', lines: [5], quote: '' },
      { field: 'profile', lines: [6], quote: '' },
      { field: 'role', lines: [98], quote: '' },
      { field: 'bio', lines: [], quote: '' },
      { field: '__proto__', lines: [0], quote: '' },
    ],
    bindings: {
      profile: 'e1',
      bio: 'e2',
      headline: 'e3',
      ['__proto__']: 'e4',
      role: 'e80',
      name: '__proto__',
    },
    questions: {
      ...prompts,
      optional: [
        { field: 'profile', question: 'See https://other.invalid?' },
        { field: 'role', question: 'Which role are you targeting?' },
        { field: 'skills', question: 'What skills should you feature?' },
      ],
    },
  }
  t.mock.method(globalThis, 'fetch', async () => openAIResponse(response))
  const result = await personalize(
    {
      ...request,
      text: request.text + '\nhttps://user:pass@example.org/\njavascript:alert(1)',
    },
    credentials,
  )
  assert.deepEqual(result.fields, {})
  assert.deepEqual(result.bindings, {})
  assert.deepEqual(
    result.questions.map((q) => q.field),
    ['name', 'headline', 'role'],
  )
})

test('final matching prioritizes factual answers and asks only for any missing required field', async (t) => {
  const response = {
    selections: [{ field: 'headline', lines: [0], quote: '' }],
    bindings: {},
    questions: { ...prompts, optional: [{ field: 'bio', question: 'What do you do?' }] },
  }
  const network = t.mock.method(globalThis, 'fetch', async () => openAIResponse(response))
  const input = {
    text: 'I make interactive maps.',
    final: true,
    questions: [
      { field: 'headline', question: prompts.headline },
      { field: 'bio', question: 'What do you do?' },
    ],
    answers: [
      { question: prompts.headline, answer: 'Junior cartographer' },
      { question: 'What do you do?', answer: '' },
    ],
  }
  const partial = await personalize(input, credentials)
  assert.deepEqual(partial.fields, { headline: 'Junior cartographer' })
  assert.deepEqual(partial.questions, [{ field: 'name', question: prompts.name }])
  const providerInput = JSON.parse(JSON.parse(network.mock.calls[0].arguments[1].body).input).applicant
  assert.equal(providerInput.answers[0].line, 0)
  assert.equal(providerInput.answers[1].line, null)
  assert.deepEqual(providerInput.lines, [
    [0, 'Junior cartographer'],
    [1, input.text],
  ])
  response.selections.push({ field: 'name', lines: [2], quote: '' })
  input.answers.push({ question: prompts.name, answer: 'Sam' })
  const ready = await personalize(input, credentials)
  assert.deepEqual(ready.fields, { name: 'Sam', headline: 'Junior cartographer' })
  assert.deepEqual(ready.questions, [])
})

test('local model uses loopback with the same schema and never forwards API credentials', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      done: true,
      message: { content: JSON.stringify(mapping) },
    }),
  )
  const result = await personalize(request, { ...ollama, ...credentials })
  const [url, options] = network.mock.calls[0].arguments
  assert.equal(url, 'http://127.0.0.1:11434/api/chat')
  assert.equal(options.redirect, 'error')
  assert.equal(options.headers.Authorization, undefined)
  const body = JSON.parse(options.body)
  assert.equal(body.model, ollama.ollamaModel)
  assert.equal(body.stream, false)
  assert.equal(body.think, false)
  assert.deepEqual(body.options, { temperature: 0, num_ctx: 8192, num_predict: 1600 })
  assert.equal(body.format.additionalProperties, false)
  assert.equal(result.fields.name, 'Nia Byrne')
  assert.equal(result.bindings.e4, 'portrait')
  assert.equal(network.mock.callCount(), 1)
})

test('local layout hints remain distinct from applicant evidence and each slot has a single compatible use', async (t) => {
  const elements = [
    { id: 'e1', kind: 'canvas', tag: 'canvas', section: 'hero' },
    { id: 'e2', kind: 'text', tag: 'button', section: 'header', text: 'Source Author' },
    { id: 'e3', kind: 'link', tag: 'a', section: 'header', text: 'Email' },
    { id: 'e8', kind: 'text', tag: 'p', section: 'hero', text: 'Source role', size: 26 },
    { id: 'e9', kind: 'text', tag: 'p', section: 'hero', text: 'Source biography', size: 15 },
  ]
  const network = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      done: true,
      message: {
        content: JSON.stringify({
          selections: [
            { field: 'name', lines: [0], quote: '' },
            { field: 'headline', lines: [1], quote: '' },
            { field: 'bio', lines: [2], quote: '' },
            { field: 'experience', lines: [2], quote: 'Source biography' },
          ],
          bindings: { photo1: 'e1', portrait: 'e1', name: 'e2', headline: 'e8', bio: 'e9', email: 'e3' },
          questions: {
            ...prompts,
            optional: [{ field: 'email', question: 'Which public email would you like to share?' }],
          },
        }),
      },
    }),
  )
  const result = await personalize(
    { elements, text: 'Morgan Lane\nProduct designer\nI make interfaces for creative teams.' },
    ollama,
  )
  const body = JSON.parse(network.mock.calls[0].arguments[1].body)
  const data = JSON.parse(body.messages[1].content)
  assert.deepEqual(
    data.website_layout_only.map((el) => el.id),
    elements.map((el) => el.id),
  )
  assert.equal(data.website_layout_only[3].size, 26)
  assert.doesNotMatch(JSON.stringify(data.applicant), /Source/)
  const slots = body.format.properties.bindings.properties
  assert.deepEqual(slots.portrait.enum, ['e1', ''])
  assert.deepEqual(slots.profile.enum, ['e3', ''])
  assert.deepEqual(slots.headline.enum, ['e2', 'e8', 'e9', ''])
  assert.deepEqual(result.bindings, { e1: 'portrait', e2: 'name', e8: 'headline', e9: 'bio', e3: 'email' })
  assert.equal(result.fields.name, 'Morgan Lane')
  assert.equal(result.fields.headline, 'Product designer')
  assert.equal(result.questions[0].field, 'email')
  assert.doesNotMatch(JSON.stringify(result), /Source/)
})

test('bounded mapping retains primary headings, contact and final answers after long repeated navigation', async (t) => {
  const elements = Array.from({ length: 98 }, (_, index) => ({
    id: 'e' + (index + 1),
    kind: 'link',
    section: 'header',
    tag: 'a',
    text: 'Navigation ' + (index % 25),
  }))
  elements.push({ id: 'e99', kind: 'text', section: 'hero', tag: 'h1', text: 'Main heading' })
  elements.push({ id: 'e100', kind: 'link', section: 'contact', tag: 'a', text: 'Contact' })
  const network = t.mock.method(globalThis, 'fetch', async () =>
    openAIResponse({
      selections: [
        { field: 'name', lines: [0], quote: '' },
        { field: 'headline', lines: [2], quote: '' },
      ],
      bindings: { headline: 'e99', email: 'e100' },
      questions: prompts,
    }),
  )
  const result = await personalize(
    {
      text: 'Nia Byrne\nNia Byrne\n' + 'Portfolio work '.repeat(400),
      elements,
      answers: [{ question: prompts.headline, answer: 'Junior designer' }],
      final: true,
    },
    credentials,
  )
  const { input } = JSON.parse(network.mock.calls[0].arguments[1].body)
  assert.ok(Buffer.byteLength(input) <= 14000)
  assert.ok(JSON.parse(input).website_layout_only.length <= 64)
  assert.deepEqual(result.bindings, { e99: 'headline', e100: 'email' })
  assert.deepEqual(result.fields, { name: 'Nia Byrne', headline: 'Junior designer' })
  await assert.rejects(personalize({ text: 'a'.repeat(9001) }, credentials), { status: 400 })
  assert.equal(network.mock.callCount(), 1)
})

test('question filtering skips sensitive topics, source names and previously skipped requests', async (t) => {
  const optional = [
    { field: 'role', question: 'What is your bank password?' },
    { field: 'skills', question: 'What skills did Fictional Author have?' },
    { field: 'experience', question: 'What did your work involve?' },
    { field: 'title1', question: 'Which project \u2014 if any \u2014 should appear first?' },
  ]
  t.mock.method(globalThis, 'fetch', async () =>
    openAIResponse({ ...mapping, questions: { ...prompts, optional } }),
  )
  const result = await personalize(
    {
      ...request,
      questions: [optional[2]],
      answers: [{ question: optional[2].question, answer: '' }],
      elements: [{ id: 'e1', kind: 'text', tag: 'h1', text: 'Fictional Author' }],
    },
    credentials,
  )
  assert.deepEqual(
    result.questions.map((q) => q.field),
    ['title1'],
  )
  assert.doesNotMatch(JSON.stringify(result), /Fictional Author|password|\u2014/)
})

test('no local extraction or provider switching on absent credentials, refusal, timeout or corrupt mapping', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('private data')
  })
  await assert.rejects(personalize(request, { apiKey: '' }), { status: 503 })
  await assert.rejects(personalize(request, { ollamaModel: 'model:cloud' }), { status: 503 })
  assert.equal(network.mock.callCount(), 0)
  for (const [options, response, status] of [
    [credentials, () => new Response('private data', { status: 429 }), 429],
    [credentials, () => Response.json({ status: 'incomplete' }), 502],
    [
      credentials,
      () =>
        Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] }),
      502,
    ],
    [credentials, () => openAIResponse({ selections: [], bindings: {}, questions: {} }), 502],
    [
      ollama,
      () => {
        throw new DOMException('private data', 'TimeoutError')
      },
      502,
    ],
    [ollama, () => Response.json({ done: true, message: { content: 'private data' } }), 502],
  ]) {
    network.mock.mockImplementation(response)
    const calls = network.mock.callCount()
    await assert.rejects(personalize(request, options), (error) => {
      assert.equal(error.status, status)
      assert.doesNotMatch(error.message, /fictional-key|private data|Nia/)
      return true
    })
    assert.equal(network.mock.callCount(), calls + 1)
  }
})
