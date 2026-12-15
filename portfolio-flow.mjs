import { createHash } from 'node:crypto'
import { captureQueue, createQueue } from './queue.mjs'
import { templates, cleanProject } from './portfolio/model.mjs'
import { completeMatch, MatchingError, personalize } from './portfolio-ai.mjs'
import { studioProvider } from './studio-provider.mjs'
import { templateSource } from './portfolio-source.mjs'
import { VerificationError } from './clone-analysis.mjs'
import { mappedLayout } from './portfolio/layout.mjs'

const hash = (text) => createHash('sha256').update(text).digest('hex')
const uuid = /^[a-f0-9-]{36}$/
const ttl = 20 * 60 * 1000
function fail(status, message) {
  throw Object.assign(Error(message), { status })
}

// Share only public, verified designs. Keep all applications, answers and
// personalized results keyed by their owner and outside the capture cache.
function designs(read) {
  const cache = new Map(),
    pending = new Map()
  return async (address, progress) => {
    const key = hash(address)
    // A local file may have been replaced under the same name. Only
    // concurrent reads can share that result, never a later editor visit.
    const savedFile = address.startsWith('archive:')
    if (cache.get(key)?.until > Date.now()) return cache.get(key).value
    if (!pending.has(key)) {
      const listeners = new Set([progress])
      const notify = (status) => {
        for (const listener of listeners) listener(status)
      }
      const task = captureQueue(
        () => read(address, notify),
        (pos) => notify('Queued for capture · ' + pos),
      )
        .then((value) => {
          if (!value?.elements?.length || !value.preview?.length) throw Error('Empty capture')
          if (!savedFile) {
            cache.delete(key)
            cache.set(key, { value, until: Date.now() + 600000 })
            if (cache.size > 32) cache.delete(cache.keys().next().value)
          }
          return value
        })
        .finally(() => pending.delete(key))
      pending.set(key, { task, listeners })
    }
    const group = pending.get(key)
    group.listeners.add(progress)
    return group.task
  }
}

// A list with two matched projects and six old cards should not present
// the other four as the applicant's work. Restrict this to measured siblings
// of a project title chosen by the model. Leave all other lists alone.
function spareProjectLayers(elements, bindings, fields, edits) {
  const lists = new Set(),
    occupied = new Set(),
    layers = {}
  for (const { id, group, collection, section } of elements) {
    if (!group || !collection || section !== 'projects') continue
    const key = bindings[id]
    if (/^title[12]$/.test(key) && fields[key]) lists.add(collection)
    if (fields[key] || edits[id]) occupied.add(group)
  }
  for (const { id, group, collection, section, control } of elements) {
    if (!group || !lists.has(collection) || occupied.has(group) || control || section !== 'projects') continue
    layers[id] = { hidden: true }
  }
  return Object.keys(layers).length ? layers : undefined
}

