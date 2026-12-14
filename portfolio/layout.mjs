// Persist only bounded visual properties and field references. Source text,
// markup, links, event handlers and media never become part of the portfolio.
const fields = new Set([
  'name',
  'role',
  'headline',
  'bio',
  'section',
  'title1',
  'title2',
  'body1',
  'body2',
  'email',
  'profile',
  'link1',
  'link2',
  'skills',
  'education',
  'experience',
  'portrait',
  'photo1',
  'photo2',
])
const regions = [
  'header',
  'hero',
  'about',
  'projects',
  'skills',
  'experience',
  'education',
  'contact',
  'content',
]
const numeric = (value, min, max) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : min
const color = (value) => (typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : null)

export function cleanLayout(layout) {
  if (!Array.isArray(layout)) return []
  const result = []
  const seen = new Set()
  for (const el of layout.slice(0, 100)) {
    if (
      !el ||
      !fields.has(el.field) ||
      seen.has(el.field) ||
      seen.has(el.id) ||
      typeof el.id !== 'string' ||
      !/^e\d{1,6}$/.test(el.id)
    )
      continue
    seen.add(el.field)
    seen.add(el.id)
    result.push({
      id: el.id,
      field: el.field,
      kind: ['canvas', 'link', 'image'].includes(el.kind) ? el.kind : 'text',
      section: regions.includes(el.section) ? el.section : 'content',
      x: numeric(el.x, 0, 1440),
      y: numeric(el.y, 0, 100000),
      w: numeric(el.w, 1, 1440),
      h: numeric(el.h, 1, 3000),
      size: numeric(el.size, 10, 160),
      weight: numeric(el.weight, 200, 950),
      color: color(el.color),
      align: ['center', 'right'].includes(el.align) ? el.align : 'left',
      font: ['mono', 'serif'].includes(el.font) ? el.font : 'sans',
    })
  }
  if (result.length && layout[0]?.baseline) result[0].baseline = baseline(layout[0].baseline)
  return result
}

// Keep only the original controls needed to distinguish a later editor
// override from the site's typography and measurements.
function baseline(t) {
  return {
    font: ['mono', 'serif'].includes(t.font) ? t.font : 'sans',
    align: t.align === 'center' ? 'center' : 'left',
    layout: ['split', 'grid'].includes(t.layout) ? t.layout : 'stack',
    ink: color(t.ink),
    columns: numeric(t.columns, 1, 3),
    weight: numeric(t.weight, 300, 900),
    headingScale: Number.isFinite(t.headingScale) ? Math.min(13, Math.max(3, t.headingScale)) : 7,
  }
}

export function mappedLayout(elements, bindings, theme) {
  const layout = cleanLayout(elements.map((el) => ({ ...el, field: bindings[el.id] })))
  if (layout.length && theme) layout[0].baseline = baseline(theme)
  return layout
}

export function hasScene(project) {
  return (
    project.theme.motion === 'webgl' &&
    !!project.layout?.some((el) => el.kind === 'canvas' && el.field === 'portrait')
  )
}

function sceneTypography(project) {
  if (!project.layout?.length) return ''
  const fonts = { mono: 'Consolas,monospace', serif: 'Georgia,serif', sans: 'Arial,sans-serif' }
  const styles = project.layout.map((el) => {
    const size =
      el.field === 'headline' && project.theme.headingScale !== 3
        ? project.theme.headingScale * 14.4
        : el.size
    const scale = Math.max(1, size / 14.4).toFixed(2)
    const min = Math.max(12, Math.min(38, size * 0.75))
    return (
      '[data-source="' +
      el.id +
      '"]{font-family:' +
      fonts[el.font] +
      ';font-size:clamp(' +
      min +
      'px,' +
      scale +
      'vw,' +
      size +
      'px);font-weight:' +
      el.weight +
      ';text-align:' +
      el.align +
      ';}'
    )
  })
  return styles.join('\n')
}

// Preserve unmapped fields in their default slots, even on sparse captures.
export function visualOrder(layout, keys) {
  const box = (key) => layout.find((el) => el.field === key)
  const sorted = keys
    .map(box)
    .filter(Boolean)
    .sort((a, b) => a.y - b.y || a.x - b.x)
  return keys.map((key) => (box(key) ? sorted.shift().field : key))
}

export function measuredIntro(project) {
  const base = project.layout?.[0]?.baseline
  return (
    !hasScene(project) &&
    (!base || base.layout === project.theme.layout) &&
    project.layout?.some((el) => ['role', 'headline', 'bio', 'portrait'].includes(el.field))
  )
}

function luminance(hex) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map((pair) => {
      const n = parseInt(pair, 16) / 255
      return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4
    })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
}

// Project the original 1440px viewport into a fluid grid. Vertical placement
// stays in document flow so a longer resume pushes later fields down.
function placement(el, min = 260) {
  const width = Math.min(1360, Math.max(min, el.w))
  const left = Math.max(40, Math.min(el.x, 1400 - width))
  const start = 1 + Math.round((left - 40) / 10)
  const end = 1 + Math.round((left - 40 + width) / 10)
  return 'grid-column:' + start + '/' + end + ';'
}

