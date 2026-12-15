import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { openPromise } from 'yauzl'
import { Zip, ZipPassThrough } from 'fflate'
import { sceneAsset } from './remote-files.mjs'
import { installClone } from './portfolio/clone-runtime.mjs'
import { limits } from './portfolio/model.mjs'

const home = 'public/__capture/page-1.html'
const policy = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' blob: data:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')
const instructions = Buffer.from(
  '# Interactive portfolio\n\nExtract the whole ZIP. Serve the extracted folder at the root of its own static website. ' +
    'The interactive scripts, fonts and WebGL assets use HTTP paths. Double-clicking index.html can leave parts of the site blank.\n\n' +
    'For local testing with Python 3, open a terminal in this folder and run `python -m http.server 8080 --bind 127.0.0.1`. Open http://127.0.0.1:8080/ in a browser.\n\n' +
    'The site runs JavaScript from the original capture. Keep it on an isolated origin. Check the original assets and any remaining source content before sharing. External services and forms are restricted.\n',
)

function reject() {
  throw Object.assign(
    Error('This capture cannot be exported as a text template. Reopen the template and try again.'),
    { status: 400 },
  )
}

// Do not export the Studio generation, unpublished profile fields, résumé,
// editor records, capture diagnostics or the original site's server files.
function displayData(row, project) {
  const slots = JSON.parse(row.slots).filter((slot) => slot.textOnly && ['text', 'link'].includes(slot.kind))
  if (!slots.length) reject()
  const keys = new Set(['name', 'headline', ...slots.map((slot) => slot.field)])
  // The animated project panel reuses these elements for its second slide.
  if (slots.some((s) => s.selector === '#wTitle')) {
    for (const k of ['title', 'body', 'link']) if (keys.has(k + '1')) keys.add(k + '2')
  }
  const fields = Object.fromEntries(
    [...keys]
      .filter((key) => Object.hasOwn(limits, key) && project.fields[key])
      .map((key) => [key, project.fields[key]]),
  )
  const ids = new Set(slots.map((slot) => slot.id))
  const edits = Object.fromEntries(Object.entries(project.edits || {}).filter(([id]) => ids.has(id)))
  return JSON.stringify({ slots, fields, edits })
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
}

async function personalizedPage(zip, entry, data) {
  if (!entry || entry.uncompressedSize > 8_000_000) reject()
  const chunks = []
  for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk)
  const html = Buffer.concat(chunks).toString('utf8')
  const head = /<head(?:\s[^>]*)?>/i.exec(html)
  if (!head) reject()
  const offset = head.index + head[0].length
  const injection =
    '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><meta name="referrer" content="no-referrer"><script>(' +
    installClone.toString() +
    ')(null,null,null,null,' +
    data +
    ')</script>'
  return Buffer.from(html.slice(0, offset) + injection + html.slice(offset))
}

function assetName(name) {
  if (
    !sceneAsset.test(name) &&
    !/\.(?:m?js|json|css|webmanifest|webp|avif|png|jpe?g|gif|ico|svg|woff2?|ttf|otf|mp4|mp3|ogg|webm|wav|vtt)$/i.test(
      name,
    )
  )
    return
  if (
    name.length > 255 ||
    name
      .split('/')
      .some(
        (part) =>
          !/^[\p{L}\p{N}_@-][\p{L}\p{M}\p{N}\p{Pd}_@.,+~ ()-]*$/u.test(part) ||
          /[. ]$|^(?:con|nul|prn|aux|lpt\d|com\d)(?:\.|$)/i.test(part),
      )
  )
    reject()
  // Normie stores routes owned by Next.js in an isolated folder and
  // rewrites these exact paths. Static hosts can serve them directly.
  return name.replace(/^__source\/(?=_next\/static\/|api\/media\/)/, '')
}

// Repack entries individually, yielding compressed input to the ZIP reader
// and respecting response backpressure even for large captured video files.
async function* pack(zip, index, assets) {
  const chunks = []
  const output = new Zip((error, chunk) => {
    if (error) throw error
    chunks.push(chunk)
  })
  for (const [name, source] of [['index.html', index], ['PORTFOLIO.md', instructions], ...assets]) {
    const file = new ZipPassThrough(name)
    output.add(file)
    if (Buffer.isBuffer(source)) file.push(source, true)
    else {
      for await (const chunk of await zip.openReadStreamPromise(source)) {
        file.push(chunk)
        yield* chunks.splice(0)
      }
      file.push(new Uint8Array(), true)
    }
    yield* chunks.splice(0)
  }
  output.end()
  yield* chunks
}

export async function downloadClone(res, directory, row, project) {
  if (!/^[a-f0-9]{64}$/.test(row.archive) || !row.matched) reject()
  const data = displayData(row, project)
  const zip = await openPromise(join(directory, 'playback', row.archive + '.zip'), {
    autoClose: false,
    strictFileNames: true,
  })
  try {
    if (zip.entryCount > 30000) reject()
    const assets = new Map()
    let page,
      total = 0
    for await (const entry of zip.eachEntry()) {
      if (!entry.fileName.startsWith('public/')) continue
      if (entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod)) reject()
      if (entry.fileName === home) {
        if (page) reject()
        page = entry
        continue
      }
      const name = assetName(entry.fileName.slice(7))
      if (!name) continue
      total += entry.uncompressedSize
      if (assets.has(name) || assets.size >= 10000 || total > 512 * 1024 * 1024) reject()
      assets.set(name, entry)
    }
    const index = await personalizedPage(zip, page, data)
    if (res.destroyed) return
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="portfolio.zip"',
      'Cache-Control': 'private, no-store',
    })
    await pipeline(pack(zip, index, assets), res)
  } finally {
    zip.close()
  }
}
