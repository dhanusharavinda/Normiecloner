import { isAbsolute } from 'node:path'
import { launchBrowser } from './browser.mjs'
import { withArchivePreview } from './preview-server.mjs'
import { bombayAssets, bombayVisuals } from './portfolio/clone-bombay.mjs'
import { publicURL, sampleDesign } from './reference.mjs'
import { cleanTheme } from './portfolio/model.mjs'
import { state, tagCanvas, settle } from './motion.mjs'

// The intercepted parent never leaves the browser. Serve it in a secure
// context so loopback captures retain APIs such as crypto.randomUUID().
const parent = 'https://normie.invalid'
const viewport = { width: 1440, height: 900 }
const invalid = 'This capture did not render correctly. Rebuild the page or choose a different capture.'

// Only structural paths cross the sandbox boundary. No arbitrary selectors,
// attributes, URLs, markup, form values or JavaScript from the original page.
const selectorPattern = /^body(?:>[a-z][a-z0-9-]{0,31}:nth-of-type\([1-9]\d{0,3}\)){1,24}$/

// Runs inside the isolated capture.
function measureElements() {
  // Count siblings of the same tag only. An inserted script, stylesheet or
  // animation helper of a different type will not shift these addresses.
  const paths = new WeakMap([[document.body, 'body']])
  function selectorFor(el, depth = 0) {
    if (paths.has(el)) return paths.get(el)
    if (!el.parentElement || depth >= 24 || !/^[a-z][a-z0-9-]{0,31}$/.test(el.localName)) return ''
    const root = selectorFor(el.parentElement, depth + 1)
    if (!root) return ''
    let index = 1
    for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) {
      if (prev.localName === el.localName) index++
    }
    const path = root + '>' + el.localName + ':nth-of-type(' + index + ')'
    if (path.length > 512 || index > 9999 || path.split('>').length > 25) return ''
    paths.set(el, path)
    return path
  }
  // Letter-by-letter animation often creates one div per glyph, so innerText
  // reports a line break after every character. Keep the whole wrapper.
  function splitLabel(el) {
    if (el.childElementCount < 3 || el.childElementCount > 320) return false
    return Array.from(el.children).every(
      (part) => part.matches('span,div,i,b,em') && part.textContent.length <= 2,
    )
  }
  const hex = (color) => {
    const match = color.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/)
    if (!match || Number(match[4]) < 0.1) return null
    return (
      '#' +
      match
        .slice(1, 4)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('')
    )
  }
  const font = (family) => {
    if (/mono|courier|consolas/i.test(family)) return 'mono'
    return /georgia|times new roman|palatino|\bserif\b/i.test(family.replace(/sans-serif/gi, ''))
      ? 'serif'
      : 'sans'
  }
  function sectionOf(element, rect) {
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      // A card can have a local header and footer of its own.
      if (
        node.matches('header,[role=banner],footer,address') &&
        !node.closest('article,li,section,[role=region]')
      )
        return node.matches('footer,address') ? 'contact' : 'header'
      const heading = node.matches('section, article, [role=region]') ? node.querySelector('h2,h3') : null
      const label = [
        node.id,
        node.getAttribute('class'),
        node.getAttribute('data-framer-name'),
        node.getAttribute('aria-label'),
        heading?.textContent?.slice(0, 60),
      ]
        .join(' ')
        .slice(0, 400)
        .replace(/[_-]/g, ' ')
      if (/\b(experience|career|jobs|employment|timeline)\b/i.test(label)) return 'experience'
      if (/\b(projects?|portfolio|works?|gallery|case studies)\b/i.test(label)) return 'projects'
      if (/\b(contact|socials?|connect)\b/i.test(label)) return 'contact'
      if (/\b(skills|stack|expertise|tools|technologies|services?)\b/i.test(label)) return 'skills'
      if (/\b(education|training|qualifications)\b/i.test(label)) return 'education'
      if (/\b(about|bio|mission|vision|missionvision)\b/i.test(label)) return 'about'
      if (/\b(intro|hero)\b/i.test(label)) return 'hero'
      if (node.matches('nav,[role=navigation]')) return 'header'
    }
    return rect.top < innerHeight ? 'hero' : 'content'
  }
  // Shadow-root canvases only expose geometry through the existing tracker.
  // Reserve slots for them without inspecting the component's private DOM.
  const shadow = window[Symbol.for('normie.canvasStats')]?.shadow() || []
  const elements = shadow.slice(0, 12).map(({ x, y, w, h }) => ({
    kind: 'canvas',
    tag: 'canvas',
    selector: '',
    section: 'hero',
    text: '',
    x: x + scrollX,
    y: y + scrollY,
    w,
    h,
    size: 16,
    weight: 400,
    color: hex(getComputedStyle(document.body).color) || '#181818',
    background: null,
    align: 'left',
    font: 'sans',
  }))
  const grouped = new WeakSet()
  const headings = 'h1,h2,h3,h4,h5,h6,[role=heading]'
  const controls =
    'button,nav,[role=button],[role=navigation],[role=tab],[role=switch],[aria-controls],audio,video'
  const measured = new Map()
  const excluded = [
    'script,style,noscript,template,form,input,textarea,select,dialog,[hidden],[contenteditable]',
    '[role=progressbar],[role=menu],[role=dialog],[class*="preloader" i],[class*="tweakpane" i]',
    '[class*="loading__" i],[class*="soundintro" i],[data-framer-name="Start"]',
  ].join(',')
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
  let scanned = 0
  for (let el = walker.nextNode(); el && scanned++ < 5000 && elements.length < 320; el = walker.nextNode()) {
    const logo =
      el instanceof SVGSVGElement &&
      el.closest(
        '[class*="logo" i],[id*="logo" i],[aria-label*="logo" i],[class*="wordmark" i],[class*="brand" i]',
      )
    const curved = el instanceof SVGTextElement && el.querySelector('textPath')
    // Keep an illustration inside its original animated wrapper. Do not
    // offer tiny controls, nested vectors, or live text as project photos.
    const illustration =
      el instanceof SVGSVGElement &&
      !logo &&
      !el.ownerSVGElement &&
      !el.closest('button,nav,[role=button]') &&
      !el.querySelector('text,foreignObject')
    if (!(el instanceof HTMLElement || logo || curved || illustration) || el.closest(excluded)) continue
    // Lazy images may not have decoded before the first viewport is captured.
    const photo =
      el.localName === 'img' &&
      (el.naturalWidth > 0 ||
        el.matches(
          '[src],[srcset],[data-src],[data-lazy-src],[data-lazy-srcset],[data-srcset],[data-original]',
        ))
    // Keep containers with their own text as text slots. A background behind
    // nested headings can be replaced without affecting those headings.
    const background =
      el.matches('div,section,figure,article,li,aside,span,a,header,footer') &&
      !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.data.trim()) &&
      (/^url\(/.test(getComputedStyle(el).backgroundImage) || el.matches('[data-bg],[data-lazy-bg]'))
    const image = photo || background || illustration
    const canvas = el.localName === 'canvas'
    const anchor = el.matches('a,[role=link]')
    const home =
      anchor &&
      el.closest('header,nav,[role=banner],[role=navigation]') &&
      /^(?:\/|\.\/|#top)$/.test(el.getAttribute('href')) &&
      !/^(?:home|top)$/i.test(el.textContent.trim())
    const link = anchor && !home
    const semantic = el.matches(headings + ',p,blockquote,figcaption')
    const split =
      splitLabel(el) || (semantic && el.childElementCount === 1 && splitLabel(el.firstElementChild))
    if (
      !canvas &&
      !image &&
      !anchor &&
      !logo &&
      !curved &&
      !split &&
      !semantic &&
      !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.data.trim())
    )
      continue
    if (!el.checkVisibility()) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 3 || rect.height < 3) continue
    if (illustration && (rect.width < 64 || rect.height < 64)) continue
    const style = getComputedStyle(el)
    if (style.clipPath === 'inset(50%)') continue
    // Keep laid-out opacity/visibility transitions, including cards that
    // become visible on scroll. Skip hidden nav duplicates and helper layers.
    const hidden = !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    if (
      hidden &&
      (el.closest('nav,[role=navigation],[class*="sidemenu" i],[class*="scrollindicator" i]') ||
        (rect.width >= innerWidth * 0.95 && rect.height >= innerHeight * 0.95 && !canvas && !image))
    )
      continue
    if (style.visibility !== 'visible' && !el.closest('main,section,article,[role=main]')) continue
    // Exclude screen-reader outlines and animated glyph wrappers. A child
    // link can have a large box even inside a one-pixel clipped ancestor.
    let skip = false
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      if (grouped.has(node) && !link && !canvas && !image) {
        skip = true
        break
      }
      if (node.offsetWidth <= 2 || node.offsetHeight <= 2) {
        const style = getComputedStyle(node)
        if (style.overflow === 'hidden' || style.clipPath !== 'none') {
          skip = true
          break
        }
      }
    }
    if (skip) continue
    const kind = canvas ? 'canvas' : image ? 'image' : link ? 'link' : 'text'
    // A hidden animated heading may lack innerText. Never use raw textContent
    // on a mixed tree that also contains a script, form or hidden details.
    const label = () => el.getAttribute('aria-label') || (el.querySelector(excluded) ? '' : el.textContent)
    const sample = canvas
      ? ''
      : image
        ? el.alt || el.getAttribute('aria-label') || el.querySelector('title')?.textContent || ''
        : logo
          ? 'Brand logo'
          : split
            ? label()
            : el.innerText?.trim() || label()
    let text = sample.replace(/\s+/g, ' ').trim().slice(0, 160)
    if (el.firstElementChild) text = text.replace(/^(.{2,})\s+\1$/, '$1')
    if (!text && !canvas && !image) continue
    const selector = selectorFor(el)
    if (!selector || document.querySelector(selector) !== el) continue
    // A project card can be a link containing a title, description and
    // images. Keep those children independently editable.
    if (!image && (!link || !el.querySelector(headings))) grouped.add(el)
    const item = {
      kind,
      tag: el.localName,
      selector,
      text,
      section: sectionOf(el, rect),
      x: Math.round(rect.left + scrollX),
      y: Math.round(rect.top + scrollY),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
      size: Math.round(parseFloat(style.fontSize)),
      weight: Math.round(parseFloat(style.fontWeight)),
      color: hex(style.color) || '#181818',
      background: hex(style.backgroundColor),
      align: ['center', 'right'].includes(style.textAlign) ? style.textAlign : 'left',
      font: font(style.fontFamily),
    }
    if (
      !logo &&
      !home &&
      (el.closest(controls) ||
        (link && /^#.+/.test(el.getAttribute('href') || '')) ||
        /^(?:play|pause|mute|unmute|sound (?:on|off)|next slide|previous slide|skip intro|toggle menu)$/i.test(
          text,
        ))
    )
      item.control = true
    // Keep references inside this frame. Only already measured, rendered
    // heading labels may become context. Never export classes, IDs or URLs.
    const heading =
      !hidden &&
      !item.control &&
      el.matches(headings) &&
      !el.closest('[aria-hidden=true]') &&
      !el.querySelector(excluded + ',[aria-hidden=true]') &&
      !/[<>@]|(?:https?:\/\/|www\.)/i.test(text) &&
      !Array.from(el.querySelectorAll('*')).some(
        (child) => !child.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      )
    measured.set(el, { item, heading })
    elements.push(item)
  }

  // Identify repeated cards using the measured DOM, including pictures
  // before the heading and captions inside extra animation wrappers.
  const candidates = new Map(),
    collections = new Map()
  const sectionRoot = 'section,main,aside,[role=region],[role=main]'
  for (const [el, data] of measured) {
    if (data.item.control) continue
    data.parents = []
    data.section = el.closest(sectionRoot) || document.body
    for (let node = el; node && node !== document.body && node !== data.section; node = node.parentElement) {
      if (!node.matches('article,li,figure,div,a,[role=listitem]')) continue
      let candidate = candidates.get(node)
      if (!candidate) {
        candidate = {
          node,
          size: 0,
          card:
            node.matches('article,li,figure,[role=listitem]') ||
            /(?:^|[\s_-])(?:card|project|work-item|case-study)(?:$|[\s_-])/i.test(
              node.getAttribute('class') || '',
            ),
        }
        candidates.set(node, candidate)
      }
      candidate.size++
      if (data.heading) candidate.heading ??= data.item
      data.parents.push(candidate)
    }
  }
  for (const group of candidates.values()) {
    if (group.size < 2 || (!group.card && !group.heading)) continue
    const parent = group.node.parentElement
    if (!collections.has(parent)) collections.set(parent, new Map())
    const byTag = collections.get(parent),
      tag = group.node.localName + (group.card ? '' : ':' + group.heading.tag)
    if (!byTag.has(tag)) byTag.set(tag, [])
    group.peers = byTag.get(tag)
    group.index = group.peers.push(group)
  }
  let nextGroup = 0,
    nextCollection = 0
  for (const data of measured.values()) {
    const { item, parents } = data
    if (!parents) continue
    const group =
      parents.find((g) => g.peers?.length > 1 && g.card) ||
      parents.find((g) => g.peers?.length > 1) ||
      parents.find((g) => g.card && g.peers)
    if (group) {
      item.group = group.id ??= ++nextGroup
      item.groupIndex = group.index
      if (group.peers.length > 1) item.collection = group.peers.id ??= ++nextCollection
      data.group = group
    }
  }
  const sectionHeads = new Map()
  for (const { item, group, section, heading } of measured.values()) {
    if (item.control) continue
    // Prefer a card's own title, then the preceding section heading.
    // Do not leak one card title into other cards of the same list.
    const context = group?.heading && group.heading !== item ? group.heading : sectionHeads.get(section)
    if (context && context.text !== item.text) item.context = context.text.slice(0, 55)
    if (heading && !group) sectionHeads.set(section, item)
  }
  if (elements.length <= 100) return elements
  // Keep the first few examples of each shape, including late contact links
  // and sections after long runs of repeated gallery cards. Preserve DOM order.
  const counts = new Map()
  const order = elements.map((el, index) => {
    const key = [el.section, el.kind, el.tag].join(':')
    const rank = counts.get(key) || 0
    counts.set(key, rank + 1)
    return { index, rank }
  })
  const keep = new Set(
    order
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 100)
      .map((item) => item.index),
  )
  return elements.filter((_, index) => keep.has(index))
}

