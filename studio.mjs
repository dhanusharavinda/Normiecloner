import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createClones } from './studio-clones.mjs'
import { downloadPortfolio } from './studio-export.mjs'
import { downloadClone } from './clone-export.mjs'
import { extractResume } from './resume-extract.mjs'
import { studioProvider } from './studio-provider.mjs'
import { serveVideo } from './studio-videos.mjs'
import { createCatalog } from './studio-catalog.mjs'
import { portfolioHost } from './preview-server.mjs'
import { visitorPages } from './studio-public.mjs'
import { createQueue, QueueFullError } from './queue.mjs'
import { gzip as compress } from 'node:zlib'
import { promisify } from 'node:util'
import { setImmediate as yieldToIO } from 'node:timers/promises'
import { minify } from 'terser'
import { createAuth } from './studio-auth.mjs'
import { cloneReader, archiveDigest } from './portfolio-source.mjs'
import { createFlow } from './portfolio-flow.mjs'
import { animatePortrait } from './portfolio/portrait.mjs'
import { hasScene } from './portfolio/layout.mjs'
import { cleanProject } from './portfolio/model.mjs'
import { renderPage } from './portfolio/render.mjs'
import { animate, animateEdition } from './portfolio/motion.mjs'

const root = import.meta.dirname
const gzipAsync = promisify(compress)
function acceptsGzip(req) {
  return (req.headers['accept-encoding'] || '').split(',').some((part) => {
    const [encoding, quality] = part.trim().split(/\s*;\s*q\s*=\s*/i)
    return encoding.toLowerCase() === 'gzip' && (quality === undefined || Number(quality) > 0)
  })
}
const creditLimit = 10
const hash = (text) => createHash('sha256').update(text).digest('base64')
const validSlug = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/
const reserved = new Set([
  'www',
  'admin',
  'api',
  'studio',
  'app',
  'help',
  'support',
  'mail',
  'normie',
  'status',
])
const files = {
  '/studio': 'portfolio/index.html',
  '/studio/style.css': 'portfolio/style.css',
  '/studio/app.mjs': 'portfolio/app.mjs',
  '/studio/gallery.mjs': 'portfolio/gallery.mjs',
  '/studio/text-form.mjs': 'portfolio/text-form.mjs',
  '/studio/editions.mjs': 'portfolio/editions.mjs',
  '/studio/samples.mjs': 'portfolio/samples.mjs',
  '/studio/gallery.css': 'portfolio/gallery.css',
  '/studio/template-cover.mjs': 'portfolio/template-cover.mjs',
  '/studio/files.mjs': 'portfolio/files.mjs',
  '/studio/model.mjs': 'portfolio/model.mjs',
  '/studio/template-model.mjs': 'portfolio/template-model.mjs',
  '/studio/template-tools.mjs': 'portfolio/template-tools.mjs',
  '/studio/layers.mjs': 'portfolio/layers.mjs',
  '/studio/sliders.mjs': 'portfolio/sliders.mjs',
  '/studio/saved-builds.mjs': 'portfolio/saved-builds.mjs',
  '/studio/inspector.mjs': 'portfolio/inspector.mjs',
  '/studio/inspector.css': 'portfolio/inspector.css',
  '/studio/render.mjs': 'portfolio/render.mjs',
  '/studio/motion.mjs': 'portfolio/motion.mjs',
  '/studio/portrait.mjs': 'portfolio/portrait.mjs',
  '/studio/clone-view.mjs': 'portfolio/clone-view.mjs',
  '/studio/layout.mjs': 'portfolio/layout.mjs',
  '/studio/pdf.min.mjs': 'node_modules/pdfjs-dist/build/pdf.min.mjs',
  '/studio/pdf.worker.min.mjs': 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
  '/studio/zip.mjs': 'node_modules/fflate/esm/browser.js',
  '/studio/sans.woff2': 'node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2',
  '/studio/mark.svg': 'normie.svg',
}
for (let index = 0; index < 9; index++)
  files['/studio/sample-' + index + '.jpg'] = 'portfolio/sample-' + index + '.jpg'
