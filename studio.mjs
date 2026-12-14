import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { minify } from 'terser'
import { createAuth } from './studio-auth.mjs'
import { mapResume } from './resume.mjs'
import { readReference } from './reference.mjs'
import { captureQueue, createQueue } from './queue.mjs'
import { cleanProject } from './portfolio/model.mjs'
import { renderPage } from './portfolio/render.mjs'
import { animate } from './portfolio/motion.mjs'

const root = import.meta.dirname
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
  '/studio/files.mjs': 'portfolio/files.mjs',
  '/studio/model.mjs': 'portfolio/model.mjs',
  '/studio/render.mjs': 'portfolio/render.mjs',
  '/studio/motion.mjs': 'portfolio/motion.mjs',
  '/studio/pdf.min.mjs': 'node_modules/pdfjs-dist/build/pdf.min.mjs',
  '/studio/pdf.worker.min.mjs': 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
  '/studio/zip.mjs': 'node_modules/fflate/esm/browser.js',
  '/studio/sans.woff2': 'node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2',
  '/studio/mark.svg': 'normie.svg',
}

function fail(status, message) {
  throw Object.assign(Error(message), { status })
}
async function readBody(req, limit) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Expected JSON.')
  if (Number(req.headers['content-length']) > limit) fail(413, 'This request is too large.')
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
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
  return async (path, req, res) => {
    if (!cache.has(path)) {
      const filename = files[path]
      let data = readFileSync(join(root, filename))
      const mime = path.endsWith('.mjs')
        ? 'text/javascript'
        : filename.endsWith('.css')
          ? 'text/css'
          : filename.endsWith('.svg')
            ? 'image/svg+xml'
            : filename.endsWith('.woff2')
              ? 'font/woff2'
              : 'text/html'
      if (filename.startsWith('portfolio/') && filename.endsWith('.mjs')) {
        data = Buffer.from((await minify(data.toString(), { module: true })).code)
      }
      cache.set(path, { mime, data, packed: gzipSync(data), tag: '"' + hash(data) + '"' })
    }
    const { mime, data, packed, tag } = cache.get(path)
    res.setHeader('ETag', tag)
    res.setHeader('Cache-Control', 'private, no-cache')
    res.setHeader('Vary', 'Accept-Encoding')
    if (req.headers['if-none-match'] === tag) {
      res.writeHead(304)
      return res.end()
    }
    res.setHeader('Content-Type', mime)
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '') && packed.length < data.length) {
      res.setHeader('Content-Encoding', 'gzip')
      return res.end(packed)
    }
    res.end(data)
  }
}

// Only cache public design measurements. No résumé, user identity or URL enters the cache.
function designReader(read) {
  const cache = new Map()
  const pending = new Map()
  return (address, position) => {
    const key = hash(address)
    const previous = cache.get(key)
    if (previous?.until > Date.now()) return Promise.resolve(previous.data)
    if (!pending.has(key)) {
      const task = captureQueue(() => read(address), position)
        .then((data) => {
          cache.delete(key)
          cache.set(key, { data, until: Date.now() + 600000 })
          if (cache.size > 128) cache.delete(cache.keys().next().value)
          return data
        })
        .finally(() => pending.delete(key))
      pending.set(key, task)
    }
    return pending.get(key)
  }
}

