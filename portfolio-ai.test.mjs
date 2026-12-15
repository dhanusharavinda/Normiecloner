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

test('one contextual match adapts the hero and each project without replacing controls or other cards', async (t) => {
  const text = [
    'Nia Byrne',
    'Product designer',
    'I design mobile apps for city visitors.',
    'City Walk',
    'I build route maps for city visitors.',
    'Open Seat',
    'I design theatre booking tools.',
    'Typography and colour systems.',
  ].join('\n')
  const slot = (id, tag, text, data = {}) => ({ id, tag, kind: 'text', text, section: 'projects', ...data })
  const card1 = { group: 15, groupIndex: 1, context: 'First case study' }
  const card2 = { group: 19, groupIndex: 2, context: 'Second case study' }
  const elements = [
    slot('e1', 'h1', 'Space to play.', { section: 'hero' }),
    slot('e2', 'p', 'A short introduction.', { section: 'about' }),
    slot('e3', 'h3', 'First title', card1),
    slot('e4', 'p', 'First description', card1),
    slot('e5', 'h3', 'Second title', card2),
    slot('e6', 'p', 'Second description', card2),
    slot('e7', 'h2', 'Past commissions'),
    slot('e8', 'p', 'Studio specialisms', { section: 'about' }),
    slot('e9', 'span', 'View next', { control: true }),
    slot('e10', 'span', 'Feature tag', card2),
    slot('e11', 'span', 'Feature tag', card1),
  ]
  const selections = ['name', 'headline', 'bio', 'title1', 'body1', 'title2', 'body2'].map((field, id) => ({
    field,
    lines: [id],
    quote: '',
  }))
  const network = t.mock.method(globalThis, 'fetch', async () =>
    openAIResponse({
      selections,
      bindings: {
        headline: 'e1',
        bio: 'e2',
        title1: 'e3',
        body1: 'e4',
        title2: 'e5',
        body2: 'e6',
        skills: 'e9',
      },
      rewrites: [
        { field: 'headline', lines: [1, 2], text: 'Designing products for city visitors.' },
        { field: 'title1', lines: [3], text: 'Discover City Walk' },
        { field: 'body1', lines: [4], text: 'Building route maps for city visitors.' },
        { field: 'body2', lines: [6], text: 'Theatre booking tools.' },
      ],
      edits: [
        { id: 'e7', lines: [], text: 'Explore selected work' },
        { id: 'e8', lines: [7], text: 'Behind colour systems' },
        { id: 'e9', lines: [], text: 'Contact me' },
        { id: 'e10', lines: [4], text: 'Route maps' },
        { id: 'e11', lines: [4], text: 'Route maps' },
      ],
      omit: ['e8', 'e9', 'e3'],
      questions: {
        ...prompts,
        optional: [{ field: 'profile', question: 'Which public profile should be linked?' }],
      },
    }),
  )
  const result = await personalize({ text, elements }, credentials)
  assert.equal(network.mock.callCount(), 1)
  const body = JSON.parse(network.mock.calls[0].arguments[1].body)
  const hints = JSON.parse(body.input).website_layout_only
  assert.equal(hints[3].group, 15)
  assert.equal(hints[5].groupIndex, 2)
  assert.equal(hints[5].context, 'Second case study')
  assert.equal(hints[8].control, true)
  const schema = body.text.format.schema.properties
  assert.equal(schema.edits.maxItems, 12)
  assert.equal(schema.edits.items.additionalProperties, false)
  assert.ok(!schema.edits.items.properties.id.enum.includes('e9'))
  assert.equal(result.fields.headline, 'Designing products for city visitors.')
  assert.equal(result.fields.title1, 'Discover City Walk')
  assert.equal(result.fields.body1, 'Building route maps for city visitors.')
  assert.equal(result.fields.body2, 'Theatre booking tools.')
  assert.deepEqual(result.edits, {
    e7: 'Explore selected work',
    e8: 'Behind colour systems',
    e11: 'Route maps',
  })
  assert.equal(result.bindings.e9, undefined)
  assert.equal(result.omit, undefined)
  const completed = completeMatch(result, result.questions, ['https://example.org/nia'])
  assert.deepEqual(completed.edits, result.edits)
  assert.equal(completed.fields.profile, 'https://example.org/nia')
  assert.equal(network.mock.callCount(), 1)
})

test('a punchy hero and project actions keep their cadence without a missing work label erasing a heading', async (t) => {
  const project = { section: 'projects', group: 4, collection: 1, groupIndex: 1 }
  const elements = [
    { id: 'e1', kind: 'text', tag: 'h1', section: 'hero', text: 'We make films. You feel things.' },
    { id: 'e2', kind: 'text', tag: 'h2', section: 'projects', text: 'The good stuff.' },
    { id: 'e3', kind: 'text', tag: 'h3', text: 'Old film', ...project },
    { id: 'e4', kind: 'link', tag: 'a', text: 'Watch film', ...project },
    { id: 'e5', kind: 'link', tag: 'a', text: 'About the director', ...project },
    { id: 'e6', kind: 'text', tag: 'h2', section: 'about', text: 'In the cutting room' },
  ]
  const network = t.mock.method(globalThis, 'fetch', async () =>
    openAIResponse({
      selections: ['name', 'headline', 'bio', 'title1', 'link1'].map((field, id) => ({
        field,
        lines: [id],
        quote: '',
      })),
      bindings: { headline: 'e1', section: 'e2', title1: 'e3', link1: 'e4' },
      rewrites: [{ field: 'headline', lines: [1, 2], text: 'I design apps. You discover cities.' }],
      edits: [
        { id: 'e4', lines: [], text: 'Explore project' },
        { id: 'e5', lines: [], text: 'Explore project' },
        { id: 'e6', lines: [2], text: 'Behind the scenes' },
      ],
      questions: prompts,
    }),
  )
  const text =
    'Nia Byrne\nProduct designer\nI design mobile apps for people exploring new cities.\nCity Walk\nhttps://example.org/city'
  const result = await personalize({ text, elements }, credentials)
  const body = JSON.parse(network.mock.calls[0].arguments[1].body)
  assert.equal(JSON.parse(body.input).website_layout_only[3].collection, 1)
  assert.ok(body.text.format.schema.properties.edits.items.properties.id.enum.includes('e4'))
  assert.equal(result.fields.headline, 'I design apps. You discover cities.')
  assert.equal(result.bindings.e2, undefined)
  assert.equal(result.bindings.e4, 'link1')
  assert.deepEqual(result.edits, { e4: 'Explore project', e6: 'Behind the scenes' })
})

