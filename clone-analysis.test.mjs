import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { zipSync, strToU8 } from 'fflate'
import { analyzeClone } from './clone-analysis.mjs'
import { launchBrowser } from './browser.mjs'
import { cleanTheme } from './portfolio/model.mjs'

async function fixture(t, html, summary = { build: 'passed' }, assets = {}) {
  await mkdir(join(import.meta.dirname, 'work'), { recursive: true })
  const dir = await mkdtemp(join(import.meta.dirname, 'work', 'analysis-'))
  const file = join(dir, 'fixture.zip')
  await writeFile(
    file,
    zipSync({
      'public/__capture/page-1.html': strToU8('<!doctype html>' + html),
      'public/local.js': strToU8('document.querySelector("h1").textContent = "Rendered title"'),
      ...assets,
      'TOUR.md': strToU8(
        '- https://portfolio.example/profile?private=token → / · React snapshot at /snapshot',
      ),
      'quality.json': strToU8(JSON.stringify({ summary })),
      'next.config.mjs': strToU8('throw Error("Server code must never execute")'),
    }),
  )
  t.after(async () => {
    await unlink(file)
    await rmdir(dir)
  })
  return file
}

test('measures a rendered offline clone and blocks requests to other listeners', async (t) => {
  let requests = 0
  const other = createServer((req, res) => {
    requests++
    res.end()
  })
  other.listen(0, '127.0.0.1')
  await once(other, 'listening')
  t.after(() => other.close())
  const file = await fixture(
    t,
    '<style>body{margin:0;background:#131415;color:#fff}h1{font:500 6vw Georgia,serif}</style>' +
      '<header><a href="/private">Work</a></header><main><h1>Original</h1>' +
      '<p>One <span>combined</span> label</p>' +
      '<div style="width:1px;height:1px;overflow:hidden"><a href="/">Clipped detail</a></div>' +
      '<form><input value="private"><button>Submit</button></form>' +
      '<img alt="Portrait" width="70" height="70" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">' +
      '<img data-lazy-src="/late.svg" alt="Lazy image" width="60" height="80">' +
      '<figure style="background-image:url(/cover.svg)"><h2>Case study</h2></figure>' +
      '<img src="http://127.0.0.1:' +
      other.address().port +
      '/unexpected">' +
      '<script src="/local.js"></script><canvas width="50" height="70"></canvas>' +
      '<script>document.querySelector("canvas").getContext("webgl")</script>' +
      '<section id="projects" style="margin-top:980px"><h2>Portfolio</h2>' +
      '<p>Project description</p>'.repeat(110) +
      '</section></main>',
  )
  const { host, theme, elements, preview } = await analyzeClone(file)
  assert.equal(requests, 0)
  assert.equal(host, 'portfolio.example')
  assert.equal(elements.length, 100)
  assert.equal(new Set(elements.map((el) => el.id)).size, 100)
  assert.deepEqual(theme, cleanTheme(theme))
  assert.equal(theme.background, '#131415')
  assert.equal(theme.motion, 'webgl')
  assert.equal(theme.font, 'serif')
  assert.equal(elements[0].kind, 'link')
  assert.equal(elements[0].section, 'header')
  assert.equal(elements[1].text, 'Rendered title')
  assert.equal(elements[1].size, 86)
  assert.equal(elements[2].text, 'One combined label')
  assert.ok(elements.some((el) => el.kind === 'image' && el.text === 'Portrait'))
  assert.ok(elements.some((el) => el.kind === 'image' && el.text === 'Lazy image'))
  assert.ok(elements.some((el) => el.kind === 'image' && el.tag === 'figure'))
  assert.ok(elements.some((el) => el.kind === 'text' && el.text === 'Case study'))
  assert.ok(elements.some((el) => el.kind === 'canvas' && el.w === 50 && el.h === 70))
  assert.ok(elements.some((el) => el.section === 'projects' && el.y > 900))
  assert.doesNotMatch(JSON.stringify(elements), /Clipped|private|Original|Submit/)
  assert.ok(Buffer.isBuffer(preview) && preview.length > 1000 && preview.length <= 300000)
  assert.equal(preview.readUInt16BE(0), 0xffd8)
  const start = preview.indexOf(Buffer.from([0xff, 0xc0]))
  assert.ok(start > 0)
  assert.equal(preview.readUInt16BE(start + 7), 960)
  assert.equal(preview.readUInt16BE(start + 5), 600)
})

