import { createReadStream } from 'node:fs'
import { createInflateRaw } from 'node:zlib'
import http from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { openPromise } from 'yauzl'
import mime from 'mime-types'
import { linkPage } from './playback-assets.mjs'
import { repairElementorMotion } from './elementor-motion.mjs'
import { repairStiffScroll } from './scroll-compat.mjs'
import { savedSceneStill } from './saved-scene.mjs'
import { createQueue } from './queue.mjs'

const sessions = new Map()
const maxPlaybacks = 256
const catalogQueue = createQueue(6, maxPlaybacks)
const pageQueue = createQueue(6, maxPlaybacks)
const portfolioArchives = new Map()
let pending = 0
const maxIdle = 4 * 60 * 1000
const expire = setInterval(() => {
  for (const s of sessions.values()) if (Date.now() - s.used > maxIdle) s.close()
}, 15000)
expire.unref()

// Retain the production HTML for React-only pages. No archive code is run by the preview server.
export async function saveRenderedPages(base, pages, put) {
  for (let i = 1; i <= pages.length; i++) {
    const response = await fetch(base + (i === 1 ? '/' : '/page-' + i), {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw Error('Missing rendered page')
    const html = (await response.text())
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<link\b[^>]*href="\/_next\/[^"]+"[^>]*>/gi, '')
    put('reference/preview-' + i + '.html', html)
  }
}

const sourceFile =
  /^(?:(?:components|pages)\/[\w./-]+\.(?:jsx?|tsx?)|public\/__capture\/page-\d+\.html|(?:next|postcss)\.config\.mjs|(?:package|capture|quality)\.json|styles\.css|TOUR\.md|public\/(?:index|page-\d+)\.css)$/
async function read(s, name, limit) {
  return (await readBytes(s, name, limit)).toString('utf8')
}
async function readBytes(s, name, limit) {
  const entry = s.entries.get(name)
  if (!entry || entry.uncompressedSize > limit) throw Error('File too large or missing')
  const chunks = []
  let length = 0
  for await (const data of await s.zip.openReadStreamPromise(entry)) {
    length += data.length
    if (length > limit) throw Error('File too large')
    chunks.push(data)
  }
  return Buffer.concat(chunks)
}
// Share only the unpersonalized, immutable HTML. Keep the parent origin,
// injected script, video permissions and reader token private to each session.
const homePages = new Map()
const maxHomeBytes = 48 * 1024 * 1024
let homeBytes = 0
function forgetHome(archive) {
  const cached = homePages.get(archive)
  if (cached) {
    homeBytes -= cached.length
    homePages.delete(archive)
  }
}
function homePage(archive) {
  const cached = homePages.get(archive)
  if (cached) {
    homePages.delete(archive)
    homePages.set(archive, cached)
    return cached
  }
  if (!archive.loading) {
    archive.loading = pageQueue(async () => {
      const name = archive.routes.get('/')
      const bytes = archive.linked.get(name) || (await readBytes(archive, name, 8_000_000))
      // Latin-1 gives a one-to-one byte offset even when UTF-8 text precedes the head.
      const head = /<head(?:\s[^>]*)?>/i.exec(bytes.toString('latin1'))
      const at = head ? head.index + head[0].length : 0
      const page = { before: bytes.subarray(0, at), after: bytes.subarray(at), length: bytes.length }
      if (archive.zip.isOpen) {
        while (homeBytes + page.length > maxHomeBytes && homePages.size)
          forgetHome(homePages.keys().next().value)
        homePages.set(archive, page)
        homeBytes += page.length
      }
      return page
    }).finally(() => {
      archive.loading = undefined
    })
  }
  return archive.loading
}
function sendPage(res, page, script, range) {
  const [start, end] = range || [0, page.length + script.length - 1]
  let offset = 0
  for (const chunk of [page.before, script, page.after]) {
    if (chunk.length && offset <= end && offset + chunk.length > start)
      res.write(chunk.subarray(Math.max(0, start - offset), end - offset + 1))
    offset += chunk.length
  }
  res.end()
}
export function partial(range, length) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!match || !length || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(length - 1, Number(match[2])) : length - 1
  return start <= end ? [start, end] : null
}
async function serve(s, req, res) {
  const deny = (code = 403) => {
    res.writeHead(code, { 'Content-Type': 'text/plain' })
    res.end(code === 404 ? 'This page or file was not captured.' : 'Unavailable')
  }
  if (
    req.headers.host?.toLowerCase() !== s.host ||
    !['GET', 'HEAD'].includes(req.method) ||
    req.headers['service-worker']
  )
    return deny()
  const url = new URL(req.url, s.base)
  if (url.origin !== s.base) return deny()
  const dest = req.headers['sec-fetch-dest']
  const internal = req.headers['sec-fetch-site'] === 'same-origin'
  if (!internal && !(dest === 'iframe' && url.searchParams.get('preview') === s.key)) return deny()
  if (dest === 'document' || dest === 'serviceworker') return deny()
  if (s.portfolio) {
    if (dest === 'iframe' && (url.pathname !== '/' || url.searchParams.get('preview') !== s.key))
      return deny()
    s.used = Date.now()
    if (internal && url.pathname === '/__normie-ping') return res.writeHead(204).end()
  }
  if (s.budget && --s.budget.requests < 0) return deny(429)
  let path
  try {
    path = decodeURIComponent(url.pathname)
  } catch {
    return deny(400)
  }
  if (path.includes('\\') || path.includes('\0') || path.includes('/../')) return deny(400)
  let video
  if (s.portfolio && path.startsWith('/__normie-video/')) {
    if (!internal || dest !== 'video') return deny()
    video = s.portfolio.getVideo(path.slice('/__normie-video/'.length))
    if (!video) return deny(404)
  }
  const route = s.archive.routes.get(path) || s.archive.routes.get(path.replace(/\/$/, ''))
  const file = route || 'public' + path
  const entry = s.archive.entries.get(file)
  if (!video && (!entry || entry.uncompressedSize > 512 * 1024 * 1024)) return deny(404)
  const decoder = file === 'public/__capture/classic-worker.js'
  const scripts = s.archive.interactive ? "'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:" : "'none'"
  const policy = decoder
    ? "default-src 'none'; script-src 'self' blob: 'unsafe-eval'; connect-src 'self' blob:; worker-src 'none'; frame-ancestors 'none'"
    : "default-src 'none'; script-src " +
      scripts +
      "; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; base-uri 'self'; frame-ancestors " +
      s.parent +
      "; form-action 'none'; sandbox allow-scripts allow-same-origin"
  const override = s.archive.linked.get(file)
  const home = !video && s.portfolio && file === s.archive.routes.get('/') ? await homePage(s.archive) : null
  if (s.closed) return deny(404)
  const length = home
    ? home.length + s.inject.length
    : (video?.length ?? override?.length ?? entry.uncompressedSize)
  const type = video?.type || mime.lookup(file) || 'application/octet-stream'
  const headers = {
    'Content-Security-Policy': policy,
    'Content-Type': mime.contentType(type) || type,
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy':
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=()',
    'Accept-Ranges': 'bytes',
    'Content-Length': length,
  }
  let bounds
  if (req.headers.range) {
    bounds = partial(req.headers.range, length)
    if (!bounds) {
      res.setHeader('Content-Range', 'bytes */' + length)
      return deny(416)
    }
    headers['Content-Range'] = 'bytes ' + bounds.join('-') + '/' + length
    headers['Content-Length'] = bounds[1] - bounds[0] + 1
  }
  if (s.budget) {
    s.budget.bytes -= headers['Content-Length']
    if (s.budget.bytes < 0 || headers['Content-Length'] > 40_000_000) return deny(413)
  }
  res.writeHead(bounds ? 206 : 200, headers)
  if (req.method === 'HEAD' || length === 0) return res.end()
  if (video) {
    const range = bounds ? { start: bounds[0], end: bounds[1] } : {}
    return pipeline(createReadStream(video.file, range), res)
  }
  if (home) return sendPage(res, home, s.inject, bounds)
  if (override) return res.end(bounds ? override.subarray(bounds[0], bounds[1] + 1) : override)
  // Media requests frequently abort while another ZIP entry is being read.
  // Use independent cancellable file streams instead of the shared ZIP reader queue.
  if (entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod) || !entry.compressedSize)
    throw Error('Unsupported compression')
  const { fileDataStart: start } = await (entry.dataOffset ??= s.archive.zip.readLocalFileHeaderPromise(
    entry,
    {
      minimal: true,
    },
  ))
  if (res.destroyed) return
  // Studio stores compressed media verbatim. Seek directly to the requested
  // byte instead of reading and discarding the entire prefix of every video.
  if (entry.compressionMethod === 0) {
    const [first, last] = bounds || [0, length - 1]
    return pipeline(createReadStream(s.archive.file, { start: start + first, end: start + last }), res)
  }
  const input = createReadStream(s.archive.file, { start, end: start + entry.compressedSize - 1 })
  const streams = entry.compressionMethod === 8 ? [input, createInflateRaw()] : [input]
  bounds ??= [0, length - 1]
  async function* slice(chunks) {
    const [start, end] = bounds
    let offset = 0
    for await (const chunk of chunks) {
      if (offset + chunk.length > start) yield chunk.subarray(Math.max(0, start - offset), end + 1 - offset)
      offset += chunk.length
      if (offset > end) break
    }
  }
  return pipeline(...streams, slice, res)
}
async function catalog(file) {
  const zip = await openPromise(file, { autoClose: false, strictFileNames: true })
  const s = {
    file,
    zip,
    entries: new Map(),
    routes: new Map(),
    linked: new Map(),
    users: new Set(),
  }
  try {
    if (zip.entryCount > 30000) throw Error('Too many files')
    for await (const entry of zip.eachEntry()) s.entries.set(entry.fileName, entry)
    zip.on('error', () => {
      for (const user of s.users) user.close()
      zip.close()
    })
    s.interactive = s.entries.has('public/__capture/page-1.html')
    s.pages = []
    for (let i = 1; i <= 5; i++) {
      const name = s.interactive ? 'public/__capture/page-' + i + '.html' : 'reference/preview-' + i + '.html'
      if (!s.entries.has(name)) break
      const route = i === 1 ? '/' : '/page-' + i
      s.routes.set(route, name)
      s.pages.push(route)
    }
    if (s.interactive && s.entries.has('capture.json')) {
      const manifest = JSON.parse(await read(s, 'capture.json', 16777216))
      s.linkedAssets = manifest.linkedAssets === true
      for (const { source, destination } of manifest.routes || []) {
        if (/^\/__capture\/page-[1-5]\.html$/.test(destination)) s.routes.set(source, 'public' + destination)
      }
      for (const [source, destination] of Object.entries(manifest.assetRoutes || {})) {
        if (typeof destination === 'string' && destination.startsWith('/'))
          s.routes.set(source, 'public' + destination)
      }
    }
    // Older exports have the source URL in TOUR.md. Repair only in memory,
    // without modifying the saved ZIP, its source viewer or its quality report.
    if (s.interactive && !s.linkedAssets && s.entries.has('TOUR.md')) {
      const tour = await read(s, 'TOUR.md', 65536).catch(() => '')
      const sources = [...tour.matchAll(/^- (https?:\/\/\S+) → (\/(?:page-[2-5])?) ·/gm)]
      for (const [, base, route] of sources.slice(0, 5)) {
        const name = s.routes.get(route)
        if (!URL.canParse(base) || !/^public\/__capture\/page-[1-5]\.html$/.test(name)) continue
        const raw = await read(s, name, 3000000).catch(() => '')
        if (!raw) continue
        const fixed = linkPage(raw, base, (path) => s.entries.has('public' + path) || s.routes.has(path))
        if (fixed.html !== raw) s.linked.set(name, Buffer.from(fixed.html))
        if (fixed.repaired) s.repaired = true
      }
    }
    // Some ZIPs have local media and inline CSS but only external Elementor
    // scripts. Keep the original ZIP untouched and repair isolated playback.
    if (s.interactive && [...s.entries.keys()].some((name) => name.includes('/wp-content/'))) {
      for (const route of s.pages) {
        const name = s.routes.get(route)
        if (!/^public\/__capture\/page-[1-5]\.html$/.test(name)) continue
        const raw = s.linked.get(name)?.toString() || (await read(s, name, 8_000_000).catch(() => ''))
        const fixed = repairElementorMotion(raw)
        if (fixed.repaired) {
          s.linked.set(name, Buffer.from(fixed.html))
          s.repaired = true
          if (route === '/') s.elementorMotion = true
        }
      }
    }
    if (s.interactive && s.entries.has('public/js/vars.js') && s.entries.has('public/js/main-stiff.js')) {
      const tour = await read(s, 'TOUR.md', 65536).catch(() => '')
      const source = tour.match(/^- (https?:\/\/\S+) → \/ ·/m)?.[1]
      const intro = repairStiffScroll(
        source,
        await read(s, 'public/js/vars.js', 16_384).catch(() => ''),
        await read(s, 'public/js/main-stiff.js', 65_536).catch(() => ''),
      )
      if (intro) {
        s.linked.set('public/js/vars.js', intro)
        s.repaired = s.stiffScroll = true
      }
    }
    if (s.interactive && s.routes.get('/') === 'public/__capture/page-1.html') {
      const still = await savedSceneStill(s.entries, s.routes, (name, limit) => readBytes(s, name, limit))
      if (still) {
        s.linked.set(s.routes.get('/'), still)
        s.still = true
      }
    }
    s.code = [...s.entries.keys()].filter((name) => sourceFile.test(name)).sort()
    return s
  } catch (error) {
    zip.close()
    throw error
  }
}