export function layoutCSS(project) {
  if (!project.layout?.length) return ''
  if (hasScene(project)) return sceneTypography(project)
  const { layout, theme: t } = project
  const base = layout[0].baseline || t
  const fonts = { mono: 'Consolas,monospace', serif: 'Georgia,serif', sans: 'Arial,sans-serif' }
  const styles = [
    '.mapped :where(article,section,header,footer)>*{min-width:0;max-width:100%}',
    '.mapped .contact a{display:block;width:fit-content;max-width:100%;margin:12px 0}',
    '.mapped .intro.measured{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-items:start}',
    '.mapped .intro.measured>*{grid-column:1/-1;margin:0}',
    '.mapped .work article{display:flex;flex-direction:column;gap:14px;min-width:0}',
    '.mapped .work article>*{margin:0}',
    '.mapped .work article a{align-self:start}',
  ]
  const grid = 'display:grid;grid-template-columns:repeat(136,minmax(0,1fr));column-gap:0;'
  const desktop = [
    '.mapped{padding-inline:clamp(24px,2.778vw,40px);max-width:1440px}',
    '.mapped .intro.measured,.mapped :is(.detail,.contact,.projects):has(>[data-source]){' + grid + '}',
    '.mapped :is(.detail,.contact,.projects)>*{grid-column:1/-1}',
    '.mapped .contact a{width:auto}',
  ]
  const box = (field) => layout.find((el) => el.field === field)
  const portrait = box('portrait')
  const copy = ['role', 'headline', 'bio'].map(box).filter(Boolean)
  const selector = (el) => '[data-source="' + el.id + '"]'
  const first = copy.slice().sort((a, b) => a.y - b.y)[0]
  if (first && measuredIntro(project)) {
    const start = Math.min(first.y, portrait?.y ?? Infinity)
    desktop.push(
      '.mapped .intro.measured{padding-top:clamp(28px,' + Math.min(14, (start - 84) / 14.4) + 'vw,200px)}',
    )
  }
  for (const el of layout) {
    const sel = selector(el)
    const title = el.field === 'headline'
    const media = el.kind === 'image' || el.kind === 'canvas'
    if (!media) {
      const min = title ? 24 : 14
      const size = Math.max(
        min,
        title && t.headingScale !== base.headingScale ? t.headingScale * 14.4 : el.size,
      )
      const weight = title && t.weight !== base.weight ? t.weight : el.weight
      const font = fonts[t.font !== base.font ? t.font : el.font]
      const align = t.align !== base.align ? t.align : el.align
      const ratio = el.color ? luminance(el.color) / luminance(t.background) : 1
      const ink = t.ink === base.ink && Math.max(ratio, 1 / ratio) >= 4.5 ? el.color : 'inherit'
      const floor = Math.max(min, Math.min(title ? 38 : 24, size * 0.75))
      const leading = el.h >= size && el.h <= size * 1.65 ? el.h / size : size >= 32 ? 1.12 : 1.45
      styles.push(
        '.mapped ' +
          sel +
          '{font-family:' +
          font +
          ';font-size:clamp(' +
          floor +
          'px,' +
          (size / 14.4).toFixed(4) +
          'vw,' +
          size +
          'px);font-weight:' +
          weight +
          ';text-align:' +
          align +
          ';color:' +
          ink +
          ';line-height:' +
          leading.toFixed(2) +
          '}',
      )
    } else {
      styles.push(
        '.mapped img' +
          sel +
          '{aspect-ratio:' +
          Math.min(3, Math.max(0.6, el.w / el.h)) +
          ';object-fit:cover}',
      )
    }
    if (['role', 'headline', 'bio', 'portrait'].includes(el.field)) {
      const target = '.mapped .intro.measured > ' + (el.field === 'portrait' ? '.heroArt' : sel)
      desktop.push(target + '{' + placement(el, el.field === 'role' ? 160 : 300) + 'max-width:100%}')
    } else if (['skills', 'experience', 'education', 'section', 'profile', 'email'].includes(el.field)) {
      desktop.push(
        '.mapped :is(.detail,.contact,.projects) > ' +
          sel +
          '{' +
          placement(el, el.field === 'profile' ? 160 : 340) +
          'margin-inline:0;max-width:100%}',
      )
    } else if (el.field === 'name' && t.align === base.align) {
      desktop.push(
        '.mapped header{justify-content:space-between}.mapped header strong{margin-inline-start:' +
          Math.min(65, Math.max(0, (el.x - 40) / 13.6)) +
          '%}',
      )
    }
  }
  if (
    portrait &&
    copy.length &&
    copy.every(
      (el) =>
        el.x + Math.max(300, el.w) + 10 <= portrait.x || portrait.x + Math.max(300, portrait.w) + 10 <= el.x,
    )
  ) {
    desktop.push('.mapped .intro.measured>.heroArt{grid-row:1/span 3;align-self:center}')
  }
  const cards = [1, 2].map((n) => box('photo' + n) || box('title' + n) || box('body' + n))
  if (cards.every(Boolean) && base.columns === t.columns) {
    const [a, b] = cards
    const sideBySide = Math.abs(a.y - b.y) < Math.max(48, Math.min(a.h, b.h)) && Math.abs(a.x - b.x) > 340
    const first = a.y === b.y ? (a.x <= b.x ? a : b) : a.y < b.y ? a : b
    desktop.push('.mapped .work:has(article+article){' + grid + 'row-gap:36px}')
    cards.forEach((card, i) => {
      const width = sideBySide ? Math.min(card.w, Math.abs(a.x - b.x) - 24) : card.w
      desktop.push(
        '.mapped .work:has(article+article) article[data-number="' +
          (i + 1) +
          '"]{' +
          placement({ ...card, w: width }, 300) +
          (sideBySide ? '' : 'grid-row:' + (card === first ? 1 : 2)) +
          '}',
      )
    })
  }
  return styles.join('\n') + '\n@media(min-width:850px){' + desktop.join('\n') + '}'
}
