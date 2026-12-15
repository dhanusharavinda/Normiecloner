import test from 'node:test'
import assert from 'node:assert/strict'
import { launchBrowser } from './browser.mjs'
import { installClone } from './portfolio/clone-runtime.mjs'
import { installInspector } from './portfolio/inspect-runtime.mjs'

const origin = 'http://editor.invalid'
const capture = 'http://offline.invalid'
const fixture =
  '<main><section style="display:grid!important"><h1><span>Original</span> <b>name</b></h1>' +
  '<p style="color:teal!important">Unmapped copy</p><a href="#target">Contact</a></section>' +
  '<section aria-label="Gallery"><video controls data-src="/original.webm" src="/original.webm" poster="/old.jpg" preload="none"><source src="/fallback.mp4"></video>' +
  '<img src="/old.jpg" alt="Photo"><canvas></canvas><iframe title="Old showreel"></iframe></section>' +
  '<footer id="target">Closing</footer></main>'
const payload = {
  normie: 'paint',
  fields: { headline: 'My work' },
  edits: {},
  layers: {},
  editing: true,
  inspect: true,
  slots: [
    {
      id: 'e1',
      kind: 'text',
      tag: 'h1',
      field: 'headline',
      selector: 'body>main:nth-of-type(1)>section:nth-of-type(1)>h1:nth-of-type(1)',
      text: 'Original name',
    },
  ],
}
async function open(t) {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  t.after(() => assert.deepEqual(errors, []))
  page.setDefaultTimeout(7500)
  await page.route('**/*', (r) => {
    if (r.request().url() === origin + '/')
      return r.fulfill({
        contentType: 'text/html',
        body:
          '<script>window.messages=[];window.shortcuts=[];addEventListener("message",e=>{messages.push(e.data);if(e.data.normie==="layers")window.layers=e.data.layers;if(e.data.normie==="keys")e.ports[0].onmessage=s=>shortcuts.push(s.data)})</script><iframe width="850" height="800" src="' +
          capture +
          '/"></iframe>',
      })
    if (r.request().url() === capture + '/')
      return r.fulfill({
        contentType: 'text/html',
        body:
          '<!doctype html><script>(' +
          installClone.toString() +
          ')(' +
          JSON.stringify(origin) +
          ',null,null,' +
          installInspector.toString() +
          ')</script>' +
          fixture,
      })
    return r.abort()
  })
  await page.goto(origin)
  const frame = () => page.frames().find((f) => f.url() === capture + '/')
  async function paint(patch = {}) {
    await page.evaluate((data) => frames[0].postMessage(data, 'http://offline.invalid'), {
      ...payload,
      ...patch,
    })
    // Synchronize with paint, including resets that do not send a new layer list.
    await frame().evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  }
  await paint()
  await page.waitForFunction(() => window.layers?.length)
  const layers = await page.evaluate(() => window.layers)
  const id = (tag) => layers.find((l) => l.tag === tag).id
  return { page, frame, paint, layers, id }
}

test('multi-row animated headings preserve words, nested typography and original glyphs on reset', async (t) => {
  const { page, frame, paint } = await open(t)
  await frame().evaluate(() => {
    const heading = document.createElement('h2')
    heading.innerHTML =
      '<div><span>O</span><span>n</span><span>e</span></div><div style="font-size:48px!important"><span>T</span><span>w</span><span>o</span></div>'
    document.body.append(heading)
  })
  await page.waitForFunction(() => window.layers.some((s) => s.tag === 'h2'))
  const id = await page.evaluate(() => window.layers.find((s) => s.tag === 'h2').id)
  const lines = frame().locator('h2 > div')
  const size = () =>
    lines
      .last()
      .locator('span')
      .first()
      .evaluate((s) => getComputedStyle(s).fontSize)
  await paint({ layers: { [id]: { text: 'Graphic designer', style: { fontSize: '25px' } } } })
  assert.deepEqual(
    (await lines.allTextContents()).map((s) => s.trim()),
    ['Graphic', 'designer'],
  )
  assert.equal(await size(), '25px')
  await lines.last().evaluate((row) => {
    row.parentElement.style.width = '82px'
    for (const cell of row.children) {
      cell.style.display = 'inline-block'
      cell.style.width = '36px'
    }
  })
  await paint({ layers: { [id]: { text: 'Graphic designer', style: { fontSize: '25px' } } } })
  assert.equal(
    await lines.last().evaluate((row) => row.firstElementChild.offsetTop === row.lastElementChild.offsetTop),
    true,
  )
  assert.ok(await lines.last().evaluate((row) => parseFloat(row.style.zoom) < 1))
  await paint()
  assert.equal(await lines.last().evaluate((row) => row.style.zoom), '')
  assert.deepEqual(await lines.allTextContents(), ['One', 'Two'])
  assert.equal(await size(), '48px')
})

