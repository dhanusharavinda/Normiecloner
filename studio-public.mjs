import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { mountClone } from './portfolio/clone-view.mjs'
import { escape } from './portfolio/render.mjs'
import { touchPortfolio } from './preview-server.mjs'
import { createQueue } from './queue.mjs'

const compress = promisify(gzip)
const player = mountClone.toString().replaceAll('\r\n', '\n')
const revoked = () => Object.assign(Error('Publication changed.'), { status: 404 })

function render(view, project) {
  const data = JSON.stringify({ view, project }).replaceAll('<', '\\u003c')
  const script =
    'const {view,project}=' +
    data +
    ';(' +
    player +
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
  const policy =
    "default-src 'none'; script-src 'sha256-" +
    createHash('sha256').update(script).digest('base64') +
    "'; style-src 'unsafe-inline'; frame-src " +
    new URL(view.url).origin +
    "; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  return { url: view.url, policy, html: Buffer.from(html) }
}

// Cache only visitor responses. An editor or a different publication of the
// same archive must never reuse the visitor's playback token or video access.
export function visitorPages(db, clones, budget = 24 * 1024 * 1024) {
  const read = db.prepare('SELECT project FROM sites WHERE owner=? AND version=?')
  const current = db.prepare('SELECT 1 FROM sites WHERE owner=? AND version=?')
  const cache = new Map(),
    pending = new Map()
  const renders = createQueue(6, 256)
  let bytes = 0

  function forget(version) {
    const item = cache.get(version)
    if (!item) return
    bytes -= item.html.length + item.packed.length
    cache.delete(version)
  }
  async function build({ owner, version }, parent) {
    // Defer reading a potentially large project until a render slot is free.
    const source = read.get(owner, version)
    if (!source) throw revoked()
    const project = JSON.parse(source.project)
    for (const [id, layer] of Object.entries(project.layers || {})) {
      if (!layer.hidden) continue
      project.layers[id] = { hidden: true, add: layer.add, order: layer.order }
      delete project.edits?.[id]
      delete project.imageEdits?.[id]
    }
    const view = await clones.view(owner, project.generation, parent, { project, version })
    const page = render(view, project)
    page.packed = await compress(page.html, { level: 3 })
    // A site may change while opening the archive or compressing the page.
    if (!current.get(owner, version) || !touchPortfolio(page.url)) throw revoked()
    const weight = page.html.length + page.packed.length
    if (weight <= budget) {
      while (cache.size >= 256 || bytes + weight > budget) forget(cache.keys().next().value)
      cache.set(version, page)
      bytes += weight
    }
    return page
  }
  function get(row, parent) {
    const { version } = row
    const saved = cache.get(version)
    if (saved && touchPortfolio(saved.url)) {
      cache.delete(version)
      cache.set(version, saved)
      return saved
    }
    if (saved) forget(version)
    if (!pending.has(version)) {
      pending.set(
        version,
        renders(() => build(row, parent)).finally(() => pending.delete(version)),
      )
    }
    return pending.get(version)
  }
  return {
    get,
    forget,
    clear() {
      cache.clear()
      bytes = 0
    },
  }
}
