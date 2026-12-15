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

const sessions = new Map()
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
function partial(range, length) {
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
  const route = s.routes.get(path) || s.routes.get(path.replace(/\/$/, ''))
  const file = route || 'public' + path
  const entry = s.entries.get(file)
  if (!video && (!entry || entry.uncompressedSize > 512 * 1024 * 1024)) return deny(404)
  const decoder = file === 'public/__capture/classic-worker.js'
  const scripts = s.interactive ? "'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:" : "'none'"
  const policy = decoder
    ? "default-src 'none'; script-src 'self' blob: 'unsafe-eval'; connect-src 'self' blob:; worker-src 'none'; frame-ancestors 'none'"
    : "default-src 'none'; script-src " +
      scripts +
      "; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; base-uri 'self'; frame-ancestors " +
      s.parent +
      "; form-action 'none'; sandbox allow-scripts allow-same-origin"
  const override = s.linked.get(file)
  const length = video?.length ?? override?.length ?? entry.uncompressedSize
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
  if (override) return res.end(bounds ? override.subarray(bounds[0], bounds[1] + 1) : override)
  // Media requests frequently abort while another ZIP entry is being read.
  // Use independent cancellable file streams instead of the shared ZIP reader queue.
  if (entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod) || !entry.compressedSize)
    throw Error('Unsupported compression')
  const { fileDataStart: start } = await s.zip.readLocalFileHeaderPromise(entry, { minimal: true })
  if (res.destroyed) return
  const input = createReadStream(s.file, { start, end: start + entry.compressedSize - 1 })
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
async function open(file, parent, portfolio) {
  const zip = await openPromise(file, { autoClose: false, strictFileNames: true })
  const s = {
    file,
    zip,
    parent,
    entries: new Map(),
    routes: new Map(),
    linked: new Map(),
    key: randomUUID(),
    used: Date.now(),
  }
  s.close = () => {
    sessions.delete(s.key)
    if (s.portfolio) {
      playbackHosts.delete(s.host)
      playbacks.delete(s.portfolio.id)
    }
    s.server?.close()
    s.server?.closeAllConnections()
    zip.close()
  }
  try {
    if (zip.entryCount > 30000) throw Error('Too many files')
    for await (const entry of zip.eachEntry()) s.entries.set(entry.fileName, entry)
    zip.on('error', s.close)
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
    if (portfolio) {
      if (!s.interactive || !s.pages.length) throw Error('Missing interactive capture')
      const name = s.routes.get('/')
      const html = s.linked.get(name)?.toString() || (await read(s, name, 8000000))
      const code =
        typeof portfolio.script === 'function'
          ? portfolio.script(await read(s, 'components/index/BlockDiv1.jsx', 4_000_000).catch(() => ''))
          : portfolio.script
      const inject = '<script>' + code + '</script>'
      const head = /<head(?:\s[^>]*)?>/i
      s.linked.set(
        name,
        Buffer.from(head.test(html) ? html.replace(head, (tag) => tag + inject) : inject + html),
      )
      s.portfolio = portfolio
    }
    if (portfolio?.domain) {
      s.host = 'play-' + s.key + '.' + portfolio.domain
      s.base = 'https://' + s.host
      playbackHosts.set(s.host, s)
    } else if (s.pages.length) {
      s.server = http.createServer((req, res) => serve(s, req, res).catch(() => res.destroy()))
      s.server.listen(0, '127.0.0.1')
      await once(s.server, 'listening')
      s.host = '127.0.0.1:' + s.server.address().port
      s.base = 'http://' + s.host
    }
    sessions.set(s.key, s)
    return {
      key: s.key,
      base: s.base,
      pages: s.pages,
      code: s.code,
      interactive: s.interactive,
      repaired: !!s.repaired,
      elementorMotion: !!s.elementorMotion,
      stiffScroll: !!s.stiffScroll,
      ...(s.still ? { still: true } : {}),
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
export function portfolioHost(req, res) {
  const session = playbackHosts.get(req.headers.host?.toLowerCase())
  if (!session) return false
  serve(session, req, res).catch(() => res.destroy())
  return true
}
export async function playPortfolio(file, parent, { domain, script, generation, owner, version, getVideo }) {
  const id = [file, parent, owner, generation, version].join('\n')
  if (!playbacks.has(id)) {
    if (playbacks.size >= 128)
      throw Object.assign(Error('Playback is busy. Please try again shortly.'), { status: 503 })
    playbacks.set(
      id,
      open(file, parent, { id, domain, script, owner, version, getVideo }).catch((error) => {
        playbacks.delete(id)
        throw error
      }),
    )
  }
  const playback = await playbacks.get(id)
  const session = sessions.get(playback.key)
  session.used = Date.now()
  return playback.base + '/?preview=' + playback.key
}
export function closePortfolios(directory, owner, version) {
  for (const session of sessions.values()) {
    if (
      session.portfolio &&
      session.file.startsWith(directory) &&
      (!owner || (session.portfolio.owner === owner && session.portfolio.version === version))
    )
      session.close()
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
    const quality = JSON.parse(await read(session, 'quality.json', 4194304))
    const tour = await read(session, 'TOUR.md', 65536)
    const snapshot = () => read(session, 'components/index/BlockDiv1.jsx', 4_000_000).catch(() => '')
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
    if (sessions.size - playbacks.size + pending >= 10)
      return send({ error: 'Close an unused preview and try again.' }, undefined, 429)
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
    if (!s.code.includes(name)) return send({ error: 'Unknown source file' }, undefined, 404)
    if (s.entries.get(name).uncompressedSize > 2 * 1024 * 1024)
      return send({ error: 'This file exceeds 2 MB. Download the ZIP to read it.' }, undefined, 413)
    return send({ text: await read(s, name, 2097152) })
  } else if (op !== 'keep') return send({}, undefined, 400)
  return send({ ok: true })
}
