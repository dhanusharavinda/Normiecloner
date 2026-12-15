import { createHash } from 'node:crypto'
import { captureQueue, createQueue, QueueFullError } from './queue.mjs'
import { templates, cleanProject, editions } from './portfolio/model.mjs'
import { sampleText } from './portfolio/samples.mjs'
import { completeMatch, MatchingError, normalizeTemplate, personalize } from './portfolio-ai.mjs'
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
  function get(address, progress) {
    // A local file may have been replaced under the same name. Only
    // concurrent reads can share that result, never a later editor visit.
    const savedFile = address.startsWith('archive:')
    // The capture reader requests a canonical URL without its fragment.
    // Keep distinct paths and query strings in separate cache entries.
    const url = savedFile ? null : new URL(address)
    if (url) url.hash = ''
    const key = hash(url?.href ?? address)
    const cached = cache.get(key)
    if (cached?.until > Date.now()) return cached.value
    const shared = pending.get(key)
    if (shared) {
      shared.listeners.add(progress)
      progress(shared.status, shared.position)
      return shared.task
    }
    const group = { listeners: new Set([progress]), status: 'Starting capture' }
    const notify = (status, position) => {
      group.status = status
      group.position = position
      for (const listener of group.listeners) listener(status, position)
    }
    group.task = captureQueue(
      () => {
        notify('Starting capture')
        return read(address, notify)
      },
      (pos) => notify('Queued for capture · ' + pos, pos),
    )
      .then((capture) => {
        if (!capture?.elements?.length || !capture.preview?.length) throw Error('Empty capture')
        // Encode the preview once per capture, including on a hundred-way
        // cache hit. The applicant interview only needs the measured design.
        const { preview, ...design } = capture
        const value = { design, preview: 'data:image/jpeg;base64,' + preview.toString('base64') }
        if (!savedFile) {
          cache.delete(key)
          cache.set(key, { value, until: Date.now() + 600000 })
          if (cache.size > 32) cache.delete(cache.keys().next().value)
        }
        return value
      })
      .finally(() => pending.delete(key))
    pending.set(key, group)
    return group.task
  }
  function expire(now) {
    for (const [key, entry] of cache) if (entry.until <= now) cache.delete(key)
  }
  return { get, expire }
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