// Only content-addressed portfolio ZIPs are immutable. Re-read ordinary
// downloads and temporary verification files each time the user opens them.
async function open(file, parent, portfolio) {
  let lease
  if (portfolio) {
    lease = portfolioArchives.get(file)
    if (!lease) {
      lease = { loading: catalogQueue(() => catalog(file)), refs: 0 }
      portfolioArchives.set(file, lease)
    }
    lease.refs++
  }
  let archive
  try {
    archive = await (lease?.loading || catalog(file))
  } catch (error) {
    if (lease && !--lease.refs) portfolioArchives.delete(file)
    throw error
  }
  const s = { archive, parent, portfolio, key: randomUUID(), used: Date.now() }
  archive.users.add(s)
  s.close = () => {
    if (s.closed) return
    s.closed = true
    sessions.delete(s.key)
    if (portfolio) {
      playbackHosts.delete(s.host)
      if (playbacks.get(portfolio.id) === portfolio) playbacks.delete(portfolio.id)
    }
    s.server?.close()
    s.server?.closeAllConnections()
    archive.users.delete(s)
    if (!lease || !--lease.refs) {
      if (lease) portfolioArchives.delete(file)
      forgetHome(archive)
      archive.zip.close()
    }
  }
  try {
    if (portfolio) {
      if (portfolio.revoked) throw revoked()
      if (!s.archive.interactive || !s.archive.pages.length) throw Error('Missing interactive capture')
      await homePage(archive)
      const code =
        typeof portfolio.script === 'function'
          ? portfolio.script(await read(archive, 'components/index/BlockDiv1.jsx', 4_000_000).catch(() => ''))
          : portfolio.script
      s.inject = Buffer.from('<script>' + code + '</script>')
      portfolio.script = undefined
      if (portfolio.revoked || s.closed) throw revoked()
    }
    if (portfolio?.domain) {
      s.host = 'play-' + s.key + '.' + portfolio.domain
      s.base = 'https://' + s.host
      playbackHosts.set(s.host, s)
    } else if (s.archive.pages.length) {
      s.server = http.createServer((req, res) => serve(s, req, res).catch(() => res.destroy()))
      s.server.listen(0, '127.0.0.1')
      await once(s.server, 'listening')
      s.host = '127.0.0.1:' + s.server.address().port
      s.base = 'http://' + s.host
    }
    if (portfolio?.revoked || s.closed) throw revoked()
    if (portfolio) portfolio.close = s.close
    sessions.set(s.key, s)
    return {
      key: s.key,
      base: s.base,
      pages: s.archive.pages,
      code: s.archive.code,
      interactive: s.archive.interactive,
      repaired: !!s.archive.repaired,
      elementorMotion: !!s.archive.elementorMotion,
      stiffScroll: !!s.archive.stiffScroll,
      ...(s.archive.still ? { still: true } : {}),
    }
  } catch (error) {
    s.close()
    throw error
  }
}

