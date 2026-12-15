import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createClones } from './studio-clones.mjs'
import { portfolioHost } from './preview-server.mjs'
import { mountClone } from './portfolio/clone-view.mjs'
import { gzip as compress, gzipSync } from 'node:zlib'
import { promisify } from 'node:util'
import { minify } from 'terser'
import { createAuth } from './studio-auth.mjs'
import { cloneReader, archiveDigest } from './portfolio-source.mjs'
import { createFlow } from './portfolio-flow.mjs'
import { animatePortrait } from './portfolio/portrait.mjs'
import { hasScene } from './portfolio/layout.mjs'
import { cleanProject } from './portfolio/model.mjs'
import { renderPage, escape } from './portfolio/render.mjs'
import { animate } from './portfolio/motion.mjs'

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
    if (acceptsGzip(req) && packed.length < data.length) {
      res.setHeader('Content-Encoding', 'gzip')
      return res.end(packed)
    }
    res.end(data)
  }
}

export function createStudio({ origin, domain = '', directory, read, mapper, resolveArchive }) {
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
  const auth = createAuth(db, { hosted, qa: base.port === '4187' })
  const probe = db.prepare('SELECT 1 FROM sites LIMIT 1')
  const used = db.prepare('SELECT COUNT(*) AS used FROM import_receipts WHERE owner=? AND month=?')
  const credited = db.prepare('SELECT 1 FROM import_receipts WHERE owner=? AND request=?')
  const spend = db.prepare('INSERT INTO import_receipts VALUES (?,?,?)')
  const published = db.prepare('SELECT slug,version,project FROM sites WHERE owner=?')
  const siteOwner = db.prepare('SELECT owner FROM sites WHERE slug=?')
  const live = db.prepare(
    'SELECT owner,version, CASE WHEN length(html)=0 THEN project ELSE NULL END AS interactive, CASE WHEN ? THEN packed ELSE html END AS bytes FROM sites WHERE slug=?',
  )
  const save = db.prepare(`INSERT INTO sites VALUES (?,?,?,?,?,?) ON CONFLICT(owner) DO UPDATE SET
    slug=excluded.slug,version=excluded.version,project=excluded.project,html=excluded.html,packed=excluded.packed`)
  const remove = db.prepare('DELETE FROM sites WHERE owner=?')
  const month = () => new Date().toISOString().slice(0, 7)
  const left = (owner, period = month()) => creditLimit - (used.get(owner, period)?.used || 0)
  const publicLink = (slug) => (domain ? 'https://' + slug + '.' + domain : origin + '/p/' + slug)
  const serveAsset = assets()
  const clones = createClones(db, directory, domain, spend)
  const flow = createFlow({
    read: read || cloneReader({ hosted, domain, directory, resolveArchive }),
    saveClone: clones.saveClone,
    stageClone: clones.stage,
    hosted,
    mapper,
    left,
    spend,
    credited,
    month,
  })
  const scriptFor = (fn) => '(' + fn.toString().replaceAll('\r\n', '\n') + ')(document)'
  const motionScript = scriptFor(animate)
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
  async function serveSite(slug, req, res) {
    if (!validSlug.test(slug)) return unavailable(res)
    const gzip = acceptsGzip(req)
    const row = live.get(Number(gzip), slug)
    if (!row) return unavailable(res)
    if (row.interactive) {
      const project = JSON.parse(row.interactive)
      // The public player only needs structural state for a removed layer.
      // Keep its individual replacements in the owner's editor.
      for (const [id, layer] of Object.entries(project.layers || {})) {
        if (!layer.hidden) continue
        project.layers[id] = { hidden: true, add: layer.add, order: layer.order }
        delete project.edits?.[id]
        delete project.imageEdits?.[id]
      }
      let view
      try {
        view = await clones.view(row.owner, project.generation, new URL(publicLink(slug)).origin, {
          project,
          version: row.version,
        })
      } catch (error) {
        return unavailable(res, error.status === 404 ? 404 : 503)
      }
      const data = JSON.stringify({ view, project }).replaceAll('<', '\\u003c')
      const script =
        'const {view,project}=' +
        data +
        ';(' +
        mountClone.toString().replaceAll('\r\n', '\n') +
        ')(document.querySelector("main"), view).paint(project,false)'
      const html =
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' +
        escape(project.fields.name + ' | ' + project.fields.headline) +
        '</title><style>body{margin:0}main{display:block;width:100%;height:100dvh}</style></head>' +
        '<body><main>' +
        escape(project.fields.name) +
        '</main><script>' +
        script +
        '</script></body></html>'
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'sha256-" +
          hash(script) +
          "'; style-src 'unsafe-inline'; frame-src " +
          new URL(view.url).origin +
          "; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      )
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader('Vary', 'Accept-Encoding')
      if (gzip) res.setHeader('Content-Encoding', 'gzip')
      return res.end(gzip ? await gzipAsync(html, { level: 3 }) : html)
    }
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
      const hostname = (req.headers.host || '').toLowerCase()
      if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\'))
        return res.writeHead(400).end()
      const url = new URL(req.url, origin)
      const path = url.pathname
      const get = req.method === 'GET' || req.method === 'HEAD'
      if (hostname !== base.host) {
        if (domain && portfolioHost(req, res)) return
        if (domain && hostname.endsWith('.' + domain) && path === '/' && get)
          return await serveSite(hostname.slice(0, -domain.length - 1), req, res)
        return res.writeHead(404).end()
      }
      if (hosted && get && (path === '/healthz' || path === '/readyz')) {
        const ok = path === '/healthz' || handle.ready()
        return json({ ok }, ok ? 200 : 503)
      }
      if (get && !domain && path.startsWith('/p/')) return await serveSite(path.slice(3), req, res)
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
          ai: flow.ai,
          domain,
          job: flow.jobs.get(owner)?.state === 'working' ? flow.jobs.get(owner).id : null,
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
        const job = flow.jobs.get(owner)
        if (!job || job.id !== url.searchParams.get('id')) fail(404, 'Import expired. Try again.')
        return json(job)
      }
      if (get) return res.writeHead(404).end()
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
        clones.lookup(owner, generation)
        return json(await clones.videos.upload(owner, generation, req))
      }
      if (action === 'play') {
        const { id } = await readBody(req, 2048)
        return json(await clones.view(owner, id, origin))
      }
      if (action === 'prepare') return json(flow.prepare(owner, await readBody(req, 18000)))
      if (action === 'import') return json(flow.generate(owner, await readBody(req, 135000)))
      if (!['publish', 'unpublish'].includes(action)) return res.writeHead(404).end()
      const body = await readBody(req, 1500000)
      const previous = published.get(owner)
      if ((previous?.version ?? null) !== body.version)
        fail(409, 'Another tab changed this site. Reload to review the latest version.')
      if (action === 'unpublish') {
        if (previous) clones.revoke(owner, previous.version)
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
      if ((!previous || project.clone) && (!project.generation || !credited.get(owner, project.generation)))
        fail(409, 'Generate a portfolio with your résumé before publishing.')
      if (project.clone) {
        const content = clones.lookup(owner, project.generation)
        clones.videos.validate(owner, project)
        const slots = JSON.parse(content.slots)
        if (
          Object.keys(project.edits).some(
            (id) => !slots.some((slot) => slot.id === id && ['text', 'link'].includes(slot.kind)),
          ) ||
          Object.keys(project.imageEdits).some(
            (id) => !slots.some((slot) => slot.id === id && slot.kind === 'image'),
          )
        )
          fail(400, 'Unknown element in this portfolio.')
        const version = randomUUID()
        save.run(owner, slug, version, JSON.stringify(project), Buffer.alloc(0), Buffer.alloc(0))
        if (previous) clones.revoke(owner, previous.version)
        return json({ url: publicLink(slug), slug, version })
      }
      const animated = !project.fields.portrait && ['webgl', 'ambient'].includes(project.theme.motion)
      const script = hasScene(project) ? portraitScript : animated ? motionScript : ''
      const html = Buffer.from(renderPage(project, script))
      const version = randomUUID() + '.' + hash(script)
      save.run(owner, slug, version, JSON.stringify(project), html, gzipSync(html, { level: 3 }))
      if (previous) clones.revoke(owner, previous.version)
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
  let closed = false,
    draining = false
  handle.ready = () => {
    if (closed || draining || !flow.ai) return false
    try {
      probe.get()
      return true
    } catch {
      return false
    }
  }
  handle.drain = async () => {
    draining = true
    const pending = [...flow.jobs.values()].some((job) => job.state === 'working')
    await flow.drain()
    return pending
  }
  handle.close = () => {
    if (closed) return
    closed = true
    clones.close()
    flow.close()
    db.close()
  }
  return handle
}
