import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { launchBrowser } from './browser.mjs'

const blocked = new BlockList()
for (const subnet of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
]) {
  const [address, bits] = subnet.split('/')
  blocked.addSubnet(address, Number(bits))
}
blocked.addAddress('168.63.129.16') // Azure platform virtual address

export function publicURL(value) {
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    url.href.length > 4096 ||
    isIP(url.hostname) ||
    !/^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/.test(url.hostname) ||
    /\.(localhost|local|internal|home|lan|arpa|invalid|test|onion)$/.test(url.hostname)
  ) {
    throw Error('Enter a public website address.')
  }
  url.hash = ''
  return url
}

async function resolvePublic(host) {
  const rows = await dns.lookup(host, { family: 4, all: true })
  if (!rows.length || rows.some(({ address }) => blocked.check(address))) throw Error('Private address')
  return rows[0].address
}

// Node owns all network I/O. Connect directly to the vetted IP and keep the original
// hostname for certificate verification, SNI and HTTP routing. Recheck each redirect.
export function captureNetwork(
  signal,
  { maxBytes = 16_000_000, maxFile = 4_000_000, maxRequests = 100 } = {},
) {
  const addresses = new Map()
  const options = { keepAlive: true, maxTotalSockets: 8, timeout: 5000 }
  const agents = { 'http:': new http.Agent(options), 'https:': new https.Agent(options) }
  let requests = 0
  let bytesLeft = maxBytes

  async function get(input) {
    let url = publicURL(input)
    for (let hop = 0; hop <= 4; hop++) {
      if (++requests > maxRequests || bytesLeft <= 0) throw Error('Request limit')
      if (!addresses.has(url.hostname)) {
        if (addresses.size >= 16) throw Error('Host limit')
        addresses.set(url.hostname, resolvePublic(url.hostname))
      }
      const hostname = await addresses.get(url.hostname)
      signal.throwIfAborted()
      const client = url.protocol === 'https:' ? https : http
      const response = await new Promise((resolve, reject) => {
        const request = client.get(
          {
            hostname,
            servername: url.hostname,
            path: url.pathname + url.search,
            headers: { Host: url.hostname, 'Accept-Encoding': 'identity', 'User-Agent': 'Normie/1.0' },
            agent: agents[url.protocol],
            signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
          },
          resolve,
        )
        request.on('error', reject)
      })
      const headers = response.headers
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && headers.location) {
        response.destroy()
        url = publicURL(new URL(headers.location, url))
        continue
      }
      if (
        response.statusCode !== 200 ||
        Number(headers['content-length']) > maxFile ||
        (headers['content-encoding'] && headers['content-encoding'] !== 'identity')
      ) {
        response.destroy()
        throw Error('Resource unavailable')
      }
      let size = 0
      const chunks = []
      for await (const chunk of response) {
        size += chunk.length
        bytesLeft -= chunk.length
        if (size > maxFile || bytesLeft < 0) throw Error('Resource too large')
        chunks.push(chunk)
      }
      const allowed = {}
      for (const key of ['content-type', 'access-control-allow-origin', 'content-security-policy']) {
        if (headers[key]) allowed[key] = headers[key]
      }
      return { url, headers: allowed, body: Buffer.concat(chunks, size) }
    }
    throw Error('Too many redirects')
  }
  return { get, close: () => Object.values(agents).forEach((agent) => agent.destroy()) }
}

function trackMotion() {
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    if (/^(experimental-)?webgl2?$/i.test(kind)) this.__normieWebGL = true
    return getContext.call(this, kind, ...args)
  }
}