// Dedicated origins keep captured scripts outside the editor and public
// portfolio shell. Keep unpublished uploads off visitor playback origins,
// even on localhost where the editor and public page have the same parent.
const playbacks = new Map(),
  playbackHosts = new Map()
const revoked = () => Object.assign(Error('This portfolio is no longer available.'), { status: 404 })

// Cached visitor shells can only be reused while their exact origin and
// unpredictable preview token still refer to the current session.
export function touchPortfolio(url) {
  if (typeof url !== 'string') return false
  const s = sessions.get(url.slice(-36))
  if (!s?.portfolio || s.portfolio.revoked || url !== s.base + '/?preview=' + s.key) return false
  s.used = Date.now()
  return true
}
export function portfolioHost(req, res) {
  const session = playbackHosts.get(req.headers.host?.toLowerCase())
  if (!session) return false
  serve(session, req, res).catch(() => res.destroy())
  return true
}
export async function playPortfolio(file, parent, { domain, script, generation, owner, version, getVideo }) {
  const id = JSON.stringify([file, domain, parent, owner, generation, version])
  let portfolio = playbacks.get(id)
  if (!portfolio) {
    if (playbacks.size >= maxPlaybacks)
      throw Object.assign(Error('Playback is busy. Please try again shortly.'), { status: 503 })
    portfolio = { id, file, domain, script, owner, version, getVideo }
    playbacks.set(id, portfolio)
    portfolio.loading = open(file, parent, portfolio).catch((error) => {
      if (playbacks.get(id) === portfolio) playbacks.delete(id)
      throw error
    })
  }
  const playback = await portfolio.loading
  const url = playback.base + '/?preview=' + playback.key
  if (!touchPortfolio(url)) throw revoked()
  return url
}
export function closePortfolios(directory, owner, version) {
  for (const session of playbacks.values()) {
    if (
      session.file.startsWith(directory) &&
      (!owner || (session.owner === owner && session.version === version))
    ) {
      session.revoked = true
      session.close?.()
    }
  }
}

