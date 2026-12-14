import { isAbsolute } from 'node:path'
import { launchBrowser } from './browser.mjs'
import { withArchivePreview } from './preview-server.mjs'
import { publicURL, sampleDesign } from './reference.mjs'
import { cleanTheme } from './portfolio/model.mjs'
import { state, tagCanvas, settle } from './motion.mjs'

const parent = 'http://normie.invalid'
const viewport = { width: 1440, height: 900 }
const invalid = 'This capture did not render correctly. Rebuild the page or choose a different capture.'

// Runs inside the isolated capture. Only geometry, typography and short display
// labels leave the page. Never return HTML, attributes, URLs or form values.
function measureElements() {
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
      if (node.matches('header,[role=banner]')) return 'header'
      if (node.matches('footer,address')) return 'contact'
      const heading = node.matches('section, article, [role=region]') ? node.querySelector('h2,h3') : null
      const label = [
        node.id,
        node.className,
        node.getAttribute('aria-label'),
        heading?.textContent?.slice(0, 60),
      ]
        .join(' ')
        .slice(0, 400)
        .replace(/[_-]/g, ' ')
      if (/\b(experience|career|jobs|employment|timeline)\b/i.test(label)) return 'experience'
      if (/\b(projects?|portfolio|work|gallery|case studies)\b/i.test(label)) return 'projects'
      if (/\b(contact|socials?|connect)\b/i.test(label)) return 'contact'
      if (/\b(skills|stack|expertise|tools|technologies|services)\b/i.test(label)) return 'skills'
      if (/\b(education|training|qualifications)\b/i.test(label)) return 'education'
      if (/\b(about|bio)\b/i.test(label)) return 'about'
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
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
  let scanned = 0
  for (let el = walker.nextNode(); el && scanned++ < 5000 && elements.length < 100; el = walker.nextNode()) {
    if (
      !(el instanceof HTMLElement) ||
      el.closest('script,style,noscript,template,form,input,textarea,select')
    )
      continue
    const image = el.localName === 'img' && el.naturalWidth > 0
    const canvas = el.localName === 'canvas'
    const link = el.matches('a,[role=link]')
    const semantic = el.matches('h1,h2,h3,h4,h5,h6,p,blockquote,figcaption,[role=heading]')
    if (
      !canvas &&
      !image &&
      !link &&
      !semantic &&
      !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.data.trim())
    )
      continue
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 3 || rect.height < 3 || rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0)
      continue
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
    const sample = canvas ? '' : image ? el.alt : el.innerText || el.getAttribute('aria-label') || ''
    const text = sample.replace(/\s+/g, ' ').trim().slice(0, 160)
    if (!text && !canvas && !image) continue
    const style = getComputedStyle(el)
    if (+style.opacity < 0.05 || style.clipPath === 'inset(50%)') continue
    grouped.add(el)
    elements.push({
      kind,
      tag: el.localName,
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
    })
  }
  return elements
}

function sourceHost({ quality, tour }) {
  if (
    quality?.build !== 'passed' ||
    quality.errors?.length ||
    quality.warnings?.some((w) =>
      /(?:No visible content detected at page-1-1440|Loading screen still visible on page 1 at 1440|Original page 1 still loading at 1440|(?:Canvas|WebGL context) absent at page-1-1440)/i.test(
        w,
      ),
    )
  ) {
    throw Error(invalid)
  }
  const source = tour.match(/^- (https?:\/\/\S+) → /m)?.[1]
  return publicURL(source).hostname
}

// Run in the trusted parent only. A canvas can be mounted but still contain
// a uniform background when its renderer fails.
async function thumbnail(png) {
  const img = new Image()
  img.src = 'data:image/png;base64,' + png
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 600
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  let changed = 0
  for (let i = 4; i < pixels.length && changed < 80; i += 4) {
    if (
      Math.abs(pixels[i] - pixels[0]) +
        Math.abs(pixels[i + 1] - pixels[1]) +
        Math.abs(pixels[i + 2] - pixels[2]) >
      25
    )
      changed++
  }
  if (changed < 80) return null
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
  const timeout = setTimeout(() => browser.close().catch(() => {}), 30000)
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
    let failed = false
    page.on('pageerror', () => {
      failed = true
    })
    await page.goto(parent + '/', { waitUntil: 'load', timeout: 10000 })
    const frame = page.frames().find((item) => item.url() === url)
    if (!frame) throw Error(invalid)
    const ready = await settle(frame, archive.quality.canvas ? 7500 : 750)
    if (failed || ready.loading) throw Error(invalid)
    const stats = await state(frame)
    const elements = await frame.evaluate(measureElements)
    if (stats.blank || !Array.isArray(elements) || !elements.length || elements.length > 100)
      throw Error(invalid)
    const text = elements
      .filter((el) => el.y < viewport.height)
      .map((el) => el.text)
      .join(' ')
      .trim()
    if (
      /^(?:loading(?:\W|\d)*$|access denied\b|page not found\b|(?:403|404|500|502|503)\b|application error\b|just a moment\b|checking your browser\b|verify you are human\b|this site can.t be reached\b)/i.test(
        text,
      )
    )
      throw Error(invalid)
    if (
      /\b(?:scene|page|webgl|renderer|experience)\s+(?:could not|couldn.t|failed to|cannot)\s+(?:load|initialize|start)\b|\b(?:unable|failed) to load (?:the )?scene\b|\bwebgl is (?:not supported|unavailable)\b/i.test(
        text,
      )
    )
      throw Error(invalid)
    const png = await page.screenshot({ timeout: 5000 })
    const jpeg = await page.evaluate(thumbnail, png.toString('base64'))
    if (!jpeg || failed) throw Error(invalid)
    const theme = cleanTheme(await frame.evaluate(sampleDesign))
    if (stats.canvases.some((canvas) => /webgl/.test(canvas.kind))) theme.motion = 'webgl'
    const preview = Buffer.from(jpeg, 'base64')
    return {
      host,
      theme,
      preview,
      elements: elements.map((element, index) => ({ ...element, id: 'e' + (index + 1) })),
    }
  } finally {
    clearTimeout(timeout)
    await browser.close().catch(() => {})
  }
}

export async function analyzeClone(absoluteZipPath) {
  if (!isAbsolute(absoluteZipPath)) throw Error(invalid)
  try {
    return await withArchivePreview(absoluteZipPath, parent, inspectArchive)
  } catch {
    throw Error(invalid)
  }
}
