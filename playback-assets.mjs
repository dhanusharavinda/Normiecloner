import { parse } from 'parse5'
import { createHash } from 'node:crypto'
import { sceneAsset } from './remote-files.mjs'

// Only point at files that actually made it into the archive. Keep the public
// URL of Next assets, whose on-disk filenames are hidden behind rewrites.
function resolver(base, has) {
  const page = new URL(base)
  return (value, script = false) => {
    if (!value || value.length > 2048 || /^[#?]/.test(value)) return
    let url, path
    try {
      url = new URL(value, page)
      path = decodeURIComponent(url.pathname)
    } catch {
      return
    }
    if (url.origin !== page.origin || url.username || url.password) return
    if (/^\/\/|[\\\0]|^\/__(?:capture|source|cdn)\//i.test(path) || /%(?:2f|5c|25|2e)/i.test(url.pathname))
      return
    if (script && !/\.m?js$/i.test(path)) return
    if (!has(path)) return
    return url.pathname + url.search + url.hash
  }
}

// Bundlers can embed styles inside a JS module. Limit edits to CSS url()
// tokens, module specifiers and literal scene paths. Leave API calls alone.
export function embeddedURLs(text, resolve, module, collect) {
  const replace = (full, prefix, value) => {
    const css = prefix.toLowerCase().startsWith('url(')
    if (css && module && !prefix.startsWith('url(')) return full // e.g. new URL("...")
    const scene = prefix.startsWith('fetch')
    if (scene && !sceneAsset.test(value.split(/[?#]/, 1)[0])) return full
    if (collect) collect(value)
    const result = resolve?.(value, !css && !scene)
    return result ? prefix + result : full
  }
  text = text.replace(/(\burl\(\s*["']?)((?:https?:)?\/\/[^"'()\\\s]{1,2048})(?=["']?\s*\))/gi, replace)
  if (module)
    text = text.replace(
      /(\b(?:(?:import|from)\s*|(?:import|importScripts|fetch|new\s+Worker)\s*\(\s*)["'])((?:https?:)?\/\/[^"'\\\s]{1,2048})(?=["'])/g,
      replace,
    )
  return text
}

export function linkBundles(entries, aliases, docs) {
  const hashes = new Map()
  const origin = docs[0]?.origin
  if (!origin || docs.some((d) => d.origin !== origin)) return hashes
  const host = '//' + new URL(origin).host + '/'
  const resolve = resolver(origin, (path) => entries.has(path) || aliases.has(path))
  for (const [path, data] of entries) {
    if (!/\.(?:m?js|css)$/i.test(path) || path.startsWith('/__cdn/') || !data.includes(host)) continue
    const code = data.toString('utf8')
    if (code.includes('\uFFFD')) continue
    const updated = embeddedURLs(code, resolve, /\.m?js$/i.test(path))
    if (code === updated) continue
    const bytes = Buffer.from(updated)
    entries.set(path, bytes)
    for (const alg of ['sha256', 'sha384', 'sha512']) {
      const digest = (b) => alg + '-' + createHash(alg).update(b).digest('base64')
      hashes.set(digest(data), digest(bytes))
    }
  }
  return hashes
}

// Themes often pass a root URL into a scene loader, which then appends
// the font or texture path. Only use directories backed by archived files.
export function assetDirectories(paths) {
  const dirs = new Set()
  for (const path of paths) {
    let end = path.lastIndexOf('/')
    while (end > 0) {
      const dir = path.slice(0, end)
      if (dirs.has(dir)) break
      dirs.add(dir)
      end = path.lastIndexOf('/', end - 1)
    }
  }
  return dirs
}

function localSettings(code, base, dirs) {
  const origin = new URL(base).origin
  return code.replace(
    /("(?:assets?[_-]?(?:route|url|base|path)|theme[_-]?(?:route|url|path))"\s*:\s*")([^"]{1,512})(?=")/gi,
    (match, key, value) => {
      const raw = value.replaceAll('\\/', '/')
      if (!raw.startsWith(origin + '/')) return match
      const path = raw.slice(origin.length)
      if (!/^\/[\w.-]+(?:\/[\w.-]+)*\/?$/.test(path) || !dirs.has(path.replace(/\/$/, ''))) return match
      return key + (raw === value ? path : path.replaceAll('/', '\\/'))
    },
  )
}

// Gallery attributes can contain either a single URL or JSON strings
// with escaped slashes. Preserve the surrounding JSON and other metadata.
const mediaSetting =
  /^data-(?:[\w-]*-)?(?:images?|videos?|audio|tracks?|gallery|media|src|poster|background|textures?)$/i
function localMedia(value, resolve) {
  return value.replace(/(^|["'])(https?:(?:\\?\/){2}[^"'<>\s]{1,2048})(?=$|["'])/gi, (match, quote, url) => {
    const raw = url.replaceAll('\\/', '/')
    if (!/\.(?:png|avif|webp|gif|svg|jpe?g|mp3|mp4|webm|wav|ogg|m4v)$/i.test(raw.split(/[?#]/, 1)[0])) return match
    const path = resolve(raw)
    return path ? quote + (url === raw ? path : path.replaceAll('/', '\\/')) : match
  })
}

// Discover responsive variants that a desktop-only gallery leaves unloaded.
// The capture queue validates same-origin paths, file types and fetch budgets.
export function galleryImages(html, target) {
  for (const [, name, , value] of html.matchAll(/\s(data-[\w-]{1,60})\s*=\s*(["'])([^<>]{1,8000}?)\2/gi)) {
    if (target.size >= 500) break
    if (!mediaSetting.test(name)) continue
    localMedia(value.replaceAll('&quot;', '"').replaceAll('&amp;', '&'), (url) => {
      if (target.size < 500 && /\.(?:png|avif|webp|gif|svg|jpe?g)$/i.test(url.split(/[?#]/, 1)[0])) target.add(url)
    })
  }
}

// Edit source spans instead of serializing the DOM. Framework hydration data,
// inline strings, navigation links and arbitrary third-party URLs must survive.
export function linkPage(html, base, has, hashes = new Map(), dirs) {
  if (html.includes('\uFFFD')) return { html, repaired: false }
  const queue = [parse(html, { sourceCodeLocationInfo: true })]
  const edits = []
  let repaired = false
  let resolve = resolver(base, has),
    foundBase = false
  const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value
  const change = (loc, text) => edits.push([loc.startOffset, loc.endOffset, text])
  const set = (loc, key, value) =>
    change(loc, key + '="' + value.replaceAll('&', '&amp;').replaceAll('"', '&quot;') + '"')
  while (queue.length) {
    const node = queue.pop(),
      tag = node.tagName
    for (let i = (node.childNodes?.length || 0) - 1; i >= 0; i--) queue.push(node.childNodes[i])
    const loc = node.sourceCodeLocation
    if (!tag || !loc) continue
    if (tag === 'base' && !foundBase && attr(node, 'href') !== undefined) {
      foundBase = true
      try {
        const url = new URL(attr(node, 'href'), base)
        if (url.origin === new URL(base).origin) resolve = resolver(url, has)
        else
          resolve = (value, script) => /^(?:https?:)?\/\//i.test(value) && resolver(base, has)(value, script)
      } catch {}
    }
    const script = tag === 'script'
    const inline = script && !attr(node, 'src')
    const module = inline && attr(node, 'type') === 'module'
    const type = attr(node, 'type') || 'text/javascript'
    const settings = inline && dirs && /^(?:text\/javascript|application\/javascript|module)$/i.test(type)
    if ((tag === 'style' || module || settings) && loc.endTag) {
      const start = loc.startTag.endOffset,
        end = loc.endTag.startOffset
      const code = html.slice(start, end)
      let result = settings ? localSettings(code, base, dirs) : code
      if (tag === 'style' || module) result = embeddedURLs(result, resolve, script)
      if (code !== result) {
        edits.push([start, end, result])
        if (script) repaired = true
      }
    }
    for (const { name, value } of node.attrs || []) {
      if (!mediaSetting.test(name) || !loc.attrs?.[name]) continue
      const updated = localMedia(value, resolve)
      if (updated !== value) set(loc.attrs[name], name, updated)
    }
    const link =
      tag === 'link' &&
      /(?:^|\s)(?:stylesheet|icon|preload|modulepreload|prefetch|manifest|apple-touch-icon)(?:\s|$)/i.test(
        attr(node, 'rel'),
      )
    if (!script && !link && !['img', 'source', 'audio', 'video', 'track'].includes(tag)) continue
    for (const key of link ? ['href'] : tag === 'video' ? ['src', 'poster'] : ['src']) {
      const value = attr(node, key)
      const result = resolve(value, script)
      if (result && result !== value && loc.attrs?.[key]) {
        set(loc.attrs[key], key, result)
        if (script) repaired = true
      }
    }
    if ((tag === 'img' || tag === 'source') && loc.attrs?.srcset) {
      const raw = attr(node, 'srcset')
      const updated = raw.replace(
        /(^|,\s*)((?:https?:)?\/\/[^\s,]+)/gi,
        (match, prefix, url) => prefix + (resolve(url) || url),
      )
      if (updated !== raw) set(loc.attrs.srcset, 'srcset', updated)
    }
    const integrity = attr(node, 'integrity')
    if (integrity && hashes.size && loc.attrs?.integrity) {
      const updated = integrity.replace(/\S+/g, (token) => hashes.get(token) || token)
      if (updated !== integrity) set(loc.attrs.integrity, 'integrity', updated)
    }
  }
  let offset = 0
  const parts = []
  for (const [start, end, value] of edits.sort((a, b) => a[0] - b[0])) {
    parts.push(html.slice(offset, start), value)
    offset = end
  }
  parts.push(html.slice(offset))
  return { html: parts.join(''), repaired }
}
