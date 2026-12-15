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
  header: group('Header', 'header'),
  name: field('Name', 'header strong', 'header', 'name'),
  headerContact: caption('Contact link', 'header a[href="#contact"]', 'header', 'Contact'),
  headerProfile: field('Profile link', 'header a[target]', 'header', 'profile'),
  intro: group('Introduction', '#intro'),
  role: field('Role', '#intro .role', 'intro', 'role'),
  headline: field('Headline', '#intro h1', 'intro', 'headline'),
  bio: field('About you', '#intro p', 'intro', 'bio'),
  portrait: field('Portrait or artwork', '#intro :is(.heroArt,.room)', 'intro', 'portrait'),
  projects: group('Projects', '#projects'),
  section: field('Work heading', '#projects h2', 'projects', 'section'),
}
for (const n of [1, 2]) {
  const parent = 'project' + n
  const article = 'article[data-number="' + n + '"]'
  templateParts[parent] = group('Project ' + n, article, 'projects')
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
  weight: [100, 900],
  padding: [0, 100],
  radius: [0, 80],
  width: [10, 100],
}
export function cleanTemplateEdits(raw) {
  const edits = {}
  for (const [id, part] of Object.entries(templateParts)) {
    const input = raw?.[id]
    if (!input || typeof input !== 'object') continue
    const style = {}
    if (input.hidden === true) style.hidden = true
    if (part.copy && typeof input.text === 'string' && input.text.trim())
      style.text = input.text.trim().slice(0, 100)
    for (const [property, [min, max]] of Object.entries(templateBounds)) {
      if (Number.isFinite(input[property]))
        style[property] = Math.max(min, Math.min(max, Math.round(input[property])))
    }
    for (const property of ['color', 'background']) {
      if (typeof input[property] === 'string' && /^#[\da-f]{6}$/i.test(input[property]))
        style[property] = input[property]
    }
    if (['left', 'center', 'right'].includes(input.align)) style.align = input.align
    if (['sans', 'serif', 'mono'].includes(input.font)) style.font = input.font
    if (Object.keys(style).length) edits[id] = style
  }
  return edits
}
