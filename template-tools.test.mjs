import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'
import { cleanProject, preset, templates } from './portfolio/model.mjs'
import { markup, renderPage } from './portfolio/render.mjs'

const fields = {
  name: 'Yara Day',
  headline: 'I build navigation tools.',
  role: 'Map illustrator',
  link1: 'https://example.org/map',
  email: 'portfolio@example.org',
  title1: 'Museum floorplan',
  body1: 'A guide to the galleries.',
  photo1: 'data:image/jpeg;base64,/9j/AAAA',
  title2: 'City walk',
  skills: 'Cartography',
}

test('removing a template section, card, or child omits it from public markup across all templates', () => {
  const hidden = { hidden: true }
  for (const [index] of templates.entries()) {
    const templateEdits = { contactBlock: hidden, project2: hidden, photo1: hidden, portrait: hidden }
    const project = cleanProject({ fields, theme: preset(index), templateEdits })
    const html = markup(project)
    assert.doesNotMatch(html, /portfolio@example|#contact|id="contact"|City walk|data:image|<canvas|<img/)
    assert.match(html, /Museum floorplan/)
    assert.match(html, /A guide to the galleries/)
    assert.doesNotMatch(
      markup({ ...project, templateEdits: { project1: hidden, project2: hidden } }),
      /id="projects"/,
    )
    const restored = markup({ ...project, templateEdits: {} })
    assert.match(restored, /data:image/)
    assert.match(restored, /City walk/)
    assert.match(restored, /#contact/)
  }
})

test('template styling cannot store arbitrary selectors, unsafe CSS or unescaped labels', () => {
  const project = cleanProject({
    fields,
    theme: preset(1),
    templateEdits: {
      'main,body': { hidden: true },
      headline: {
        color: '#07588a',
        font: 'mono',
        size: 900,
        background: 'url(https://tracker.invalid)',
        selector: '*',
      },
      skillsHeading: { text: '<img onerror=alert()>', align: 'left;display:none' },
      link1: { text: 'See the map' },
      role: { hidden: true },
    },
  })
  assert.deepEqual(project.templateEdits.headline, { color: '#07588a', font: 'mono', size: 160 })
  const html = renderPage(project)
  assert.doesNotMatch(html, /tracker\.invalid|<img onerror|left;display:none|main,body|Map illustrator/)
  assert.match(html, /See the map ↗/)
  assert.match(html, /&lt;img onerror=alert\(\)&gt;/)
  assert.match(html, /#intro h1\{[^}]*color:#07588a/)
})

test('all template layouts validate numeric overrides, grid settings and image fit', () => {
  for (const [index] of templates.entries()) {
    const project = cleanProject({
      fields,
      theme: preset(index),
      templateEdits: {
        page: { hidden: true, width: 86, paddingInline: 30 },
        cards: { flow: 'grid', columns: 6, gap: 12.4 },
        headline: {
          width: 50,
          opacity: 0,
          lineHeight: 1.26,
          tracking: -1.22,
          height: 234,
          columns: 8,
          flow: 'stack',
        },
        project1: { borderWidth: 2, borderColor: '#efeded', padding: 0, marginTop: -12 },
        photo1: { fit: 'contain', position: 'bottom', height: 295 },
        footer: { flow: '__proto__', paddingInline: '10px', marginBottom: NaN, borderColor: 'var(--danger)' },
      },
    })
    assert.deepEqual(project.templateEdits.page, { width: 86, paddingInline: 30 })
    assert.deepEqual(project.templateEdits.cards, { flow: 'grid', columns: 4, gap: 12 })
    assert.deepEqual(project.templateEdits.headline, {
      width: 50,
      opacity: 0,
      lineHeight: 1.25,
      tracking: -1.2,
      height: 234,
    })
    assert.equal(project.templateEdits.footer, undefined)
    const html = renderPage(project)
    assert.match(html, /#projects \.work\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/)
    assert.match(html, /#intro h1\{[^}]*opacity:0!important[^}]*height:234px/)
    assert.match(
      html,
      /article\[data-number="1"\] img\{[^}]*object-fit:contain!important;object-position:bottom/,
    )
    assert.doesNotMatch(
      markup({ ...project, templateEdits: { cards: { hidden: true }, introCopy: { hidden: true } } }),
      /Museum floorplan|I build navigation tools/,
    )
  }
})

test('template sliders follow the selected layer, survive undo and publish the same dimensions', async (t) => {
  const server = createServer((req, res) => studio(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const studio = createStudio({
    origin,
    directory: ':memory:',
    mapper: async () => ({
      fields: {
        name: fields.name,
        role: fields.role,
        headline: fields.headline,
        title1: fields.title1,
        title2: fields.title2,
      },
      bindings: { e1: 'name', e2: 'role', e3: 'headline' },
    }),
  })
  t.after(() => {
    studio.close()
    server.close()
  })
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(origin + '/studio')
  await page.selectOption('#template', '0')
  await page.click('#prepare')
  await page.waitForSelector('#upload')
  await page.setInputFiles('#file', {
    name: 'cv.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'Yara Day\nMap illustrator\nI build navigation tools and city route maps for museums. Skills include cartography and visual design.',
    ),
  })
  await page.click('#create')
  await page.waitForSelector('#complete')
  const panel = page.locator('#templateInspector')
  const select = panel.locator('[data-part=list]')
  await page.frameLocator('iframe').locator('h1').click()
  await panel.locator('summary').click()
  const width = panel.locator('[data-style=width]')
  const slider = panel.locator('[data-slider=width]')
  const expectWidth = async (value) => {
    await page.waitForFunction(
      (value) => document.querySelector('#templateInspector [data-slider=width]').value === value,
      value,
    )
    assert.equal(await width.inputValue(), value)
  }
  await slider.press('Home')
  await expectWidth('1')
  await width.fill('73')
  await expectWidth('73')
  await slider.press('ArrowRight')
  await expectWidth('74')
  await page.click('#undo')
  await expectWidth('73')
  await page.click('#redo')
  await expectWidth('74')
  await page.click('#phone')
  await page.waitForFunction(() => {
    const node = document.querySelector('iframe').contentDocument.querySelector('h1')
    return (
      node.ownerDocument.defaultView.innerWidth <= 390 &&
      document.querySelector('#templateInspector [data-slider=height]').valueAsNumber === node.offsetHeight
    )
  })
  await page.click('#desktop')
  await panel.getByRole('button', { name: 'Reset width (%)' }).click()
  await page.waitForFunction(
    () => document.querySelector('#templateInspector [data-style=width]').value === '',
  )
  await page.click('#undo')
  await expectWidth('74')
  await select.selectOption('intro')
  assert.equal(await width.inputValue(), '')
  await width.fill('88')
  await expectWidth('88')
  await select.selectOption('cards')
  await panel.locator('[data-style=flow]').selectOption('grid')
  await panel.locator('[data-slider=columns]').press('Home')
  await panel.locator('[data-style=gap]').fill('32')
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('.work')).rowGap ===
      '32px',
  )
  await select.selectOption('headline')
  await expectWidth('74')
  await page.click('#publish')
  await page.click('#confirm')
  await page.waitForSelector('#published:visible')
  const visitor = await browser.newPage()
  await visitor.goto(await page.getAttribute('#published', 'href'))
  assert.deepEqual(
    await visitor.locator('.work').evaluate((el) => {
      const css = getComputedStyle(el)
      return [css.gridTemplateColumns.split(' ').length, css.rowGap]
    }),
    [1, '32px'],
  )
  assert.equal(
    await visitor
      .locator('h1')
      .evaluate((el) => Math.round((el.offsetWidth / el.parentElement.clientWidth) * 100)),
    74,
  )
  assert.deepEqual(errors, [])
})
