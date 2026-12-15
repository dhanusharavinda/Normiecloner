import { cleanLayout } from './layout.mjs'
import { cleanLayers } from './layers.mjs'
import { cleanTemplateEdits } from './template-model.mjs'
export const limits = {
  name: 120,
  role: 120,
  headline: 240,
  bio: 1500,
  email: 254,
  skills: 600,
  experience: 2000,
  education: 2000,
  section: 80,
  title1: 160,
  body1: 1500,
  link1: 1024,
  title2: 160,
  body2: 1500,
  link2: 1024,
  alt1: 180,
  alt2: 180,
  profile: 1024,
}
export const sections = ['intro', 'projects', 'skills', 'experience', 'education', 'contact']
export const templates = [
  ['Folio', 'Product design', '#f5f2e9', '#162c27', '#ce4928', 'serif', 'split', 'webgl', 7.4, 400],
  ['Source', 'Development', '#101915', '#e6efe6', '#bdf498', 'mono', 'stack', 'reveal', 6.4, 600],
  ['Evidence', 'Data analytics', '#f2f6fb', '#102945', '#2462c7', 'sans', 'grid', 'ambient', 6.6, 700],
  ['Byline', 'Writing', '#fff6f0', '#57262b', '#ab3545', 'serif', 'stack', 'none', 7.9, 400],
  ['Cut', 'Video editing', '#181817', '#fffdf7', '#ffdf46', 'sans', 'split', 'webgl', 8, 900],
  ['Signal', 'Marketing', '#ffdfd4', '#492416', '#9e311b', 'sans', 'stack', 'ambient', 8.8, 700],
  ['Fieldnotes', 'Research', '#f3efd9', '#36321b', '#70651b', 'serif', 'grid', 'reveal', 6.8, 400],
  ['Studio', 'Brand design', '#ffdbed', '#181b50', '#354dce', 'sans', 'split', 'ambient', 8.6, 900],
  ['Bridge', 'Career change', '#ebf4ef', '#153937', '#166356', 'serif', 'split', 'reveal', 6.9, 400],
  ['Debut', 'First job', '#eef0fb', '#232a40', '#335cb4', 'sans', 'stack', 'webgl', 7.2, 600],
  [
    'Afterglow',
    'Motion & creative development',
    '#191818',
    '#fff8ee',
    '#ff512d',
    'mono',
    'stack',
    'ambient',
    6,
    500,
    'motion',
  ],
  [
    'Imprint',
    'Portrait & web design',
    '#faf9f7',
    '#202020',
    '#252525',
    'sans',
    'split',
    'ambient',
    9.5,
    400,
    'portrait',
  ],
  [
    'Inkwell',
    'Product & case studies',
    '#ecebe7',
    '#191a20',
    '#323952',
    'sans',
    'grid',
    'ambient',
    10,
    400,
    'product',
  ],
]
// Existing projects keep their preset indices when the gallery changes.
export const editions = templates.flatMap((template, index) => (template[10] ? [index] : []))
export function preset(index) {
  const [name, , background, ink, accent, font, layout, motion, headingScale, weight] = templates[index]
  return {
    background,
    ink,
    accent,
    font,
    layout,
    motion,
    headingScale,
    weight,
    ...(templates[index][10] ? { edition: templates[index][10] } : {}),
    align: ['Byline', 'Debut'].includes(name) ? 'center' : 'left',
    radius: ['Folio', 'Bridge', 'Debut'].includes(name) ? 18 : 0,
    columns: ['Source', 'Fieldnotes', 'Byline'].includes(name) ? 1 : 2,
    order:
      name === 'Bridge'
        ? ['intro', 'experience', 'skills', 'projects', 'education', 'contact']
        : [...sections],
  }
}

export function link(value) {
  if (!value) return ''
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch {}
  return ''
}