export async function sampleDesign() {
  const visible = (element) => {
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden'
  }
  const elements = (selector) => Array.from(document.querySelectorAll(selector)).slice(0, 100).filter(visible)
  const title = elements('main h1, h1, [role="heading"]')[0] || elements('h2, main, p')[0] || document.body
  const style = getComputedStyle(title)
  const hex = (color) => {
    const match = color.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/)
    if (!match || Number(match[4]) < 0.6) return null
    return (
      '#' +
      match
        .slice(1, 4)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('')
    )
  }
  let background
  let split = false
  for (let node = title; node; node = node.parentElement) {
    const css = getComputedStyle(node)
    background ||= hex(css.backgroundColor)
    if (!/(grid|flex)/.test(css.display) || node.children.length > 12) continue
    const columns = Array.from(node.children)
      .filter(visible)
      .map((child) => child.getBoundingClientRect())
    if (
      columns.length === 2 &&
      columns.every((rect) => rect.width >= innerWidth * 0.2) &&
      Math.abs(columns[0].left - columns[1].left) > innerWidth * 0.18
    )
      split = true
  }
  background ||= '#ffffff'
  const ink = hex(style.color) || '#181818'
  const controls = elements('button, a[href], [role="button"]')
  const colors = controls.flatMap((element) => {
    const css = getComputedStyle(element)
    return [hex(css.backgroundColor), hex(css.color)]
  })
  const accent =
    colors.find(
      (color) =>
        color &&
        color !== background &&
        color !== ink &&
        !['#000000', '#ffffff', '#0000ee', '#efefef'].includes(color),
    ) || ink
  const family = style.fontFamily.toLowerCase()
  const font = /monospace|mono\b|courier|consolas/.test(family)
    ? 'mono'
    : /georgia|times new roman|palatino|\bserif\b/.test(family.replaceAll('sans-serif', ''))
      ? 'serif'
      : 'sans'

  const clamp = (n, low, high) => Math.min(high, Math.max(low, n))
  const headingScale = clamp(Math.round((parseFloat(style.fontSize) / innerWidth) * 1000) / 10 || 7, 3, 13)
  const weight = clamp(Math.round(parseFloat(style.fontWeight)) || 400, 300, 900)
  const rounded = [...controls, ...elements('main img, article')].find((el) =>
    parseFloat(getComputedStyle(el).borderTopLeftRadius),
  )
  const radius = rounded
    ? clamp(Math.round(parseFloat(getComputedStyle(rounded).borderTopLeftRadius)), 0, 40)
    : 0
  const order = new Set(['intro'])
  let columns
  for (const node of elements('section, article, h2, h3, [role="region"], footer')) {
    if (node.closest('nav')) continue
    const heading = node.matches('h2,h3') ? node : node.querySelector('h2,h3')
    const label = [node.id, node.getAttribute('aria-label'), heading?.textContent?.slice(0, 100)]
      .join(' ')
      .replace(/[-_]/g, ' ')
    if (
      /\b(projects?|portfolio|selected work|work|case studies|gallery)\b/i.test(label) &&
      !/\bwork experience\b/i.test(label)
    ) {
      order.add('projects')
      const section = node.closest('section, [role="region"]') || node.parentElement
      const item = section.querySelector('article, li, figure, [class*="card" i]')
      const container = item?.parentElement || section
      const css = getComputedStyle(container)
      if (css.display.includes('grid') && css.gridTemplateColumns !== 'none') {
        columns = clamp(css.gridTemplateColumns.split(' ').length, 1, 3)
      } else if (item) {
        const row = Array.from(container.children).slice(0, 20).filter(visible)
        const top = item.getBoundingClientRect().top
        columns = clamp(row.filter((el) => Math.abs(el.getBoundingClientRect().top - top) < 12).length, 1, 3)
      }
    } else if (/\b(skills|tools|expertise|tech stack|technologies|services)\b/i.test(label))
      order.add('skills')
    else if (/\b(experience|career|employment|journey)\b/i.test(label)) order.add('experience')
    else if (/\b(education|studies|training|qualifications)\b/i.test(label)) order.add('education')
    else if (/\b(contact|connect|touch|email|reach me)\b/i.test(label)) order.add('contact')
  }
  const animations = document.getAnimations()
  // JS timelines can update inline transforms without creating Web Animations.
  // Sample a small number of targets before and after a short scroll.
  const targets = elements(
    'h1,h2,img,svg,main,section,article,[style*="transform"],[style*="opacity"]',
  ).slice(0, 40)
  const pose = (element) => {
    const css = getComputedStyle(element)
    return [css.transform, css.translate, css.rotate, css.opacity, css.clipPath].join('|')
  }
  const initial = targets.map(pose)
  // Under load a timer can run before Chromium delivers the scroll event.
  // Measure after the page's animation callbacks and again for delayed reveals.
  const moved = await new Promise((resolve) => {
    let frame, settle
    const changed = () => targets.some((el, i) => el.isConnected && pose(el) !== initial[i])
    function finish() {
      clearTimeout(deadline)
      clearTimeout(settle)
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', scrolled)
      resolve(changed())
    }
    function scrolled() {
      clearTimeout(settle)
      settle = setTimeout(finish, 450)
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (changed()) finish()
        })
      })
    }
    // Keep a deadline for frozen frames and pages that suppress scroll events.
    const deadline = setTimeout(finish, 1250)
    window.addEventListener('scroll', scrolled, { once: true })
    const start = scrollY
    window.scrollBy({ top: innerHeight * 0.6, behavior: 'instant' })
    if (scrollY === start) settle = setTimeout(finish, 220)
  })
  const canvases = elements('canvas')
  const hasWebGL = canvases.some(
    (canvas) => canvas.__normieWebGL || /three\.js|webgl/i.test(canvas.dataset.engine),
  )
  const ambient =
    animations.some((animation) => animation.effect?.getTiming().iterations === Infinity) ||
    elements('video[autoplay]').length > 0 ||
    canvases.length > 0
  const reveal =
    moved || animations.length > 0 || elements('[data-aos], [data-scroll], [data-animate]').length > 0
  return {
    background,
    ink,
    accent,
    font,
    align: style.textAlign === 'center' ? 'center' : 'left',
    layout: split ? 'split' : columns > 1 ? 'grid' : 'stack',
    headingScale,
    weight,
    radius,
    columns: columns || 2,
    motion: hasWebGL ? 'webgl' : ambient ? 'ambient' : reveal ? 'reveal' : 'none',
    order: [...order],
  }
}