// Expose fixed explanations only. A capture can throw arbitrary page errors
// containing URLs or user data, so never surface raw browser messages.
const reasons = {
  archive: 'This build is incomplete or could not be opened. Create a new interactive clone.',
  build: 'The production build did not pass. Rebuild the website before opening the editor.',
  format: 'This build is a static snapshot. Create an interactive clone to edit the portfolio.',
  timeout: 'The preview took too long to start. Try verifying this build again.',
  loading: 'The page is still showing its loading screen. Try again or rebuild the site.',
  blank: 'The preview stayed blank. Try a newer interactive build or capture the site again.',
  scene: 'The page reported that its scene could not load. Rebuild it with the required assets.',
  blocked: 'The preview shows an error or access check. Choose a publicly accessible page.',
  elements: 'The preview has no supported editable elements. Try another page or build.',
  script: 'A script failed before enough content appeared. Try a newer build or capture the page again.',
}
export class VerificationError extends Error {
  constructor(reason) {
    super(invalid)
    this.reason = reason
    this.explanation = reasons[reason]
  }
}

function sourceHost({ interactive, quality, tour }) {
  if (!interactive) throw new VerificationError('format')
  if (quality?.build !== 'passed') throw new VerificationError('build')
  const source = tour.match(/^- (https?:\/\/\S+) → /m)?.[1]
  return publicURL(source).hostname
}