// Internal, short-lived playback for inspecting a saved build. ZIP entries
// and the listener stay private to the preview server.
export async function withArchivePreview(file, parent, inspect) {
  const preview = await open(file, parent)
  const session = sessions.get(preview.key)
  try {
    if (!preview.base) throw Error('This archive has no playable pages.')
    // The browser bridge buffers each response. Limit repeated reads to the
    // same aggregate budget as the hosted clone builder.
    session.budget = { requests: 1800, bytes: 240_000_000 }
    const quality = JSON.parse(await read(session.archive, 'quality.json', 4194304))
    const tour = await read(session.archive, 'TOUR.md', 65536)
    const snapshot = () => read(session.archive, 'components/index/BlockDiv1.jsx', 4_000_000).catch(() => '')
    return await inspect({ ...preview, quality: quality.summary, tour, snapshot })
  } finally {
    session.close()
  }
}

export async function previewAPI(req, u, origin, resolve, send) {
  if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['x-local'] !== '1')
    return send({}, undefined, 403)
  const op = u.searchParams.get('action')
  if (op === 'open') {
    let active = pending
    for (const session of sessions.values()) if (!session.portfolio) active++
    if (active >= 10) return send({ error: 'Close an unused preview and try again.' }, undefined, 429)
    const file = u.searchParams.get('file')
    if (!/^[\w.-]+\.zip$/.test(file)) return send({ error: 'Invalid project name' }, undefined, 400)
    pending++
    try {
      return send(await open(resolve(file), origin))
    } catch {
      return send({ error: 'Cannot open this archive. Check the ZIP or create a new build.' }, undefined, 400)
    } finally {
      pending--
    }
  }
  const s = sessions.get(u.searchParams.get('key'))
  if (!s || s.portfolio) return send({ error: 'Preview expired. Reopen it to continue.' }, undefined, 410)
  s.used = Date.now()
  if (op === 'close') s.close()
  else if (op === 'code') {
    const name = u.searchParams.get('name')
    if (!s.archive.code.includes(name)) return send({ error: 'Unknown source file' }, undefined, 404)
    if (s.archive.entries.get(name).uncompressedSize > 2 * 1024 * 1024)
      return send({ error: 'This file exceeds 2 MB. Download the ZIP to read it.' }, undefined, 413)
    return send({ text: await read(s.archive, name, 2097152) })
  } else if (op !== 'keep') return send({}, undefined, 400)
  return send({ ok: true })
}