for (let index = 10; index <= 12; index++)
  files['/studio/cover-' + index + '.jpg'] = 'portfolio/cover-' + index + '.jpg'

function fail(status, message) {
  throw Object.assign(Error(message), { status })
}
async function readBody(req, limit) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Expected JSON.')
  if (Number(req.headers['content-length']) > limit) fail(413, 'This request is too large.')
  const chunks = []
  let bytes = 0
  // Keep the response socket open for a 413 on streamed requests.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > limit) fail(413, 'This request is too large.')
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {}
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Invalid request.')
  return body
}

function assets() {
  const cache = new Map()
  async function build(path) {
    const filename = files[path]
    let data = await readFile(join(root, filename))
    const mime = path.endsWith('.mjs')
      ? 'text/javascript'
      : filename.endsWith('.css')
        ? 'text/css'
        : filename.endsWith('.svg')
          ? 'image/svg+xml'
          : filename.endsWith('.jpg')
            ? 'image/jpeg'
            : filename.endsWith('.woff2')
              ? 'font/woff2'
              : 'text/html'
    if (filename.startsWith('portfolio/') && filename.endsWith('.mjs')) {
      data = Buffer.from((await minify(data.toString(), { module: true })).code)
    }
    const packed = mime === 'image/jpeg' ? data : await gzipAsync(data)
    return { mime, data, packed, tag: '"' + hash(data) + '"' }
  }
  function load(path) {
    if (!cache.has(path))
      cache.set(
        path,
        build(path).catch((error) => {
          cache.delete(path)
          throw error
        }),
      )
    return cache.get(path)
  }
  async function serve(path, req, res) {
    const { mime, data, packed, tag } = await load(path)
    res.setHeader('ETag', tag)
    res.setHeader('Cache-Control', 'private, no-cache')
    res.setHeader('Vary', 'Accept-Encoding')
    if (req.headers['if-none-match'] === tag) {
      res.writeHead(304)
      return res.end()
    }
    res.setHeader('Content-Type', mime)
    if (acceptsGzip(req) && packed.length < data.length) {
      res.setHeader('Content-Encoding', 'gzip')
      return res.end(packed)
    }
    res.end(data)
  }
  serve.warm = () => Promise.all(Object.keys(files).map(load))
  return serve
}