// Inspect only text actually painted in the first viewport. The mapping
// scan intentionally includes hidden transitions and offscreen content,
// which often contain inactive WebGL error messages.
function visiblePage() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const parents = new Set()
  const range = document.createRange()
  let text = '',
    count = 0
  for (let n = walker.nextNode(); n && count++ < 4500 && text.length < 4000; n = walker.nextNode()) {
    const el = n.parentElement
    if (
      !n.data.trim() ||
      !el ||
      el.closest('script,style,noscript,template,canvas,form,select,textarea,svg title,svg desc')
    )
      continue
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    range.selectNodeContents(n)
    const r = range.getBoundingClientRect()
    if (
      r.width <= 1 ||
      r.height <= 1 ||
      r.bottom <= 0 ||
      r.top >= innerHeight ||
      r.right <= 0 ||
      r.left >= innerWidth
    )
      continue
    if (getComputedStyle(el).clipPath === 'inset(50%)') continue
    text += ' ' + n.data.slice(0, 4000).trim()
    parents.add(el)
  }
  text = text.trim().replace(/\s+/g, ' ')
  const loading = /^loading(?:\W|\d)*$/i.test(text)
  const blocked =
    /^(?:access denied\b|page not found\b|(?:403|404|500|502|503)\b|application error\b|just a moment\b|checking your browser\b|verify you are human\b|this site can.t be reached\b)/i.test(
      text,
    )
  const scene =
    /\b(?:scene|page|webgl|renderer|experience)\s+(?:could not|couldn.t|failed to|cannot)\s+(?:load|initialize|start)\b|\b(?:unable|failed) to load (?:the )?scene\b|\bwebgl is (?:not supported|unavailable)\b/i.test(
      text,
    )
  return { loading, blocked, scene, characters: text.length, labels: parents.size }
}
// Run in the trusted parent only. A canvas can be mounted but still contain
// a uniform background when its renderer fails.
async function thumbnail({ png, canvasOnly }) {
  const img = new Image()
  img.src = 'data:image/png;base64,' + png
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 600
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  // A full-screen canvas showing just a tiny loader is still starting.
  const minimum = canvasOnly ? 1400 : 80
  let changed = 0
  for (let i = 4; i < pixels.length && changed < minimum; i += 4) {
    if (
      Math.abs(pixels[i] - pixels[0]) +
        Math.abs(pixels[i + 1] - pixels[1]) +
        Math.abs(pixels[i + 2] - pixels[2]) >
      25
    )
      changed++
  }
  if (changed < minimum) return null
  for (const quality of [0.8, 0.58, 0.35]) {
    const encoded = canvas.toDataURL('image/jpeg', quality).split(',')[1]
    if (encoded.length <= 400000) return encoded
  }
  return null
}

