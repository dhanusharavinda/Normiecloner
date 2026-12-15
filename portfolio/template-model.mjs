// Both the inspector and the public renderer use these stable template parts.
// A draft stores only keys and constrained values, never a selector or raw CSS.
const group = (label, selector, parent) => ({ label, selector, parent, group: true })
const field = (label, selector, parent, field) => ({
  label,
  selector,
  parent,
  field,
  copy: field === 'profile' ? 'Profile' : field.startsWith('link') ? 'View project' : undefined,
})
const caption = (label, selector, parent, copy) => ({ label, selector, parent, copy })
export const templateParts = {
  page: group('Page', 'main'),
  header: group('Header', 'header'),
  name: field('Name', 'header strong', 'header', 'name'),
  headerContact: caption('Contact link', 'header a[href="#contact"]', 'header', 'Contact'),
  headerProfile: field('Profile link', 'header a[target]', 'header', 'profile'),
  intro: group('Introduction', '#intro'),
  introCopy: group('Intro text', '#intro > div:not(.room,.echo)', 'intro'),
  role: field('Role', '#intro .role', 'intro', 'role'),
  headline: field('Headline', '#intro h1', 'intro', 'headline'),
  bio: field('About you', ':is(#intro,.bioPanel) p', 'intro', 'bio'),
  portrait: field('Portrait or artwork', ':is(#intro,.bioPanel) :is(.heroArt,.room)', 'intro', 'portrait'),
  reel: caption('Showreel', '#projects .reel', 'projects', 'Motion studies'),
  projects: group('Projects', '#projects'),
  section: field('Work heading', '#projects h2', 'projects', 'section'),
  cards: group('Project grid', '#projects .work', 'projects'),
}
for (const n of [1, 2]) {
  const parent = 'project' + n
  const article = 'article[data-number="' + n + '"]'
  templateParts[parent] = group('Project ' + n, article, 'cards')
  for (const [prefix, label, tag] of [
    ['photo', 'Image', 'img'],
    ['title', 'Title', 'h3'],
    ['body', 'Description', 'p'],
    ['link', 'Link', 'a'],
  ]) {
    const key = prefix + n
    templateParts[key] = field(label, article + ' ' + tag, parent, key)
  }
}
for (const [key, label] of [
  ['skills', 'Skills'],
  ['experience', 'Experience'],
  ['education', 'Education'],
  ['contact', 'Contact'],
]) {
  const parent = key + 'Block'
  templateParts[parent] = group(label, '#' + key)
  templateParts[key + 'Heading'] = caption(
    'Heading',
    '#' + key + ' h2',
    parent,
    key === 'contact' ? 'Get in touch' : label,
  )
  if (key !== 'contact') templateParts[key] = field(label + ' text', '#' + key + ' p', parent, key)
}
Object.assign(templateParts, {
  email: field('Email link', '#contact a[href^="mailto:"]', 'contactBlock', 'email'),
  profile: field('Profile link', '#contact a[target]', 'contactBlock', 'profile'),
  footer: group('Footer', 'footer'),
  footerName: field('Name', 'footer span', 'footer', 'name'),
  footerProfile: field('Profile link', 'footer a[target]', 'footer', 'profile'),
  back: caption('Back to top link', 'footer a[href="#intro"]', 'footer', 'Back to top ↑'),
})
export const templateBounds = {
  size: [10, 160],
  weight: [100, 900, 50],
  lineHeight: [0.5, 4, 0.05],
  tracking: [-6, 24, 0.1],
  padding: [0, 200],
  paddingInline: [0, 200],
  marginTop: [-100, 300],
  marginBottom: [-100, 300],
  radius: [0, 200],
  borderWidth: [0, 32],
  width: [1, 100],
  height: [1, 2000],
  gap: [0, 200],
  columns: [1, 4],
  opacity: [0, 100],
  scale: [1, 300],
  rotate: [-180, 180],
}
export const templateChoices = {
  align: { left: 'Left', center: 'Center', right: 'Right' },
  font: { sans: 'Sans serif', serif: 'Serif', mono: 'Mono' },
  flow: { stack: 'Stack', row: 'Row', grid: 'Grid' },
  fit: { cover: 'Cover', contain: 'Contain', fill: 'Stretch', 'scale-down': 'Scale down' },
  position: { center: 'Center', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right' },
}

export function cleanTemplateEdits(raw) {
  const edits = {}
  for (const [id, part] of Object.entries(templateParts)) {
    const input = raw?.[id]
    if (!input || typeof input !== 'object') continue
    const style = {}
    if (id !== 'page' && input.hidden === true) style.hidden = true
    if (part.copy && typeof input.text === 'string' && input.text.trim())
      style.text = input.text.trim().slice(0, 100)
    for (const [property, [min, max, step = 1]] of Object.entries(templateBounds)) {
      if (!part.group && (property === 'columns' || property === 'gap')) continue
      if (Number.isFinite(input[property]))
        style[property] = Number(
          Math.max(min, Math.min(max, Math.round(input[property] / step) * step)).toFixed(2),
        )
    }
    for (const property of ['color', 'background', 'borderColor']) {
      if (typeof input[property] === 'string' && /^#[\da-f]{6}$/i.test(input[property]))
        style[property] = input[property]
    }
    for (const [key, choices] of Object.entries(templateChoices)) {
      if (key === 'flow' && !part.group) continue
      if (typeof input[key] === 'string' && Object.hasOwn(choices, input[key])) style[key] = input[key]
    }
    if (Object.keys(style).length) edits[id] = style
  }
  return edits
}