export function createFlow({
  curatedOnly = false,
  capturedOnly = false,
  read,
  hosted,
  mapper,
  left,
  spend,
  credited,
  month,
  saveClone,
  stageClone,
  catalog,
  normalizer,
}) {
  const sources = new Map(),
    jobs = new Map(),
    running = new Set(),
    captures = designs(read)
  let closed = false
  const provider = () => (mapper ? { id: 'openai' } : studioProvider(hosted))
  const openAIQueue = createQueue(3)
  const localQueue = createQueue(1)
  function expire() {
    const now = Date.now()
    captures.expire(now)
    for (const [owner, job] of jobs) if (job.expires <= now) jobs.delete(owner)
    for (const [owner, source] of sources)
      if (source.expires <= now && jobs.get(owner)?.state !== 'working') sources.delete(owner)
  }
  const expiry = setInterval(expire, 60000)
  expiry.unref()

  function job(owner) {
    const current = jobs.get(owner)
    if (current?.expires <= Date.now()) {
      jobs.delete(owner)
      return
    }
    return current
  }

  function check(owner, body, stage) {
    if (closed) fail(503, 'Studio is shutting down. Try again shortly.')
    if (typeof body.requestId !== 'string' || !uuid.test(body.requestId)) fail(400, 'Invalid request ID.')
    const last = job(owner)
    if (last?.id === body.requestId && last.stage === stage) return last
    if (credited.get(owner, body.requestId)) fail(409, 'This request has already completed.')
    if (last?.state === 'working') fail(409, 'Your previous request is still running.')
    // A private interview can outlive its short-lived result. Count each
    // owner once and let existing owners finish even at the admission cap.
    if (!last && !sources.has(owner) && jobs.size + sources.size >= 256) {
      expire()
      if (new Set([...jobs.keys(), ...sources.keys()]).size >= 256)
        fail(429, 'Too many requests. Try again shortly.')
    }
    if (stage !== 'catalog' && !left(owner) && !(!hosted && stage === 'prepare' && body.file && stageClone))
      fail(429, 'All 10 credits used. You can still edit and publish.')
  }

  function run(owner, body, stage, status, task) {
    const job = { id: body.requestId, stage, status, state: 'working' }
    jobs.set(owner, job)
    const work = Promise.resolve()
      .then(() => task(job))
      .catch((error) => {
        job.state = 'failed'
        if (stage === 'catalog') {
          job.message =
            error instanceof VerificationError
              ? error.explanation
              : error instanceof QueueFullError || error.status === 429
                ? 'Studio is busy. Try importing again shortly.'
                : error.status === 503
                  ? 'Check the AI provider and model access, then try again.'
                  : job.mapping
                    ? 'AI could not map this design. Try a portfolio with visible text and an introduction.'
                    : 'Could not verify this portfolio. Check the URL and try again.'
          delete job.mapping
          return
        }
        if (error instanceof QueueFullError) {
          job.message =
            stage === 'prepare'
              ? 'The capture queue is full. Try again shortly. No credit used.'
              : 'AI matching is busy. Try again shortly. No credit used.'
          return
        }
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
        job.expires = Date.now() + (job.state === 'ready' ? ttl : 180000)
        running.delete(work)
      })
    running.add(work)
    return job
  }

  function addTemplate(owner, body) {
    const name = catalog.checkImport(owner, body.libraryName)
    const prior = check(owner, body, 'catalog')
    if (prior) return prior
    const url = typeof body.url === 'string' && body.url.trim()
    if (
      !url ||
      url.length > 4096 ||
      !/^https?:\/\//i.test(url) ||
      body.file ||
      body.template != null ||
      body.catalogId
    )
      fail(400, 'Enter a public portfolio URL.')
    if (capturedOnly) {
      return run(owner, body, 'catalog', 'Capturing portfolio', async (job) => {
        const capture = await captures.get(url, (status, position) => {
          job.status = status
          job.position = position
        })
        job.catalogId = catalog.add(owner, name, capture)
        job.state = 'template'
      })
    }
    const ai = provider()
    if (!ai.id) fail(503, 'Configure AI before importing a template.')
    if (body.provider !== ai.id) fail(409, 'Refresh Studio to check the selected AI provider.')
    const queue = ai.id === 'ollama' ? localQueue : openAIQueue
    return run(owner, body, 'catalog', 'Capturing portfolio', async (job) => {
      const capture = await captures.get(url, (status, position) => {
        job.status = status
        job.position = position
      })
      if (!capture.design.archive) throw Error('Missing capture')
      job.mapping = true
      const mapping = await queue(
        async () => {
          job.status = 'Mapping reusable fields with AI'
          delete job.position
          const request = { elements: capture.design.elements }
          return normalizer ? normalizer(request) : normalizeTemplate(request, await ai.options())
        },
        (position) => {
          job.position = position
          job.status = 'Queued for AI mapping · ' + position
        },
      )
      job.catalogId = catalog.add(owner, name, capture, mapping)
      delete job.mapping
      job.state = 'template'
    })
  }

  function prepare(owner, body) {
    if (Object.hasOwn(body, 'libraryName')) return addTemplate(owner, body)
    const prior = check(owner, body, 'prepare')
    if (prior) return prior
    const url = typeof body.url === 'string' ? body.url.trim() : ''
    const file = typeof body.file === 'string' ? body.file : ''
    const template = Number.isInteger(body.template) && !!templates[body.template]
    const imported = typeof body.catalogId === 'string' && !!body.catalogId
    if (capturedOnly && !file && !imported) fail(400, 'Choose a captured design in Templates.')
    if (curatedOnly && !file && !imported && !editions.includes(body.template))
      fail(400, 'Choose a portfolio template. Use the ZIP builder for website URLs.')
    if (
      Number(!!url) + Number(!!file) + Number(template) + Number(imported) !== 1 ||
      url.length > 4096 ||
      (url && !/^https?:\/\//i.test(url)) ||
      (file && (hosted || !/^[\w.-]+\.zip$/.test(file)))
    )
      fail(400, 'Choose one design source.')
    const selection = imported ? catalog.select(owner, body.catalogId, body.version) : null
    if (selection?.design.textOnly && body.start !== true)
      fail(400, 'Refresh Studio and choose Edit text to open this capture.')
    sources.delete(owner)
    return run(
      owner,
      body,
      'prepare',
      template || selection ? 'Opening template' : 'Starting capture',
      async (job) => {
        const { design, preview } =
          selection ||
          (template
            ? { design: templateSource(body.template) }
            : await captures.get(file ? 'archive:' + file : url, (status, position) => {
                job.status = status
                if (position) job.position = position
                else delete job.position
              }))
        const { host, elements } = design
        if (selection && design.textOnly && body.start === true) {
          const { bindings, omit } = design.plan
          const assigned = new Set(['name', 'headline', ...Object.values(bindings)])
          const fields = Object.fromEntries(
            Object.entries(design.sample.fields).filter(([field]) => assigned.has(field)),
          )
          const project = cleanProject({
            generation: job.id,
            clone: true,
            textOnly: true,
            fields,
            edits: design.sample.edits,
            theme: design.theme,
          })
          saveClone(owner, job.id, month(), design, bindings, omit)
          Object.assign(job, {
            state: 'done',
            project,
            manual: true,
            remaining: left(owner),
            matches: Object.keys(bindings).length,
          })
          return
        }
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
          ...(selection ? { libraryName: selection.name } : {}),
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
          preview,
        })
      },
    )
  }

  function generate(owner, body) {
    const prior = check(owner, body, 'match')
    if (prior) return prior
    const source = sources.get(owner)
    if (!source || source.id !== body.sourceId || source.expires <= Date.now())
      fail(409, 'Prepare the clone or template again before matching.')
    if (capturedOnly || source.design.textOnly)
      fail(400, 'Reopen Templates and choose Edit text to start without AI.')
    if (curatedOnly && !source.design.plan) fail(400, 'Choose a listed template to create a portfolio.')
    if (body.manual === true) {
      const { design } = source
      if (!editions.includes(design.template) || source.round)
        fail(400, 'Select a template to start editing.')
      return run(owner, body, 'match', 'Opening editor', async (job) => {
        const project = cleanProject({
          theme: design.theme,
          fields: sampleText(design.theme.edition),
          generation: source.generation,
        })
        spend.run(owner, source.id, month(), design.theme.edition)
        sources.delete(owner)
        Object.assign(job, {
          state: 'done',
          project,
          manual: true,
          template: design.template,
          remaining: left(owner),
        })
      })
    }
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
              delete job.position
              job.status = source.round ? 'Applying your answers' : 'Matching your résumé to the design'
              return match({
                text,
                elements: design.elements,
                edition: design.theme?.edition,
                questions,
                answers: history,
                final: source.round > 0,
              })
            },
            (pos) => {
              job.position = pos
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
        // The curated template defines the editable positions. A per-user
        // match supplies the values and must not overwrite approved static copy.
        const bindings = design.plan?.bindings ?? result.bindings ?? {}
        // Keep the work heading visible if the résumé has no section title.
        if (design.plan && !fields.section && Object.values(bindings).includes('section'))
          fields.section = 'Selected work'
        const editable = new Set(
          design.elements.filter((e) => e.kind === 'text' || e.kind === 'link').map((e) => e.id),
        )
        const edits = Object.fromEntries(
          Object.entries(design.plan ? {} : result.edits || {}).filter(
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
              (design.plan?.omit ?? result.omit)?.filter((id) => !layers?.[id]),
            )
          else spend.run(owner, source.id, period, design.theme?.edition ?? null)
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
    job,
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