async function inspectArchive(archive) {
  const host = sourceHost(archive)
  const browser = await launchBrowser({
    chromiumSandbox: true,
    timeout: 7000,
    args: [
      '--disable-quic',
      '--disable-background-networking',
      '--dns-prefetch-disable',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--proxy-server=http://127.0.0.1:0',
      '--proxy-bypass-list=<-loopback>',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    ],
  })
  let expired = false
  const deadline = Date.now() + 30000
  const timeout = setTimeout(() => {
    expired = true
    browser.close().catch(() => {})
  }, 30000)
  try {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', acceptDownloads: false })
    const page = await context.newPage()
    const url = archive.base + '/?preview=' + archive.key
    context.on('page', (popup) => popup.close().catch(() => {}))
    await context.addInitScript(tagCanvas)
    await context.routeWebSocket('**/*', (socket) => socket.close())
    let opened = false
    await context.route('**/*', async (route) => {
      const request = route.request()
      if (request.method() !== 'GET') return route.abort()
      if (
        request.url() === parent + '/' &&
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame()
      ) {
        return route.fulfill({
          contentType: 'text/html',
          body:
            '<!doctype html><body style="margin:0"><iframe sandbox="allow-scripts allow-same-origin" ' +
            'style="width:100vw;height:100vh;display:block;border:0" src="' +
            url +
            '"></iframe></body>',
        })
      }
      const target = new URL(request.url())
      if (target.protocol !== 'http:' || target.origin !== archive.base || target.username || target.password)
        return route.abort()
      if (request.isNavigationRequest()) {
        if (opened || request.url() !== url || request.frame() === page.mainFrame()) return route.abort()
        opened = true
      }
      // The browser has no direct network access. The only fetches go to this
      // job's exact preview origin, without redirects or any other local APIs.
      const headers = request.isNavigationRequest()
        ? { 'sec-fetch-dest': 'iframe' }
        : { 'sec-fetch-site': 'same-origin' }
      let response
      try {
        response = await route.fetch({ headers, maxRedirects: 0, timeout: 8000 })
        await route.fulfill({ response })
      } catch {
        await route.abort().catch(() => {})
      } finally {
        await response?.dispose().catch(() => {})
      }
    })
    let scriptError = false
    page.on('pageerror', () => {
      scriptError = true
    })
    await page.goto(parent + '/', { waitUntil: 'load', timeout: 10000 })
    // Some applications remove the preview query string using history API.
    // The request router still allows only the initial frame navigation.
    const frame = page
      .frames()
      .find((item) => item.parentFrame() === page.mainFrame() && item.url().startsWith(archive.base + '/'))
    if (!frame) throw new VerificationError('blank')

    const { quality } = archive
    const warnings = (quality.warnings || []).filter((message) =>
      /No visible content|Loading screen still visible|Original page .* still loading|(?:Canvas|WebGL context) absent/i.test(
        message,
      ),
    )
    const issues = [...(quality.errors || []), ...warnings]
    // A warning limited to another page should not make this one harder to edit.
    const priorIssue = issues.some((message) => !/\bpage[ -][2-5]\b/i.test(message))
    const expected = quality.frames?.find((f) => f.name === 'page-1-1440')?.height
    const scene =
      !archive.still && (quality.canvas || (await frame.evaluate(() => !!document.querySelector('canvas'))))
    const delay = scene ? 7500 : 750
    // Keep room for fonts, the entrance transition and the screenshot
    // inside the same 30s sandbox deadline, even for a slow navigation.
    const wait = Math.max(0, Math.min(14000, deadline - Date.now() - delay - 9500))
    const ready = await settle(frame, delay, wait)
    if (ready.loading) throw new VerificationError('loading')
    if (archive.still && !(await frame.evaluate(() => document.images[0]?.naturalWidth > 0)))
      throw new VerificationError('archive')
    if (/(^|\.)bombaydreamer\.com$/i.test(host)) {
      const recover = await frame.evaluateHandle(bombayVisuals, bombayAssets(await archive.snapshot()))
      await recover.evaluate((update) => update(null))
      await recover.dispose()
      await page.waitForTimeout(800)
    }
    // Scroll-driven sites can report a tiny intro before constructing their
    // sections. Use the report as a timing hint, never a required height.
    const budget = Math.min(5500, deadline - Date.now() - 4800)
    if (
      Number.isFinite(expected) &&
      expected > viewport.height * 1.25 &&
      budget > 500 &&
      (await frame.evaluate((h) => document.documentElement.scrollHeight < h * 0.8, expected))
    ) {
      try {
        await frame.waitForFunction((h) => document.documentElement.scrollHeight >= h * 0.8, expected, {
          polling: 200,
          timeout: budget,
        })
        await page.waitForTimeout(450)
      } catch (error) {
        if (error.name !== 'TimeoutError') throw error
      }
    }

    // Recheck the live first page, even if an old report flagged a different
    // viewport, a secondary route, or a script now repaired in playback.
    for (let attempt = 0; ; attempt++) {
      const evidence = await frame.evaluate(visiblePage)
      if (evidence.blocked) throw new VerificationError('blocked')
      const elements = await frame.evaluate(measureElements)
      if (!Array.isArray(elements) || elements.length > 100) throw new VerificationError('elements')
      for (const { selector, kind } of elements) {
        if (kind === 'canvas' && selector === '') continue
        if (typeof selector !== 'string' || selector.length > 512 || !selectorPattern.test(selector))
          throw new VerificationError('elements')
      }
      const canvasOnly = elements.length > 0 && elements.every((el) => el.kind === 'canvas')
      let reason
      if (evidence.loading) reason = 'loading'
      else if (evidence.scene) reason = 'scene'
      else if (!elements.length) reason = evidence.characters ? 'elements' : 'blank'
      let jpeg
      if (!reason) {
        const png = await page.screenshot({ timeout: 5000 })
        jpeg = await page.evaluate(thumbnail, { png: png.toString('base64'), canvasOnly })
        if (!jpeg) reason = 'blank'
      }
      if (!reason && (priorIssue || scriptError)) {
        const media = elements.some(
          (e) =>
            ['image', 'canvas'].includes(e.kind) &&
            e.w >= 64 &&
            e.h >= 64 &&
            e.y < viewport.height &&
            e.y + e.h > 0 &&
            e.x < viewport.width &&
            e.x + e.w > 0,
        )
        // Parallax and reveal effects can start with one visible heading and
        // several other text slots awaiting a scroll. If a script still fails
        // on this run, require stronger evidence in the current viewport.
        const textReady = scriptError
          ? evidence.labels >= 2 && evidence.characters >= 40
          : evidence.labels >= 2 ||
            (evidence.characters >= 10 && elements.filter((e) => e.kind === 'text').length >= 2)
        if (!media && !textReady && evidence.characters < 100) reason = scriptError ? 'script' : 'blank'
      }
      if (reason) {
        if (attempt >= 2 || deadline - Date.now() < 5500) throw new VerificationError(reason)
        await page.waitForTimeout(attempt === 0 ? 800 : 1600)
        continue
      }
      const stats = await state(frame)
      const theme = cleanTheme(await frame.evaluate(sampleDesign))
      if (stats.canvases.some((canvas) => /webgl/.test(canvas.kind))) theme.motion = 'webgl'
      return {
        host,
        theme,
        preview: Buffer.from(jpeg, 'base64'),
        ...(archive.still
          ? { still: true, review: true }
          : scriptError || issues.length
            ? { review: true }
            : {}),
        elements: elements.map((element, index) => ({ ...element, id: 'e' + (index + 1) })),
      }
    }
  } catch (error) {
    if (expired || error.name === 'TimeoutError') throw new VerificationError('timeout')
    throw error
  } finally {
    clearTimeout(timeout)
    await browser.close().catch(() => {})
  }
}

export async function analyzeClone(absoluteZipPath) {
  if (!isAbsolute(absoluteZipPath)) throw new VerificationError('archive')
  try {
    return await withArchivePreview(absoluteZipPath, parent, inspectArchive)
  } catch (error) {
    if (error instanceof VerificationError) throw error
    throw new VerificationError(error.name === 'TimeoutError' ? 'timeout' : 'archive')
  }
}