export function createFlow({ read, hosted, mapper, left, spend, credited, month, saveClone, stageClone }) {
  const sources = new Map(),
    jobs = new Map(),
    running = new Set(),
    readDesign = designs(read)
  let closed = false
  const provider = () => (mapper ? { id: 'openai' } : studioProvider(hosted))
  const openAIQueue = createQueue(3)
  const localQueue = createQueue(1)
  const expiry = setInterval(() => {
    for (const [owner, job] of jobs) if (job.expires < Date.now()) jobs.delete(owner)
    for (const [owner, source] of sources)
      if (source.expires < Date.now() && jobs.get(owner)?.state !== 'working') sources.delete(owner)
  }, 60000)
  expiry.unref()

  function check(owner, body, stage) {
    if (closed) fail(503, 'Studio is shutting down. Try again shortly.')
    if (typeof body.requestId !== 'string' || !uuid.test(body.requestId)) fail(400, 'Invalid request ID.')
    if (jobs.get(owner)?.expires < Date.now()) jobs.delete(owner)
    const last = jobs.get(owner)
    if (last?.id === body.requestId && last.stage === stage) return last
    if (credited.get(owner, body.requestId)) fail(409, 'This request has already completed.')
    if (last?.state === 'working') fail(409, 'Your previous request is still running.')
    if (!last && jobs.size >= 256) fail(429, 'Too many requests. Try again shortly.')
    if (!left(owner) && !(!hosted && stage === 'prepare' && body.file && stageClone))
      fail(429, 'All 10 credits used. You can still edit and publish.')
  }

  function run(owner, body, stage, status, task) {
    const job = { id: body.requestId, stage, status, state: 'working' }
    jobs.set(owner, job)
    const work = Promise.resolve()
      .then(() => task(job))
      .catch((error) => {
        job.state = 'failed'
        if (stage === 'prepare' && error instanceof VerificationError) {
          job.message = error.explanation + ' No credit used.'
          return
        }
        if (stage === 'match' && error instanceof MatchingError && error.status === 502) {
          job.message = error.message + ' No credit used.'
          return
        }
        job.message =
          error.status === 501
            ? 'Interactive portfolios need a separate wildcard playback domain. Ask the host to configure NORMIE_SITES_DOMAIN.'
            : stage === 'prepare'
              ? body.file
                ? 'This saved build could not be opened for editing. Check that the ZIP is still available or rebuild it. No credit used.'
                : 'The site could not be captured. Check the public URL and try again. No credit used.'
              : error.status === 503
                ? !hosted && provider().id === 'ollama'
                  ? 'Start Ollama with the configured model and retry. Your résumé is still here.'
                  : 'AI matching is unavailable. Check the server model configuration.'
                : error.status === 429
                  ? 'AI matching is busy. Please retry.'
                  : error.status === 400
                    ? 'Check the length and format of your résumé and answers.'
                    : 'AI could not finish matching. Retry with your résumé or a shorter excerpt. No credit used.'
      })
      .finally(() => {
        job.expires = Date.now() + (stage === 'prepare' ? ttl : 180000)
        running.delete(work)
      })
    running.add(work)
    return job
  }

  function prepare(owner, body) {
    const prior = check(owner, body, 'prepare')
    if (prior) return prior
    const url = typeof body.url === 'string' ? body.url.trim() : ''
    const file = typeof body.file === 'string' ? body.file : ''
    const template = Number.isInteger(body.template) && !!templates[body.template]
    if (
      Number(!!url) + Number(!!file) + Number(template) !== 1 ||
      url.length > 4096 ||
      (url && !/^https?:\/\//i.test(url)) ||
      (file && (hosted || !/^[\w.-]+\.zip$/.test(file)))
    )
      fail(400, 'Choose one design source.')
    sources.delete(owner)
    return run(owner, body, 'prepare', template ? 'Preparing template' : 'Starting capture', async (job) => {
      const design = template
        ? templateSource(body.template)
        : await readDesign(file ? 'archive:' + file : url, (status) => {
            job.status = status
          })
      const { host, elements, preview } = design
      const staged = !hosted && file && design.archive && stageClone ? stageClone(owner, design) : null
      sources.set(owner, {
        id: job.id,
        generation: staged?.generation || job.id,
        design: staged ? { ...design, elements: staged.elements } : design,
        expires: Date.now() + ttl,
        round: 0,
      })
      Object.assign(job, {
        state: 'ready',
        host,
        count: staged?.elements.length ?? elements.length,
        ...(design.review ? { review: true } : {}),
        ...(staged
          ? {
              saved: {
                generation: staged.generation,
                archive: design.archive,
                theme: design.theme,
                still: !!design.still,
              },
            }
          : {}),
        template: design.template,
        file: design.file,
        preview: preview ? 'data:image/jpeg;base64,' + preview.toString('base64') : undefined,
      })
    })
  }

  function generate(owner, body) {
    const prior = check(owner, body, 'match')
    if (prior) return prior
    const source = sources.get(owner)
    if (!source || source.id !== body.sourceId || source.expires < Date.now())
      fail(409, 'Prepare the clone or template again before matching.')
    const ai = provider()
    if (!ai.id) fail(503, 'AI matching needs a configured server model.')
    if (!mapper && (body.provider !== ai.id || (source.provider && source.provider !== ai.id)))
      fail(409, 'The AI provider changed. Refresh Studio to review where your data will be sent.')
    source.provider = ai.id
    const queue = ai.id === 'ollama' ? localQueue : openAIQueue
    const match = mapper || (async (request) => personalize(request, await ai.options()))
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > 9000) fail(400, 'Add a résumé excerpt of up to 9,000 characters.')
    const questions = source.questions || []
    const answers = body.answers ?? []
    if (
      !Array.isArray(answers) ||
      answers.length !== questions.length ||
      answers.some(
        (v, i) =>
          typeof v !== 'string' ||
          v.length > 2000 ||
          (!v.trim() && ['name', 'headline'].includes(questions[i].field)),
      )
    )
      fail(400, 'Please answer the required questions.')
    if (source.round && (source.digest !== hash(text) || body.round !== source.round))
      fail(409, 'Your résumé changed. Restart matching to use the new version.')
    const { design } = source
    const pairs = questions.map((item, i) => ({ question: item.question, answer: answers[i] }))
    const history = [...(source.history || []), ...pairs]
    return run(
      owner,
      body,
      'match',
      source.round ? 'Applying your answers' : 'Matching your résumé to the design',
      async (job) => {
        const result =
          completeMatch(source.mapping, questions, answers) ||
          (await queue(
            () => {
              job.status = source.round ? 'Applying your answers' : 'Matching your résumé to the design'
              return match({
                text,
                elements: design.elements,
                questions,
                answers: history,
                final: source.round > 0,
              })
            },
            (pos) => {
              job.status = 'Queued for AI matching · ' + pos
            },
          ))
        if (result.questions?.length) {
          if (source.round >= 3) {
            throw Error('Too many unanswered questions')
          }
          source.questions = result.questions
          // This is private to the owner's expiring interview. Never add
          // applicant details to the shared design cache or the question job.
          source.mapping = result
          source.history = history
          source.digest = hash(text)
          source.expires = Date.now() + ttl
          source.round++
          Object.assign(job, { state: 'questions', questions: result.questions, round: source.round })
          return
        }
        const fields = cleanProject({ fields: result.fields }).fields
        if (!fields.name || !fields.headline)
          throw Object.assign(
            new MatchingError('AI could not identify your name and headline. Check those lines and retry.'),
            { status: 502 },
          )
        const bindings = result.bindings || {}
        const editable = new Set(
          design.elements.filter((e) => e.kind === 'text' || e.kind === 'link').map((e) => e.id),
        )
        const edits = Object.fromEntries(
          Object.entries(result.edits || {}).filter(
            ([id, text]) =>
              editable.has(id) &&
              typeof text === 'string' &&
              text.trim() &&
              text.length <= 2000 &&
              !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text),
          ),
        )
        const matches = new Set([...Object.keys(bindings), ...Object.keys(edits)]).size
        if (!Object.keys(bindings).length && !(design.archive && matches))
          throw Object.assign(
            new MatchingError(
              'AI found no suitable elements to edit. Retry the match or choose a different design.',
            ),
            { status: 502 },
          )
        // A retained capture already supplies the entire layout. Only older
        // sources without an archive need the measured layout renderer.
        const reconstruct = design.template === undefined && !design.archive
        const layout = reconstruct ? mappedLayout(design.elements, result.bindings, design.theme) : undefined
        if (reconstruct && !layout?.length) throw Error('Empty layout')
        const layers = design.archive
          ? spareProjectLayers(design.elements, bindings, fields, edits)
          : undefined
        const project = cleanProject({
          fields,
          theme: design.theme,
          layout,
          edits,
          layers,
          generation: source.generation,
          clone: !!design.archive,
        })
        // A queued request can finish after the UTC month has changed.
        const period = month()
        try {
          if (project.clone)
            saveClone(
              owner,
              source.generation,
              period,
              design,
              bindings,
              result.omit?.filter((id) => !layers?.[id]),
            )
          else spend.run(owner, source.id, period)
        } catch {
          throw Object.assign(
            new MatchingError('The server could not save your matched portfolio. Please retry.'),
            { status: 502 },
          )
        }
        sources.delete(owner)
        Object.assign(job, {
          state: 'done',
          project,
          template: design.template,
          matches,
          remaining: left(owner),
        })
      },
    )
  }
  return {
    get ai() {
      return provider().id
    },
    jobs,
    prepare,
    generate,
    // Jobs continue after the HTTP response, including work still waiting
    // for a capture or model lane. Drain before closing the SQLite handle.
    async drain() {
      closed = true
      await Promise.allSettled(running)
    },
    close() {
      closed = true
      clearInterval(expiry)
    },
  }
}