async function render(browser, document, network) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
    acceptDownloads: false,
  })
  const page = await context.newPage()
  const types = new Set(['script', 'stylesheet', 'font', 'image', 'xhr', 'fetch'])
  let navigated = false
  context.on('page', (popup) => popup.close().catch(() => {}))
  await context.routeWebSocket('**/*', (socket) => socket.close())
  await context.addInitScript(trackMotion)
  await context.route('**/*', async (route) => {
    try {
      const request = route.request()
      if (request.method() !== 'GET' || request.frame() !== page.mainFrame()) return await route.abort()
      if (!navigated && request.isNavigationRequest() && request.url() === document.url.href) {
        navigated = true
        await route.fulfill({ headers: document.headers, body: document.body })
      } else if (types.has(request.resourceType()) && !request.isNavigationRequest()) {
        const resource = await network.get(request.url())
        await route.fulfill({ headers: resource.headers, body: resource.body })
      } else await route.abort()
    } catch {
      await route.abort().catch(() => {})
    }
  })
  await page.goto(document.url.href, { waitUntil: 'domcontentloaded', timeout: 10000 })
  await page.waitForLoadState('load', { timeout: 2500 }).catch(() => {})
  await page.waitForTimeout(400)
  const theme = await page.evaluate(sampleDesign)
  // Never pass untrusted page strings or markup through to the editor.
  const allowedSections = ['intro', 'projects', 'skills', 'experience', 'education', 'contact']
  const { headingScale, weight, radius, columns } = theme
  if (
    ![theme.background, theme.ink, theme.accent].every(
      (c) => typeof c === 'string' && /^#[\da-f]{6}$/.test(c),
    ) ||
    !Number.isFinite(headingScale) ||
    headingScale < 3 ||
    headingScale > 13 ||
    !Number.isInteger(weight) ||
    weight < 300 ||
    weight > 900 ||
    !Number.isInteger(radius) ||
    radius < 0 ||
    radius > 40 ||
    ![1, 2, 3].includes(columns) ||
    !['mono', 'serif', 'sans'].includes(theme.font) ||
    !['left', 'center'].includes(theme.align) ||
    !['split', 'stack', 'grid'].includes(theme.layout) ||
    !['none', 'ambient', 'webgl', 'reveal'].includes(theme.motion) ||
    !Array.isArray(theme.order) ||
    theme.order.length > 6 ||
    !theme.order.every((key) => allowedSections.includes(key))
  ) {
    throw Error('Unsupported design')
  }
  const { background, ink, accent, font, align, layout, motion, order } = theme
  return {
    host: document.url.hostname,
    theme: {
      background,
      ink,
      accent,
      font,
      align,
      layout,
      motion,
      order,
      headingScale,
      weight,
      radius,
      columns,
    },
    hasWebGL: motion === 'webgl',
    hasMotion: motion !== 'none',
  }
}

export async function readReference(input) {
  const controller = new AbortController()
  const network = captureNetwork(controller.signal)
  let browser, timer
  async function run() {
    const document = await network.get(input)
    if (!/^text\/html\b/i.test(document.headers['content-type'])) throw Error('Expected HTML')
    controller.signal.throwIfAborted()
    browser = await launchBrowser({
      chromiumSandbox: true,
      timeout: 6500,
      // All allowed resources are fulfilled by Node. Close all other browser network paths.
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
    if (controller.signal.aborted) return browser.close()
    return render(browser, document, network)
  }
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('Reference timed out')), 22000)
  })
  try {
    return await Promise.race([run(), timeout])
  } catch {
    throw Error('Could not read the public website. Check the URL or choose a template.')
  } finally {
    clearTimeout(timer)
    controller.abort()
    network.close()
    await browser?.close().catch(() => {})
  }
}