export function createStudio({
  origin,
  domain = '',
  directory,
  read,
  mapper,
  resolveArchive,
  curator = process.env.NORMIE_TEMPLATE_OWNER?.trim(),
  normalizer,
  curatedOnly = false,
  capturedOnly = false,
  extractor,
}) {
  const base = new URL(origin)
  const hosted = base.protocol === 'https:'
  if (directory !== ':memory:') mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(directory === ':memory:' ? directory : join(directory, 'studio.sqlite'))
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS import_receipts(owner TEXT NOT NULL, request TEXT NOT NULL, month TEXT NOT NULL,
      PRIMARY KEY(owner,request));
    CREATE INDEX IF NOT EXISTS receipt_period ON import_receipts(owner,month);
    CREATE TABLE IF NOT EXISTS studio_template_receipts(owner TEXT NOT NULL, request TEXT NOT NULL,
      PRIMARY KEY(owner,request));
    CREATE TABLE IF NOT EXISTS studio_extractions(owner TEXT NOT NULL, generation TEXT NOT NULL,
      PRIMARY KEY(owner,generation));
    CREATE TABLE IF NOT EXISTS sites(owner TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, version TEXT NOT NULL,
      project TEXT NOT NULL, html BLOB NOT NULL, packed BLOB NOT NULL);`)
  const auth = createAuth(db, { hosted, qa: base.port === '4187' })
  const probe = db.prepare('SELECT 1 FROM sites LIMIT 1')
  const used = db.prepare('SELECT COUNT(*) AS used FROM import_receipts WHERE owner=? AND month=?')
  const credited = db.prepare(`SELECT t.request IS NOT NULL AS curated FROM import_receipts i
    LEFT JOIN studio_template_receipts t USING(owner,request) WHERE i.owner=? AND i.request=?`)
  const spend = db.prepare('INSERT INTO import_receipts VALUES (?,?,?)')
  const markTemplate = db.prepare('INSERT INTO studio_template_receipts VALUES (?,?)')
  // Keep the original three-column receipts usable when reopening older
  // projects. Record new guided builds and their credit atomically.
  function spendTemplate(owner, request, period, edition) {
    if (edition == null) return spend.run(owner, request, period)
    db.exec('BEGIN')
    try {
      spend.run(owner, request, period)
      markTemplate.run(owner, request)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const published = db.prepare('SELECT slug,version,project FROM sites WHERE owner=?')
  const legacySite = db.prepare(`SELECT 1 FROM sites WHERE owner=? AND length(html)>0
    AND json_extract(project,'$.theme.edition') IS NULL`)
  const publicReel = db.prepare(`SELECT json_extract(project,'$.generation') AS generation,
    json_extract(project,'$.reel') AS id FROM sites WHERE owner=? AND version=? AND instr(html,?)>0`)
  const siteOwner = db.prepare('SELECT owner FROM sites WHERE slug=?')
  const revision = db.prepare('SELECT version FROM sites WHERE owner=?')
  const live = db.prepare('SELECT owner,version,length(html)=0 AS interactive FROM sites WHERE slug=?')
  const staticPage = db.prepare(
    'SELECT CASE WHEN ? THEN packed ELSE html END AS bytes FROM sites WHERE slug=?',
  )
  const save = db.prepare(`INSERT INTO sites VALUES (?,?,?,?,?,?) ON CONFLICT(owner) DO UPDATE SET
    slug=excluded.slug,version=excluded.version,project=excluded.project,html=excluded.html,packed=excluded.packed`)
  const remove = db.prepare('DELETE FROM sites WHERE owner=?')
  const month = () => new Date().toISOString().slice(0, 7)
  const left = (owner, period = month()) => creditLimit - (used.get(owner, period)?.used || 0)
  const publicLink = (slug) => (domain ? 'https://' + slug + '.' + domain : origin + '/p/' + slug)
  const serveAsset = assets()
  const catalog = createCatalog(db, { hosted, directory, domain, curator, capturedOnly })
  const clones = createClones(db, directory, domain, spend, catalog)
  const isCapturedDraft = db.prepare(`SELECT 1 FROM studio_clones
    WHERE owner=? AND generation=? AND json_extract(slots,'$[0].textOnly')=1`)
  const visitors = visitorPages(db, clones)
  const publishQueue = createQueue(4)
  const downloadQueue = createQueue(4)
  const extractionQueue = createQueue(3, 12)
  const extracting = new Map()
  const extracted = db.prepare('SELECT 1 FROM studio_extractions WHERE owner=? AND generation=?')
  const markExtracted = db.prepare('INSERT INTO studio_extractions VALUES (?,?)')
  async function extract(owner, { generation, text }) {
    if (draining || closed) fail(503, 'Studio is restarting. Try again shortly.')
    if (extracting.has(owner)) fail(409, 'Your résumé is already being read.')
    if (
      typeof generation !== 'string' ||
      !credited.get(owner, generation) ||
      !JSON.parse(clones.lookup(owner, generation).slots)[0]?.textOnly
    )
      fail(400, 'Open a captured portfolio before importing a résumé.')
    if (extracted.get(owner, generation))
      fail(409, 'This draft has already imported a résumé. You can edit all fields manually.')
    const provider = studioProvider(hosted)
    if (!extractor && provider.id !== 'openai')
      fail(503, 'OpenAI is unavailable. You can still edit every text field.')
    const task = extractionQueue(async () => {
      const fields = extractor ? await extractor(text) : await extractResume(text, await provider.options())
      markExtracted.run(owner, generation)
      return { fields }
    })
    extracting.set(owner, task)
    try {
      return await task
    } finally {
      extracting.delete(owner)
    }
  }
  // SQLite reads, writes and JSON serialization run on the event loop. When
  // many owners open or save image-heavy drafts together, yield to sockets
  // and status polls between small groups. Never hold a slot for an upload.
  const profiles = createQueue(4, 256)
  function profileTask(res, work) {
    return profiles(async () => {
      await yieldToIO()
      if (!res.destroyed) return work()
    })
  }
  function revoke(owner, version) {
    visitors.forget(version)
    clones.revoke(owner, version)
  }
  const flow = createFlow({
    curatedOnly,
    capturedOnly,
    catalog,
    normalizer,
    read: read || cloneReader({ hosted, domain, directory, resolveArchive }),
    saveClone: clones.saveClone,
    stageClone: clones.stage,
    hosted,
    mapper,
    left,
    spend: { run: spendTemplate },
    credited,
    month,
  })
  const scriptFor = (fn) => '(' + fn.toString().replaceAll('\r\n', '\n') + ')(document)'
  const motionScript = scriptFor(animate)
  const editionScript = scriptFor(animateEdition)
  const portraitScript = scriptFor(animatePortrait)
  const digest = hash(motionScript)
  function unavailable(res, status = 404) {
    const message =
      status === 503
        ? 'Please try again in a few minutes.'
        : 'Check the address or ask the owner for a new link.'
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'X-Robots-Tag': 'noindex',
      ...(status === 503 ? { 'Retry-After': '60' } : {}),
    })
    res.end(
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<title>Portfolio unavailable</title><style>body{background:#fffcf8;color:#112d3b;font:1rem/1.5 system-ui;margin:16vh auto;padding:24px;max-width:34rem}h1{line-height:1.15}</style>' +
        '<main><strong>Normie</strong><h1>This portfolio is unavailable</h1><p>' +
        message +
        '</p></main></html>',
    )
  }
  async function serveSite(slug, req, res, url) {
    if (!validSlug.test(slug)) return unavailable(res)
    const gzip = acceptsGzip(req)
    const row = live.get(slug)
    if (!row) return unavailable(res)
    if (url.searchParams.has('reel')) {
      const token = row.version.slice(0, 36)
      if (row.interactive || url.searchParams.get('reel') !== token) return res.writeHead(404).end()
      // Only a reel present in this revision's rendered page is public.
      const media = publicReel.get(row.owner, row.version, 'src="?reel=' + token + '"')
      return serveVideo(req, res, media && clones.videos.playback(row.owner, media.generation)(media.id))
    }
    if (row.interactive) {
      let page
      try {
        page = await visitors.get(row, new URL(publicLink(slug)).origin)
      } catch (error) {
        return unavailable(res, error.status === 404 ? 404 : 503)
      }
      res.setHeader('Content-Security-Policy', page.policy)
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader('Vary', 'Accept-Encoding')
      if (gzip) res.setHeader('Content-Encoding', 'gzip')
      return res.end(gzip ? page.packed : page.html)
    }
    const tag = '"' + row.version + '"'
    res.setHeader('ETag', tag)
    res.setHeader('Vary', 'Accept-Encoding')
    res.setHeader('Cache-Control', 'public, no-cache')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    const publishedHash = row.version.split('.')[1] || digest
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'sha256-${publishedHash}'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    )
    if (req.headers['if-none-match'] === tag) return res.writeHead(304).end()
    if (gzip) res.setHeader('Content-Encoding', 'gzip')
    if (req.method === 'HEAD') return res.end()
    res.end(staticPage.get(Number(gzip), slug).bytes)
  }

  function checkedProject(owner, raw, previous) {
    let project
    try {
      project = cleanProject(raw)
    } catch {
      fail(400, 'Check your images, links and field lengths.')
    }
    if (!project.fields.name || !project.fields.headline)
      fail(400, 'Add your name and headline to your portfolio.')
    const receipt = project.generation && credited.get(owner, project.generation)
    if (!receipt && (project.clone || project.reel || !previous || (curatedOnly && !legacySite.get(owner))))
      fail(
        409,
        project.clone || !curatedOnly
          ? 'Generate a portfolio with your résumé before publishing.'
          : 'Create a portfolio from a template before publishing or downloading it.',
      )
    if (curatedOnly && receipt?.curated && (project.clone || !project.theme.edition || project.layout))
      fail(400, 'Choose one of the available portfolio templates.')
    if (!project.clone && receipt && isCapturedDraft.get(owner, project.generation))
      fail(400, 'Use the original captured template to export this draft.')
    if (project.clone) {
      const slots = JSON.parse(clones.lookup(owner, project.generation).slots)
      if (!!project.textOnly !== !!slots[0]?.textOnly)
        fail(400, 'Check the original template and reopen the editor.')
      if (project.textOnly) {
        const ids = new Set(
          slots.filter((slot) => ['text', 'link'].includes(slot.kind)).map((slot) => slot.id),
        )
        if (
          project.layout ||
          Object.keys(project.layers || {}).length ||
          Object.keys(project.imageEdits).length ||
          project.fields.portrait ||
          project.fields.photo1 ||
          project.fields.photo2 ||
          Object.keys(project.edits).some((id) => !ids.has(id))
        )
          fail(400, 'This template accepts text changes only.')
      }
    }
    return project
  }

  function renderTemplate(project, reelURL) {
    const animated =
      project.theme.edition != null
        ? project.theme.motion !== 'none'
        : !project.fields.portrait && ['webgl', 'ambient'].includes(project.theme.motion)
    const script = hasScene(project)
      ? portraitScript
      : animated
        ? project.theme.edition
          ? editionScript
          : motionScript
        : ''
    const html = Buffer.from(renderPage({ ...project, reelURL }, script))
    return { html, script }
  }

  function download(owner, body, res) {
    const project = checkedProject(owner, body.project, revision.get(owner))
    if (project.clone && project.textOnly)
      return downloadClone(res, directory, clones.lookup(owner, project.generation), project)
    if (project.clone) fail(400, 'Choose a portfolio template to download an edited site.')
    const reel = project.reel && clones.videos.playback(owner, project.generation)(project.reel)
    if (project.reel && !reel) fail(400, 'Upload your video again or remove it.')
    return downloadPortfolio(res, renderTemplate, project, reel)
  }

  async function publish(action, owner, body, json) {
    const previous = revision.get(owner)
    if ((previous?.version ?? null) !== body.version)
      fail(409, 'Another tab changed this site. Reload to review the latest version.')
    if (action === 'unpublish') {
      if (previous) revoke(owner, previous.version)
      remove.run(owner)
      return json({ removed: true })
    }
    const slug = String(body.slug || '')
      .trim()
      .toLowerCase()
    if (!validSlug.test(slug) || reserved.has(slug))
      fail(400, 'Use 3 to 32 letters, numbers or internal hyphens. Choose a non-reserved address.')
    const existing = siteOwner.get(slug)
    if (existing && existing.owner !== owner) fail(409, 'That address is taken. Choose another.')
    const project = checkedProject(owner, body.project, previous)
    if (project.clone) {
      const content = clones.lookup(owner, project.generation)
      clones.videos.validate(owner, project)
      const slots = new Map(JSON.parse(content.slots).map(({ id, kind }) => [id, kind]))
      if (
        Object.keys(project.edits).some((id) => !['text', 'link'].includes(slots.get(id))) ||
        Object.keys(project.imageEdits).some((id) => slots.get(id) !== 'image')
      )
        fail(400, 'Unknown element in this portfolio.')
      const version = randomUUID()
      save.run(owner, slug, version, JSON.stringify(project), Buffer.alloc(0), Buffer.alloc(0))
      if (previous) revoke(owner, previous.version)
      return json({ url: publicLink(slug), slug, version })
    }
    if (project.reel) clones.videos.validate(owner, project)
    const token = randomUUID()
    const { html, script } = renderTemplate(project, '?reel=' + token)
    const version = token + '.' + hash(script)
    const packed = await gzipAsync(html, { level: 3 })
    // Another tab or owner could publish while native compression runs.
    if ((revision.get(owner)?.version ?? null) !== body.version)
      fail(409, 'Another tab changed this site. Reload to review the latest version.')
    const holder = siteOwner.get(slug)
    if (holder && holder.owner !== owner) fail(409, 'That address is taken. Choose another.')
    save.run(owner, slug, version, JSON.stringify(project), html, packed)
    if (previous) revoke(owner, previous.version)
    return json({ url: publicLink(slug), slug, version })
  }
  async function handle(req, res) {
    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    try {
      const hostname = (req.headers.host || '').toLowerCase()
      if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\'))
        return res.writeHead(400).end()
      const url = new URL(req.url, origin)
      const path = url.pathname
      const get = req.method === 'GET' || req.method === 'HEAD'
      if (hostname !== base.host) {
        if (domain && portfolioHost(req, res)) return
        if (domain && hostname.endsWith('.' + domain) && path === '/' && get)
          return await serveSite(hostname.slice(0, -domain.length - 1), req, res, url)
        return res.writeHead(404).end()
      }
      if (hosted && get && (path === '/healthz' || path === '/readyz')) {
        const ok = path === '/healthz' || handle.ready()
        return json({ ok }, ok ? 200 : 503)
      }
      if (get && !domain && path.startsWith('/p/')) return await serveSite(path.slice(3), req, res, url)
      res.setHeader('X-Robots-Tag', 'noindex, nofollow')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-src 'self' " +
          (hosted ? (domain ? 'https://*.' + domain : '') : 'http://127.0.0.1:*') +
          "; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      )
      if (get && (path === '/' || path === '/studio/'))
        return res.writeHead(302, { Location: '/studio' }).end()
      if (get && Object.hasOwn(files, path)) return await serveAsset(path, req, res)
      if (get && path.startsWith('/studio/video/')) {
        const match = /^\/studio\/video\/([a-f0-9-]{36})\/([a-f0-9]{32})$/.exec(path)
        const user = match && auth.current(req, res)
        if (!user || !credited.get(user.id, match[1])) return res.writeHead(404).end()
        return await serveVideo(req, res, clones.videos.playback(user.id, match[1])(match[2]))
      }
      if (get && path.startsWith('/studio/template-cover/')) {
        const user = auth.current(req, res)
        const cover = user && catalog.cover(user.id, path.slice('/studio/template-cover/'.length))
        if (!cover) return res.writeHead(404).end()
        return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(cover)
      }
      if (!path.startsWith('/studio/api/') || req.headers['x-studio'] !== '1') return res.writeHead(404).end()
      const action = path.slice('/studio/api/'.length)
      if (!get && (req.method !== 'POST' || req.headers.origin !== origin)) fail(403, 'Invalid origin.')
      if (!get && hosted && ['signup', 'login', 'logout'].includes(action)) {
        const user = await auth.account(action, await readBody(req, 2048), req, res)
        return json({ username: user?.username })
      }
      const user = auth.current(req, res)
      if (!user && action === 'me' && get) return json({ hosted, login: true })
      if (!user) fail(401, 'Sign in to continue.')
      const owner = user.id
      if (get && action === 'templates') return json({ items: catalog.list(owner) })
      if (get && action === 'me') {
        return await profileTask(res, () => {
          const site = published.get(owner)
          const job = flow.job(owner)
          return json({
            hosted,
            curatedOnly,
            capturedOnly,
            username: user.username,
            owner,
            remaining: left(owner),
            ai: extractor ? 'openai' : flow.ai,
            canManageTemplates: catalog.canManage(owner) && (!hosted || !!domain),
            domain,
            job: job?.state === 'working' ? job.id : null,
            site: site
              ? {
                  url: publicLink(site.slug),
                  slug: site.slug,
                  version: site.version,
                  project: JSON.parse(site.project),
                }
              : null,
          })
        })
      }
      if (get && action === 'job') {
        const job = flow.job(owner)
        if (!job || job.id !== url.searchParams.get('id')) fail(404, 'Import expired. Try again.')
        return json(job)
      }
      if (get) return res.writeHead(404).end()
      if (action === 'extract') return json(await extract(owner, await readBody(req, 50000)))
      if (action === 'template-preview')
        return json(await catalog.preview(owner, await readBody(req, 2048), clones, origin))
      if (action === 'template-edit') return json(catalog.edit(owner, await readBody(req, 18000), clones))
      if (action === 'saved' && !hosted && resolveArchive) {
        const { file } = await readBody(req, 2048)
        if (typeof file !== 'string' || !/^[\w.-]+\.zip$/.test(file)) fail(400, 'Choose a saved ZIP.')
        let archive
        try {
          archive = await archiveDigest(resolveArchive(file))
        } catch {
          fail(404, 'This ZIP is no longer available. Choose a different saved build.')
        }
        return json({ archive, matched: clones.matched(owner, archive) })
      }
      if (action === 'video') {
        const generation = url.searchParams.get('generation')
        if (!credited.get(owner, generation)) clones.lookup(owner, generation)
        return json(await clones.videos.upload(owner, generation, req))
      }
      if (action === 'export') {
        return await downloadQueue(async () => {
          if (req.destroyed && !req.complete) return
          const body = await readBody(req, 1500000)
          if (!res.destroyed) return download(owner, body, res)
        })
      }
      if (action === 'play') {
        const { id } = await readBody(req, 2048)
        const view = await clones.view(owner, id, origin)
        if (view.textOnly) view.extracted = !!extracted.get(owner, id)
        return json(view)
      }
      if (action === 'prepare') return json(flow.prepare(owner, await readBody(req, 18000)))
      if (action === 'import') return json(flow.generate(owner, await readBody(req, 135000)))
      // Owners should be able to revoke a link even when every upload slot is occupied.
      if (action === 'unpublish') {
        const body = await readBody(req, 4096)
        return await profileTask(res, () => publish(action, owner, body, json))
      }
      if (action !== 'publish') return res.writeHead(404).end()
      return await publishQueue(async () => {
        if (req.destroyed && !req.complete) return
        const body = await readBody(req, 1500000)
        return profileTask(res, () => publish(action, owner, body, json))
      })
    } catch (error) {
      if (res.headersSent) return res.end()
      if (error instanceof QueueFullError) {
        res.setHeader('Retry-After', '5')
        return json({ error: 'Studio is busy. Please try again shortly.' }, 429)
      }
      const known = [400, 401, 403, 404, 409, 413, 415, 429, 503].includes(error.status)
      return json(
        { error: known ? error.message : 'Could not finish the request. Please try again.' },
        known ? error.status : 500,
      )
    }
  }
  let closed = false,
    draining = false
  handle.warm = serveAsset.warm
  handle.ready = () => {
    if (closed || draining || (!capturedOnly && !flow.ai)) return false
    try {
      probe.get()
      return true
    } catch {
      return false
    }
  }
  handle.drain = async () => {
    draining = true
    // A just-completed match may still be waiting for its first client poll.
    const pending = [...flow.jobs.values()].some((job) => job.state === 'working' || job.state === 'done')
    await flow.drain()
    await Promise.allSettled(extracting.values())
    return pending
  }
  handle.close = () => {
    if (closed) return
    closed = true
    visitors.clear()
    clones.close()
    flow.close()
    db.close()
  }
  return handle
}
