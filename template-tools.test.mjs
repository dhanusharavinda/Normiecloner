import test from 'node:test'
import assert from 'node:assert/strict'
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