export function cleanTheme(raw = {}) {
  const theme = preset(0)
  if (editions.some((index) => templates[index][10] === raw.edition)) theme.edition = raw.edition
  for (const key of ['background', 'ink', 'accent']) {
    if (typeof raw[key] === 'string' && /^#[a-f0-9]{6}$/i.test(raw[key])) theme[key] = raw[key]
  }
  const choices = {
    font: ['serif', 'sans', 'mono'],
    layout: ['stack', 'split', 'grid'],
    motion: ['none', 'reveal', 'ambient', 'webgl'],
    align: ['left', 'center'],
  }
  for (const [key, values] of Object.entries(choices)) {
    if (values.includes(raw[key])) theme[key] = raw[key]
  }
  for (const [key, min, max] of [
    ['weight', 300, 900],
    ['radius', 0, 40],
    ['headingScale', 3, 13],
    ['columns', 1, 3],
  ]) {
    if (Number.isFinite(raw[key]))
      theme[key] = Math.max(min, Math.min(max, key === 'headingScale' ? raw[key] : Math.round(raw[key])))
  }
  const order = Array.isArray(raw.order) ? raw.order.filter((key) => sections.includes(key)) : []
  theme.order = [...new Set([...order, ...sections])]
  return theme
}

const photos = ['photo1', 'photo2', 'portrait']

// Keep shared profile photos and individual replacements within the same
// publication budget. References to an existing photo do not add another copy.
export function checkImages(fields, imageEdits = {}, layers = {}) {
  let total = 0
  function count(image) {
    if (
      typeof image !== 'string' ||
      image.length > 450000 ||
      !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image)
    )
      throw Error('Choose a smaller image and try again.')
    total += image.length
    if (total > 1350000)
      throw Error('Image limit reached. Use a smaller file, reuse a project photo or reset another image.')
  }
  for (const key of photos) if (fields?.[key]) count(fields[key])
  for (const [id, value] of Object.entries(imageEdits)) {
    if (!/^e(?:[1-9]\d?|100)$/.test(id)) throw Error('Invalid image selection.')
    if (!photos.includes(value) && value !== 'hide' && value !== 'original') count(value)
  }
  for (const layer of Object.values(layers)) {
    if (layer.image !== undefined && !photos.includes(layer.image) && layer.image !== 'hide')
      count(layer.image)
  }
}

export function cleanProject(project) {
  const fields = {}
  for (const [key, max] of Object.entries(limits)) {
    const value = project.fields?.[key]
    if (typeof value !== 'string' || !value.trim()) continue
    if (value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))
      throw Error('Check the length or format of ' + key + '.')
    const text = value.trim()
    if (['link1', 'link2', 'profile'].includes(key) && !link(text))
      throw Error('Links must start with https:// or http://.')
    if (key === 'email' && !/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(text))
      throw Error('Check your email address.')
    fields[key] = text
  }
  for (const key of photos) if (project.fields?.[key]) fields[key] = project.fields[key]
  const result = { fields, theme: cleanTheme(project.theme) }
  const layout = cleanLayout(project.layout)
  if (layout.length) result.layout = layout
  if (typeof project.generation === 'string' && /^[a-f0-9-]{36}$/.test(project.generation))
    result.generation = project.generation
  if (result.generation && project.clone === true) {
    result.clone = true
    if (project.textOnly === true) result.textOnly = true
    if (project.layers) result.layers = cleanLayers(project.layers)
    result.imageEdits = { ...project.imageEdits }
    result.edits = {}
    for (const [id, value] of Object.entries(project.edits || {})) {
      if (!/^e(?:[1-9]\d?|100)$/.test(id) || typeof value !== 'string') throw Error('Invalid element edit.')
      if (value.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))
        throw Error('Shorten the selected text.')
      result.edits[id] = value
    }
  }
  if (!result.clone && project.templateEdits) result.templateEdits = cleanTemplateEdits(project.templateEdits)
  if (!result.clone && result.theme.edition && project.reel != null) {
    if (typeof project.reel !== 'string' || !/^[a-f0-9]{32}$/.test(project.reel))
      throw Error('Check your video upload.')
    result.reel = project.reel
  }
  checkImages(fields, result.imageEdits, result.layers)
  return result
}