export function createStudio({ origin, domain = '', directory, read = readReference, mapper = mapResume }) {
  const base = new URL(origin)
  const hosted = base.protocol === 'https:'
  if (directory !== ':memory:') mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(directory === ':memory:' ? directory : join(directory, 'studio.sqlite'))
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS import_receipts(owner TEXT NOT NULL, request TEXT NOT NULL, month TEXT NOT NULL,
      PRIMARY KEY(owner,request));
    CREATE INDEX IF NOT EXISTS receipt_period ON import_receipts(owner,month);
    CREATE TABLE IF NOT EXISTS sites(owner TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, version TEXT NOT NULL,
      project TEXT NOT NULL, html BLOB NOT NULL, packed BLOB NOT NULL);`)
  const auth = createAuth(db, { hosted })
  const used = db.prepare('SELECT COUNT(*) AS used FROM import_receipts WHERE owner=? AND month=?')
  const credited = db.prepare('SELECT 1 FROM import_receipts WHERE owner=? AND request=?')
  const spend = db.prepare('INSERT INTO import_receipts VALUES (?,?,?)')
  const published = db.prepare('SELECT slug,version,project FROM sites WHERE owner=?')
  const siteOwner = db.prepare('SELECT owner FROM sites WHERE slug=?')
  const live = db.prepare(
    'SELECT version,CASE WHEN ? THEN packed ELSE html END AS bytes FROM sites WHERE slug=?',
  )
  const save = db.prepare(`INSERT INTO sites VALUES (?,?,?,?,?,?) ON CONFLICT(owner) DO UPDATE SET
    slug=excluded.slug,version=excluded.version,project=excluded.project,html=excluded.html,packed=excluded.packed`)
  const remove = db.prepare('DELETE FROM sites WHERE owner=?')
  const month = () => new Date().toISOString().slice(0, 7)
  const left = (owner, period = month()) => creditLimit - (used.get(owner, period)?.used || 0)
  const publicLink = (slug) => (domain ? 'https://' + slug + '.' + domain : origin + '/p/' + slug)
  const serveAsset = assets()
  const readDesign = designReader(read)
  const aiQueue = createQueue(3)
  const jobs = new Map()
  const script = '(' + animate.toString().replaceAll('\r\n', '\n') + ')(document)'
  const digest = hash(script)
  const expiry = setInterval(() => {
    for (const [owner, job] of jobs) if (job.expires < Date.now()) jobs.delete(owner)
  }, 60000)
  expiry.unref()

  function start(owner, body) {
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    const useAI = Boolean(text && body.useAI === true && process.env.OPENAI_API_KEY?.trim())
    const url = typeof body.url === 'string' ? body.url.trim() : ''
    if (!text) fail(400, 'Upload a résumé or paste your portfolio details to create a draft.')
    if (url.length > 4096 || text.length > 32000) fail(400, 'Use a shorter résumé or URL.')
    if (typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.requestId))
      fail(400, 'Invalid request ID.')
    const last = jobs.get(owner)
    if (last && last.id === body.requestId) return last
    if (credited.get(owner, body.requestId)) fail(409, 'This import has already completed.')
    if (last?.state === 'working') fail(409, 'Your previous import is still running.')
    if (jobs.size >= 512 && !last) fail(429, 'Too many imports. Try again shortly.')
    const period = month()
    if ((url || useAI) && !left(owner, period))
      fail(429, 'All 10 credits used. You can still edit, use local matching and publish.')
    const job = { id: body.requestId, state: 'working', status: 'Matching résumé' }
    jobs.set(owner, job)
    async function run() {
      let design
      if (url) {
        job.status = 'Reading design'
        design = await readDesign(url, (position) => {
          job.status = 'Queued for design import · ' + position
        })
      }
      job.status = 'Matching résumé'
      const result = useAI ? await aiQueue(() => mapper(text, { useAI: true })) : await mapper(text)
      if (url || result.mode === 'openai') spend.run(owner, body.requestId, period)
      if (text) job.hasResume = true
      Object.assign(job, { state: 'done', design, ...result, remaining: left(owner) })
    }
    run()
      .catch((error) => {
        job.state = 'failed'
        job.message = error.message.startsWith('Queue full')
          ? error.message
          : 'Could not import that design. Check the URL or clear it to use a template. No credit used.'
      })
      .finally(() => {
        job.expires = Date.now() + 180000
      })
    return job
  }

  function serveSite(slug, req, res) {
    if (!validSlug.test(slug)) return res.writeHead(404).end()
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '')
    const row = live.get(Number(gzip), slug)
    if (!row) return res.writeHead(404).end()
    const tag = '"' + row.version + '"'
    res.setHeader('ETag', tag)
    res.setHeader('Vary', 'Accept-Encoding')
    res.setHeader('Cache-Control', 'public, no-cache')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    const publishedHash = row.version.split('.')[1] || digest
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'sha256-${publishedHash}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    )
    if (req.headers['if-none-match'] === tag) return res.writeHead(304).end()
    if (gzip) res.setHeader('Content-Encoding', 'gzip')
    res.end(row.bytes)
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
      const hostname = req.headers.host || ''
      const url = new URL(req.url, origin)
      const path = url.pathname
      const get = req.method === 'GET' || req.method === 'HEAD'
      if (hostname !== base.host) {
        if (domain && hostname.endsWith('.' + domain) && path === '/' && get)
          return serveSite(hostname.slice(0, -domain.length - 1), req, res)
        return res.writeHead(404).end()
      }
      if (get && !domain && path.startsWith('/p/')) return serveSite(path.slice(3), req, res)
      res.setHeader('X-Robots-Tag', 'noindex, nofollow')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; frame-src 'self'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      )
      if (get && (path === '/' || path === '/studio/'))
        return res.writeHead(302, { Location: '/studio' }).end()
      if (get && Object.hasOwn(files, path)) return await serveAsset(path, req, res)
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
      if (get && action === 'me') {
        const site = published.get(owner)
        return json({
          hosted,
          username: user.username,
          owner,
          remaining: left(owner),
          ai: !!process.env.OPENAI_API_KEY?.trim(),
          domain,
          job: jobs.get(owner)?.state === 'working' ? jobs.get(owner).id : null,
          site: site
            ? {
                url: publicLink(site.slug),
                slug: site.slug,
                version: site.version,
                project: JSON.parse(site.project),
              }
            : null,
        })
      }
      if (get && action === 'job') {
        const job = jobs.get(owner)
        if (!job || job.id !== url.searchParams.get('id')) fail(404, 'Import expired. Try again.')
        return json(job)
      }
      if (get) return res.writeHead(404).end()
      if (action === 'import') return json(start(owner, await readBody(req, 135000)))
      if (!['publish', 'unpublish'].includes(action)) return res.writeHead(404).end()
      const body = await readBody(req, 1500000)
      const previous = published.get(owner)
      if ((previous?.version ?? null) !== body.version)
        fail(409, 'Another tab changed this site. Reload to review the latest version.')
      if (action === 'unpublish') {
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
      let project
      try {
        project = cleanProject(body.project)
      } catch {
        fail(400, 'Check your images, links and field lengths.')
      }
      if (!project.fields.name || !project.fields.headline)
        fail(400, 'Add your name and headline before publishing.')
      const animated = !project.fields.portrait && ['webgl', 'ambient'].includes(project.theme.motion)
      const html = Buffer.from(renderPage(project, animated ? script : ''))
      const version = randomUUID() + '.' + digest
      save.run(owner, slug, version, JSON.stringify(project), html, gzipSync(html, { level: 3 }))
      return json({ url: publicLink(slug), slug, version })
    } catch (error) {
      if (res.headersSent) return res.end()
      const known = [400, 401, 403, 404, 409, 413, 415, 429, 503].includes(error.status)
      return json(
        { error: known ? error.message : 'Could not finish the request. Please try again.' },
        known ? error.status : 500,
      )
    }
  }
  handle.close = () => {
    clearInterval(expiry)
    db.close()
  }
  return handle
}