test('inspector preserves mapped headings, edits late content, orders sections, adds links and resets in place', async (t) => {
  const { page, frame, paint, layers, id } = await open(t)
  const [intro, gallery] = layers.filter((l) => l.tag === 'section')
  assert.equal(id('h1'), 'e1')
  assert.equal(layers.find((l) => l.tag === 'video').parent, gallery.id)
  assert.equal(layers.find((l) => l.tag === 'video').controls, true)
  await paint({ normie: 'highlight', id: gallery.id })
  assert.equal(await frame().locator('[data-normie-hover]').getAttribute('aria-label'), 'Gallery')
  await paint({ normie: 'highlight', id: '' })
  assert.equal(await frame().locator('[data-normie-hover]').count(), 0)
  const heading = frame().locator('h1')
  assert.equal(await heading.textContent(), 'My work')
  await heading.locator('span').click()
  await page.waitForFunction(() =>
    messages.some((m) => m.normie === 'select' && m.id === 'e1' && m.field === 'headline'),
  )
  await frame().evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' })))
  await page.keyboard.press('Alt+ArrowUp')
  await page.waitForFunction(() => shortcuts.includes('parent'))
  assert.deepEqual(await page.evaluate(() => shortcuts), ['parent'])
  const inserted = 'a112233445566'
  const changes = {
    [intro.id]: { order: 1 },
    [gallery.id]: { order: 0, hidden: true },
    [id('p')]: { text: 'Literal <script> test', style: { color: '#ff8800', paddingTop: '5px' } },
    [inserted]: { add: { tag: 'a', after: id('p') }, text: 'See project', href: true },
  }
  await paint({ layers: changes, selected: id('p') })
  assert.equal(await frame().locator('main>section').first().getAttribute('aria-label'), 'Gallery')
  assert.equal(await frame().locator('video').isVisible(), false)
  const text = frame().locator('p')
  assert.equal(await text.textContent(), 'Literal <script> test')
  assert.equal(await text.evaluate((el) => el.childElementCount), 0)
  assert.deepEqual(
    await text.evaluate((el) => [
      el.style.color,
      el.style.paddingTop,
      el.hasAttribute('data-normie-selected'),
    ]),
    ['rgb(255, 136, 0)', '5px', true],
  )
  assert.equal(await frame().locator('p+a').textContent(), 'See project')
  await frame().evaluate(() =>
    document.querySelector('main').insertAdjacentHTML('beforeend', '<section><p>Late</p></section>'),
  )
  await page.waitForFunction(() => layers.some((l) => l.label === 'Late'))
  const late = await page.evaluate(() => layers.find((l) => l.label === 'Late').id)
  await paint({ layers: { ...changes, [late]: { hidden: true } } })
  assert.equal(await frame().locator('p').last().isVisible(), false)
  await paint()
  assert.equal(await text.first().textContent(), 'Unmapped copy')
  assert.equal(await text.first().evaluate((el) => el.style.getPropertyPriority('color')), 'important')
  assert.equal(await text.first().evaluate((el) => el.style.color), 'teal')
  assert.equal(await frame().locator('main>section').first().getAttribute('aria-label'), null)
  assert.ok(await frame().locator('video').isVisible())
  assert.equal(await frame().locator('a').count(), 1)
  await page.reload()
  await paint({ editing: false, inspect: false, layers: changes })
  await frame().locator('p+a').click()
  await page.waitForFunction((id) => messages.some((m) => m.normie === 'profile' && m.id === id), inserted)
  assert.equal(await frame().locator('p').textContent(), 'Literal <script> test')
  assert.equal(await frame().locator('video').isVisible(), false)
  assert.equal(await page.evaluate(() => window.layers), undefined)
})

test('video, poster, canvas and unmapped photos can be replaced, hidden and restored', async (t) => {
  const { frame, paint, id } = await open(t)
  const video = frame().locator('video')
  const jpeg = await frame().evaluate(() => document.createElement('canvas').toDataURL('image/jpeg'))
  const file = 'c'.repeat(32)
  await video.evaluate((el) => {
    el.dataset.marker = 'original'
    const source = document.createElement('canvas')
    const context = source.getContext('2d')
    el.srcObject = source.captureStream(1)
    el.muted = true
    context.fillRect(0, 0, 20, 20)
    return Promise.race([
      el.play(),
      new Promise((_, reject) => setTimeout(() => reject(Error('Video did not play')), 4000)),
    ])
  })
  await paint({ layers: { [id('video')]: { hidden: true } } })
  assert.equal(await video.evaluate((el) => el.paused), true)
  await video.evaluate((el) => {
    el.srcObject = null
  })
  await paint({
    layers: {
      [id('video')]: { video: file, controls: false, loop: true, muted: true },
      [id('img')]: { image: jpeg, alt: 'Project' },
      [id('canvas')]: { image: jpeg },
    },
  })
  assert.equal(await video.getAttribute('src'), '/__normie-video/' + file)
  await video.evaluate((el) => (el.src = '/lazy-loader.mp4'))
  await frame().locator('video[src^="/__normie-video/"]').waitFor()
  assert.deepEqual(await video.evaluate((el) => [el.controls, el.loop, el.muted]), [false, true, true])
  assert.equal(await frame().locator('img[alt=Project]').getAttribute('src'), jpeg)
  assert.equal(await frame().locator('canvas+img').getAttribute('src'), jpeg)
  await paint({ layers: { [id('video')]: { image: jpeg }, [id('iframe')]: { video: file } } })
  assert.equal(await video.first().getAttribute('poster'), jpeg)
  assert.equal(await video.first().getAttribute('src'), null)
  assert.equal(await frame().locator('iframe+video').getAttribute('src'), '/__normie-video/' + file)
  await paint()
  assert.equal(await video.count(), 1)
  assert.equal(await video.getAttribute('data-marker'), 'original')
  for (const [key, value] of Object.entries({
    src: '/original.webm',
    'data-src': '/original.webm',
    poster: '/old.jpg',
    preload: 'none',
    controls: '',
  })) {
    assert.equal(await video.getAttribute(key), value)
  }
  assert.equal(await video.locator('source').getAttribute('src'), '/fallback.mp4')
  assert.equal(await frame().locator('img').getAttribute('src'), '/old.jpg')
  assert.equal(await frame().locator('img').getAttribute('alt'), 'Photo')
  assert.ok(await frame().locator('canvas').isVisible())
})
