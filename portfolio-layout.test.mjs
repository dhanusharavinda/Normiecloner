import test from 'node:test'
import assert from 'node:assert/strict'
import { launchBrowser } from './browser.mjs'
import { mappedLayout, cleanLayout } from './portfolio/layout.mjs'
import { markup, renderPage } from './portfolio/render.mjs'
import { cleanProject, preset } from './portfolio/model.mjs'

const theme = { ...preset(3), align: 'left' }
function sample() {
  const elements = [
    { id: 'e1', x: 730, y: 290, w: 540, h: 30, size: 22, color: '#ad2300' },
    { id: 'e2', x: 650, y: 145, w: 650, h: 90, size: 82, weight: 800, font: 'mono' },
    { id: 'e3', x: 680, y: 350, w: 580, h: 85, size: 20 },
    { id: 'e4', x: 780, y: 710, w: 520, h: 48, size: 36 },
    { id: 'e5', x: 120, y: 710, w: 530, h: 48, size: 36 },
    { id: 'e6', x: 660, y: 900, w: 640, h: 60, size: 26 },
    { id: 'e7', x: 120, y: 100, w: 420, h: 510, kind: 'image' },
  ]
  const bindings = {
    e1: 'role',
    e2: 'headline',
    e3: 'bio',
    e4: 'title1',
    e5: 'title2',
    e6: 'skills',
    e7: 'portrait',
  }
  const fields = {
    name: 'Lee',
    role: 'Product designer',
    headline: 'Hello',
    bio: 'About me',
    title1: 'Case 1',
    title2: 'Case 2',
    skills: 'Design',
    email: 'hello@me.test',
    portrait: 'data:image/jpeg;base64,/9j/AAAA',
  }
  return cleanProject({ fields, theme, layout: mappedLayout(elements, bindings, theme) })
}

test('capture stores only one safe measured element per field and retains the scene branch', () => {
  const project = sample()
  const el = project.layout[0]
  assert.equal(cleanLayout([el, { ...el, field: 'name' }, { ...el, id: 'e21' }]).length, 1)
  assert.equal(cleanLayout([{ ...el, id: 'e2"><script>' }]).length, 0)
  project.layout.at(-1).kind = 'canvas'
  project.theme.motion = 'webgl'
  assert.match(markup(project), /class="room"><canvas data-source="e7" data-portrait/)
  assert.doesNotMatch(markup(project), /intro measured/)
})

test('mapped fields track measured geometry, respond to edits and reflow at small widths', async (t) => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const project = sample()
  await page.setContent(renderPage(project))
  const boxes = async () =>
    page.locator('[data-source]').evaluateAll((nodes) =>
      Object.fromEntries(
        nodes.map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect()
          const { fontSize, fontWeight, fontFamily, color } = getComputedStyle(el)
          return [el.dataset.source, { x, y, width, height, fontSize, fontWeight, fontFamily, color }]
        }),
      ),
    )
  const measured = await boxes()
  for (const el of project.layout) {
    const rect = measured[el.id]
    assert.ok(Math.abs(rect.x - el.x) < 6, JSON.stringify({ el, rect }))
    assert.ok(Math.abs(rect.width - el.w) < 6, JSON.stringify({ el, rect }))
  }
  assert.ok(measured.e2.y < measured.e1.y)
  assert.equal(measured.e2.fontWeight, '800')
  assert.match(measured.e2.fontFamily, /monospace/)
  assert.equal(Math.round(parseFloat(measured.e2.fontSize)), 82)
  assert.equal(measured.e1.color, 'rgb(173, 35, 0)')
  assert.deepEqual(
    await page.locator('article').evaluateAll((nodes) => nodes.map((el) => el.dataset.number)),
    ['2', '1'],
  )
  Object.assign(project.theme, { headingScale: 5, weight: 600, font: 'sans', ink: '#000000' })
  Object.assign(project.fields, {
    headline: 'Q'.repeat(240),
    name: 'A'.repeat(120),
    bio: '<script>'.repeat(150),
    title1: 'B'.repeat(160),
    skills: 'K'.repeat(600),
  })
  await page.setContent(renderPage(project))
  const edited = await boxes()
  assert.equal(edited.e2.fontSize, '72px')
  assert.equal(edited.e2.fontWeight, '600')
  assert.equal(edited.e1.color, 'rgb(0, 0, 0)')
  assert.equal(await page.locator('script').count(), 0)
  for (const width of [1440, 1024, 850, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    const b = await boxes()
    assert.ok(b.e1.y >= b.e2.y + b.e2.height)
    assert.ok(b.e3.y >= b.e1.y + b.e1.height)
  }
})
