import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cleanProject } from './portfolio/model.mjs'
import { capturedFields } from './real-template-maps.mjs'

// A short set of label anchors in place of the private interactive archives.
// The scanner measures different indexes as the page entrance finishes.
function fixture(labels) {
  return ['img|cover', ...labels, 'canvas|scene'].map((line, i) => {
    const [tag, text] = line.includes('|') ? line.split('|') : ['div', line]
    const kind = { img: 'image', canvas: 'canvas', a: 'link' }[tag] || 'text'
    return {
      id: 'e' + (i + 1),
      section: 'about',
      kind,
      tag,
      text,
      selector:
        'body>main:nth-of-type(4)>article:nth-of-type(' +
        (i + 1) +
        ')>div:nth-of-type(1)>div:nth-of-type(1)>' +
        tag +
        ':nth-of-type(1)',
    }
  })
}

const labels = {
  animaticss: [
    'a|</animaticss>',
    'a|Escríbeme',
    'ANIMA',
    'TICSS',
    'h1|Headline',
    'CALCO VUESTRO',
    'Desarrollo web a medida',
    'Servicios',
    'Sobre mí',
    'Proceso',
    ...Array(17).fill('WORD'),
    'Servicios',
    '1 Desarrollo',
    'Desarrollos web',
    '2 Mejora',
    'Refactorización',
    '3 Consultoría',
    'Apoyo puntual',
    'Sobre mí',
    'Trabajo con estudios',
    'Mi papel',
    'Pongo especial',
    'Entiendo que',
    '1 Acompañamiento',
    '2 Revisión',
    '3 Desarrollo',
    '4 Ajustes',
    'a|VER PROYECTO',
    '¡Hagamos',
    'Algo increíble',
    'Juntos!',
    'a|hello@animaticss',
    'Aviso legal',
    'Privacidad',
    'Dispositivo',
  ],
  patrick: [
    'Patrick Tischendorf',
    'h1|Webdesigner',
    'Hi, ich bin',
    'Ausgewählte Projekte',
    'h3|PATTI',
    'h3|DEINBIR',
    'a|01 PATTI',
    'a|DEINBIR 02',
    'PT WEBS',
    'Alle Projekte',
    'Womit kann ich',
    'Webdesign',
    'Individuelle Websites',
    'Entwicklung',
    'Vom Design zur',
    '...und mehr',
    'Animationen,',
    'Das sagen meine',
    '"First"',
    '"Second"',
    '"Third"',
    'Lass uns',
    'Du hast',
    'a|+12 000 000',
    'a|mail@example.org',
    'LinkedIn',
    'Tischendorf',
    '© example',
    'Anfrage stellen',
    'Anfrage stellen',
    'Impressum',
    'Datenschutzerklärung',
    'DesignRush',
  ],
  vandana: [
    'a|VANDANA V A N D A N A',
    'p|D E S I G N E N G I N E E R',
    'PRODUCT DESIGNER AT',
    'I DESIGN PRODUCTS',
    'Selected work',
    'h3|Case',
    'p|Product Designer',
    'p|A voice AI',
    'a|View case study',
    'a|Open the first case study',
    'SOFIYA',
    'POMU',
    'Product design ●',
    'Product design ●',
    'Hi, I',
    'I did my undergrad',
    'When I',
    'a|Email ↗',
    'a|LinkedIn ↗',
    'VANDANA',
    'RAJESH',
    'a|mail@example.org',
    'a|linkedin.com',
    'a|OPEN ↗',
    'New York City',
    'Known source',
    'HackNYU',
    'Playground',
  ],
}

for (const [key, anchors] of Object.entries(labels)) {
  test(key + ' assigns live text to the captured nodes and leaves every media element alone', () => {
    const source = fixture(anchors)
    const original = structuredClone(source)
    const { fields, elements, formats, bindings, edits } = capturedFields(key, source)
    assert.deepEqual(source, original)
    const project = cleanProject({ generation: randomUUID(), clone: true, fields, edits })
    assert.deepEqual(project.fields, fields)
    assert.deepEqual(project.edits, edits)
    assert.ok(elements.length <= 100)
    assert.equal(new Set(elements.map((e) => e.id)).size, elements.length)
    assert.equal(new Set(elements.map((e) => e.selector)).size, elements.length)
    for (const e of elements) {
      assert.ok(['link', 'text'].includes(e.kind))
      assert.match(e.selector, /^body(?:>[a-z][a-z0-9-]*:nth-of-type\([1-9]\d*\)){1,24}$/)
      assert.match(e.id, /^e(?:[1-9]\d?|100)$/)
      assert.notEqual(Object.hasOwn(edits, e.id), Object.hasOwn(bindings, e.id))
      if (bindings[e.id]) assert.ok(fields[bindings[e.id]])
      if (formats[e.id]) assert.ok(bindings[e.id])
    }
    const names = elements.filter((e) => bindings[e.id] === 'name')
    assert.ok(names.length >= 3)
    assert.ok(Object.values(bindings).includes('headline'))
    assert.ok(Object.values(bindings).includes('email'))
    if (key === 'patrick') {
      assert.equal(Object.values(formats).filter((v) => v === 'profileName').length, 2)
      assert.doesNotMatch(JSON.stringify(elements), /\+12 000/)
    }
    if (key === 'vandana') {
      assert.ok(Object.values(bindings).filter((v) => v === 'title1').length >= 3)
      assert.ok(Object.values(bindings).filter((v) => v === 'title2').length >= 2)
    }
  })
}

test('unexpected captures fail before recording unrelated fields', () => {
  assert.throws(() => capturedFields('unknown', []), /Unknown/)
  for (const key of Object.keys(labels)) {
    const missing = fixture(labels[key].slice(1))
    assert.throws(() => capturedFields(key, missing), /capture changed/i)
  }
})