test('structural paths resolve animated headings, SVG branding and hidden card content on replay', async (t) => {
  const html =
    '<header class="site-logo"><a href="/"><svg width="80" height="24">' +
    '<rect width="80" height="24" fill="#222"/></svg></a></header>' +
    '<main id="unstable:id[private]"><h1>My portfolio</h1>' +
    '<div style="opacity:0"><span>F</span><span>o</span><span>l</span><span>i</span><span>o</span></div>' +
    '<p style="transform:translateX(120vw)">Arrives from the side</p>' +
    '<a href="/contact"><span>Contact</span> <span>Contact</span></a>' +
    '<section data-framer-name="Featured Works" style="margin-top:1100px;visibility:hidden;opacity:0">' +
    '<a href="/work"><h2>First case</h2><p>First caption</p></a>' +
    '<a href="/work2"><h2>Second case</h2><p>Second caption</p></a>' +
    '<p><script type="application/json">"private"</script></p></section>' +
    '<div role="dialog"><p>private</p></div><p hidden>private</p>' +
    '<nav style="opacity:0"><a href="#">private</a></nav>' +
    '<div>'.repeat(26) +
    '<p>Too deep</p>' +
    '</div>'.repeat(26) +
    '<footer>Footer</footer></main>'
  const file = await fixture(t, html)
  const { elements } = await analyzeClone(file)
  assert.equal(new Set(elements.map((el) => el.selector)).size, elements.length)
  assert.doesNotMatch(JSON.stringify(elements), /private|Too deep|unstable/)
  for (const { selector } of elements) {
    assert.ok(selector.length <= 512)
    assert.match(selector, /^body(?:>[a-z][a-z0-9-]{0,31}:nth-of-type\([1-9]\d{0,3}\)){1,24}$/)
  }
  assert.ok(elements.some((el) => el.tag === 'svg' && el.kind === 'text' && el.text === 'Brand logo'))
  assert.ok(elements.some((el) => el.text === 'Arrives from the side'))
  assert.ok(elements.some((el) => el.kind === 'link' && el.text === 'Contact'))
  assert.ok(elements.some((el) => el.text === 'Folio'))
  assert.ok(!elements.some((el) => el.text.length === 1))
  assert.ok(elements.some((el) => el.tag === 'h2' && el.section === 'projects' && el.y > 900))
  assert.ok(elements.some((el) => el.kind === 'link' && el.section === 'projects'))
  assert.ok(elements.some((el) => el.tag === 'p' && el.text === 'Second caption'))

  // Hydration can change IDs and add script/style siblings before edits.
  const browser = await launchBrowser({ chromiumSandbox: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<!doctype html>' + html)
  const replay = await page.evaluate((elements) => {
    const main = document.querySelector('main')
    main.id = 'remounted'
    document.body.prepend(document.createElement('style'))
    main.prepend(document.createElement('script'))
    const section = document.querySelector('section')
    section.style.visibility = 'visible'
    section.style.opacity = 1
    for (const { selector, tag, text } of elements) {
      const matches = document.querySelectorAll(selector)
      if (matches.length !== 1 || matches[0].localName !== tag) return null
      if (text === 'Second caption') matches[0].textContent = 'Updated'
    }
    return Array.from(section.querySelectorAll('a p'), (el) => el.textContent)
  }, elements)
  assert.deepEqual(replay, ['First caption', 'Updated'])
})

test('links captions and media to their own card, without using controls or hidden labels as context', async (t) => {
  const file = await fixture(
    t,
    '<header><a href="/">Avery</a><nav><a href="#projects">Projects</a></nav></header>' +
      '<section id="projects"><h2>Selected projects</h2>' +
      ['Bridge', 'Harbour']
        .map(
          (title) =>
            '<article><img width="80" height="70" alt="Cover" data-lazy-src="preview.png">' +
            '<header><h3>' +
            title +
            '</h3></header><div><p>Design and code</p><a href="/detail">Details</a></div></article>',
        )
        .join('') +
      '<button>Mute</button></section>' +
      '<section><h2 style="opacity:0">Hidden heading</h2><p>Visible caption</p></section>' +
      '<section><h2>https://unrelated.example/private</h2><p>Additional caption</p></section>' +
      '<section><h2>Early work</h2><p>First line</p><h2>Latest work</h2><p>Second line</p></section>' +
      '<section><h2>Other projects</h2><div class="grid">' +
      ['Seats', 'Archives']
        .map((title) => '<div><h3>' + title + '</h3><span>Project role</span></div>')
        .join('') +
      '</div></section>',
  )
  const { elements } = await analyzeClone(file)
  const get = (text) => elements.find((e) => e.text === text)
  assert.equal(get('Avery').control, undefined)
  assert.equal(get('Projects').control, true)
  assert.equal(get('Mute').control, true)
  for (const [i, title] of ['Bridge', 'Harbour'].entries()) {
    const heading = get(title)
    assert.ok(heading.group > 0)
    assert.equal(heading.section, 'projects')
    assert.equal(heading.context, 'Selected projects')
    assert.equal(heading.groupIndex, i + 1)
    const group = elements.filter((e) => e.group === heading.group && e !== heading)
    assert.deepEqual(
      group.map((e) => e.text),
      ['Cover', 'Design and code', 'Details'],
    )
    assert.ok(group.every((e) => e.context === title && e.groupIndex === i + 1 && !e.control))
  }
  assert.notEqual(get('Bridge').group, get('Harbour').group)
  assert.ok(get('Bridge').collection > 0)
  assert.equal(get('Bridge').collection, get('Harbour').collection)
  assert.notEqual(get('Bridge').collection, get('Seats').collection)
  assert.equal(get('Visible caption').context, undefined)
  assert.equal(get('Additional caption').context, undefined)
  assert.equal(get('First line').context, 'Early work')
  assert.equal(get('Second line').context, 'Latest work')
  assert.deepEqual(
    elements.filter((e) => e.text === 'Project role').map((e) => [e.context, e.groupIndex]),
    [
      ['Seats', 1],
      ['Archives', 2],
    ],
  )
})

test('refuses failed builds and stale failures that replay only a single short label', async (t) => {
  for (const summary of [
    { build: 'failed' },
    { build: 'passed', errors: ['Page 1. Uncaught ReferenceError.'] },
    { build: 'passed', errors: ['Page 1 playback appeared blank in every sampled view.'] },
    { build: 'passed', warnings: ['Loading screen still visible on page 1 at 1440 px'] },
  ]) {
    const file = await fixture(t, '<h1>Ready</h1>', summary)
    await assert.rejects(analyzeClone(file), /did not render/)
  }
})

test('live first-page content can supersede an old script error, blank warning or secondary page failure', async (t) => {
  const file = await fixture(
    t,
    '<main><h1>Starting</h1></main><script>history.replaceState(null,"","/");' +
      'setTimeout(()=>{document.querySelector("main").innerHTML="<h1>Studio work</h1><p>Interactive projects and identity design</p>";document.body.style.height="2600px"},1300)</script>',
    {
      build: 'passed',
      errors: ['Page 1. Uncaught TypeError.', 'Page 2 playback appeared blank in every sampled view.'],
      warnings: ['No visible content detected at page-1-1440'],
      frames: [{ name: 'page-1-1440', height: 2600 }],
    },
  )
  const result = await analyzeClone(file)
  assert.equal(result.review, true)
  assert.ok(result.elements.some((e) => e.text === 'Studio work'))
  assert.ok(result.preview.length > 500)
})

test('a different route failing does not block a minimal home page with a hidden loader', async (t) => {
  const file = await fixture(
    t,
    '<div style="opacity:0"><div id="loader" style="position:fixed;inset:0">Loading</div></div><h1>Portfolio</h1>',
    { build: 'passed', errors: ['Page 2. Uncaught TypeError.'] },
  )
  const result = await analyzeClone(file)
  assert.equal(result.review, true)
  assert.ok(result.elements.some((e) => e.text === 'Portfolio'))
})

test('a late script error keeps a substantial visible page editable and hidden fallback text is ignored', async (t) => {
  const file = await fixture(
    t,
    '<main><h1>Riley designs websites</h1><p>Selected product and editorial design work</p>' +
      '<p style="opacity:0">The scene could not load.</p><p style="margin-top:1300px">WebGL is unavailable</p></main>' +
      '<script>setTimeout(()=>{throw Error("private diagnostic")},200)</script>',
  )
  const result = await analyzeClone(file)
  assert.equal(result.review, true)
  assert.ok(result.elements.some((e) => e.text === 'Riley designs websites'))
  assert.doesNotMatch(JSON.stringify(result), /private diagnostic/)
})

test('old success cannot override a visible failure or a blank live render', async (t) => {
  const file = await fixture(t, '<h1>Access denied</h1><p>Private error text</p>')
  await assert.rejects(
    analyzeClone(file),
    (error) => error.reason === 'blocked' && !error.message.includes('Private'),
  )
  const broken = await fixture(
    t,
    '<main><h1>Studio</h1><p>Work</p></main><script>document.body.innerHTML="";throw Error("failed")</script>',
  )
  await assert.rejects(
    analyzeClone(broken),
    (error) => error.reason === 'elements' || error.reason === 'blank',
  )
})

test('a repaired Elementor ZIP must still pass a new playback check before matching', async (t) => {
  const summary = {
    build: 'passed',
    errors: ['Page 1. Uncaught ReferenceError.', 'Page 1. Uncaught TypeError.'],
  }
  const markup =
    '<script src="https://mirror.invalid/wp-content/plugins/elementor/assets/js/frontend.min.js"></script>' +
    '<main><h1>Work by Riley</h1><section data-settings=\'{"motion_fx_translateY_effect":"yes"}\'><p>Selected projects</p></section></main>'
  const assets = {
    'public/wp-content/uploads/icon.svg': strToU8('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  }
  const restored = await analyzeClone(await fixture(t, markup, summary, assets))
  assert.ok(restored.elements.some((e) => e.text === 'Work by Riley'))
  const broken = await fixture(
    t,
    markup + '<script>throw new TypeError("live failure")</script>',
    summary,
    assets,
  )
  await assert.rejects(analyzeClone(broken), /did not render/)
})

test('rejects a live scene failure even with a passing saved report', async (t) => {
  const file = await fixture(t, '<header>Portfolio</header><main><p>The scene could not load.</p></main>')
  await assert.rejects(
    analyzeClone(file),
    (error) => error.reason === 'scene' && /did not render/.test(error.message),
  )
})

test('records the size of a rendered web component canvas without accessing its private DOM', async (t) => {
  const file = await fixture(
    t,
    '<article></article><script>' +
      'const root=document.querySelector("article").attachShadow({mode:"closed"});' +
      'const c=document.createElement("canvas"); c.width=640; c.height=240; root.append(c);' +
      'const ctx=c.getContext("2d"); ctx.fillRect(0,0,320,240);' +
      'root.append("Private content");</script>',
  )
  const { elements } = await analyzeClone(file)
  assert.equal(elements.length, 1)
  assert.equal(elements[0].kind, 'canvas')
  assert.equal(elements[0].selector, '')
  assert.equal(elements[0].w, 640)
  assert.equal(elements[0].h, 240)
  assert.equal(elements[0].text, '')
})

test('rejects blank mounted canvases and loading-only screens', async (t) => {
  for (const html of ['<canvas></canvas>', '<p>Loading...</p>']) {
    const file = await fixture(t, html)
    await assert.rejects(analyzeClone(file), /did not render/)
  }
})