test('repetition needs a genuine duplicate slot and a project cannot spill into a different group', async (t) => {
  const elements = [
    ...request.elements,
    { id: 'e6', tag: 'h1', kind: 'text', section: 'hero', text: 'YOUR HEADLINE' },
    { id: 'e7', tag: 'h1', kind: 'text', section: 'hero', text: 'Your headline!' },
    { id: 'e8', tag: 'p', kind: 'text', section: 'about', text: 'A new idea' },
    { id: 'e9', tag: 'span', kind: 'text', section: 'hero', text: 'The role' },
    { id: 'e10', tag: 'h3', kind: 'text', section: 'projects', text: 'Project name', group: 1 },
    { id: 'e11', tag: 'h3', kind: 'text', section: 'projects', text: 'Project name', group: 2 },
    { id: 'e12', tag: 'p', kind: 'text', section: 'projects', text: 'Details', group: 2 },
  ]
  t.mock.method(globalThis, 'fetch', async () =>
    openAIResponse({
      ...mapping,
      selections: [
        ...mapping.selections,
        { field: 'role', lines: [1], quote: '' },
        { field: 'title1', lines: [5], quote: '' },
      ],
      bindings: { headline: 'e1', role: 'e9', title1: 'e10', body1: 'e12' },
      repeated: [
        { field: 'headline', ids: ['e6', 'e7', 'e8', 'e9', 'e10', 'e11'] },
        { field: 'title1', ids: ['e11'] },
      ],
      edits: [
        { id: 'e8', lines: [1], text: 'A PRODUCT DESIGNER!' },
        { id: 'e9', lines: [0], text: 'Nia Byrne' },
      ],
    }),
  )
  const result = await personalize({ text: request.text + '\nAtlas', elements }, credentials)
  assert.deepEqual(result.bindings, { e1: 'headline', e6: 'headline', e10: 'title1' })
  assert.equal(result.fields.role, undefined)
  assert.equal(result.edits, undefined)
})

test('unsupported copy, unrelated evidence, generated contacts and hostile model content are discarded', async (t) => {
  const elements = [
    ...request.elements,
    ...Array.from({ length: 10 }, (_, i) => ({
      id: 'e' + (i + 6),
      kind: 'text',
      tag: 'p',
      text: 'Content block ' + i,
    })),
  ]
  t.mock.method(globalThis, 'fetch', async () =>
    openAIResponse({
      ...mapping,
      rewrites: [
        { field: 'headline', lines: [1], text: 'Award-winning product designer' },
        { field: 'bio', lines: [1], text: 'I design apps.' },
      ],
      edits: [
        { id: 'e1', lines: [], text: 'About me' },
        { id: 'e6', lines: [4], text: 'I design websites.' },
        { id: 'e7', lines: [4], text: 'I design 200 apps' },
        { id: 'e8', lines: [4], text: '<b>apps</b>' },
        { id: 'e9', lines: [2], text: 'nia@example.org' },
        { id: 'e10', lines: [3], text: 'https://example.org/nia' },
        { id: 'e11', lines: [500], text: 'Unknown' },
        { id: 'e12', lines: [4], text: 'apps '.repeat(60) },
        { id: 'e13', lines: [], text: 'Lead designer' },
        { id: 'e14', lines: [4], text: 'I design mobile apps!' },
        { id: 'e15', lines: [4], text: 'I design apps.' },
      ],
    }),
  )
  const result = await personalize({ ...request, elements }, credentials)
  assert.equal(result.fields.headline, 'Product Designer')
  assert.equal(result.fields.bio, 'I design mobile apps.')
  assert.deepEqual(result.edits, { e15: 'I design apps.' })
})

test('direct replies keep their exact wording, including after partial answers and a second model pass', async (t) => {
  const question = { field: 'headline', question: prompts.headline }
  const network = t.mock.method(globalThis, 'fetch', async () =>
    openAIResponse({
      selections: [
        { field: 'name', lines: [1], quote: '' },
        { field: 'headline', lines: [0], quote: '' },
      ],
      bindings: { headline: 'e1' },
      rewrites: [{ field: 'headline', lines: [0], text: 'Making maps.' }],
      questions: prompts,
    }),
  )
  const result = await personalize(
    {
      ...request,
      text: 'Mina Park',
      questions: [question],
      answers: [{ question: question.question, answer: 'I make maps.' }],
      final: true,
    },
    credentials,
  )
  assert.equal(result.fields.headline, 'I make maps.')
  const local = completeMatch(
    { ...result, edits: { e3: 'Explore my work' } },
    [{ field: 'bio' }, { field: 'profile' }],
    ['Explore my work', ''],
  )
  assert.equal(local.fields.bio, 'Explore my work')
  assert.equal(local.edits, undefined)
  assert.equal(network.mock.callCount(), 1)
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
