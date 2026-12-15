// The same bounded properties power the inspector and publication. Keep HTML,
// selectors, arbitrary CSS values and paths out of the saved layer data.
export const layerKey = /^(?:e(?:[1-9]\d?|100)|n[a-z0-9]{1,24}|a[a-f0-9]{12})$/
export const kinds = ['group', 'section', 'text', 'link', 'image', 'video', 'embed', 'canvas']
export const blockTypes = {
  h2: 'Heading',
  p: 'Text',
  a: 'Link',
  img: 'Image',
  video: 'Video',
  section: 'Section',
}
export const styles = {
  color: ['Text colour', 'color'],
  backgroundColor: ['Background', 'color'],
  fontSize: ['Size (px)', 6, 320, 'px'],
  fontWeight: ['Weight', ['100', '200', '300', '400', '500', '600', '700', '800', '900']],
  fontFamily: [
    'Typeface',
    {
      'system-ui': 'System',
      'sans-serif': 'Sans serif',
      serif: 'Serif',
      monospace: 'Monospace',
      Arial: 'Arial',
      Georgia: 'Georgia',
      Verdana: 'Verdana',
      Impact: 'Impact',
    },
  ],
  fontStyle: ['Font style', ['normal', 'italic']],
  textAlign: ['Align', ['left', 'center', 'right', 'justify']],
  textTransform: ['Capitalisation', ['none', 'uppercase', 'lowercase', 'capitalize']],
  lineHeight: ['Line height', 0.5, 5, '', 0.05],
  letterSpacing: ['Tracking (px)', -10, 80, 'px', 0.1],
  width: ['Width (%)', 1, 100, '%'],
  height: ['Height (px)', 1, 5000, 'px'],
  minWidth: ['Min width (px)', 0, 6000, 'px'],
  maxHeight: ['Max height (px)', 1, 5000, 'px'],
  maxWidth: ['Max width (px)', 1, 6000, 'px'],
  minHeight: ['Min height (px)', 0, 5000, 'px'],
  scale: ['Scale (%)', 1, 300, '%'],
  rotate: ['Rotation (°)', -180, 180, 'deg'],
  overflow: ['Overflow', { visible: 'Visible', hidden: 'Clip', auto: 'Scroll if needed' }],
  aspectRatio: [
    'Aspect ratio',
    {
      auto: 'Auto',
      '1 / 1': 'Square',
      '3 / 2': '3:2',
      '4 / 3': '4:3',
      '16 / 9': '16:9',
      '2 / 3': '2:3',
      '3 / 4': '3:4',
      '9 / 16': '9:16',
    },
  ],
  borderRadius: ['Corners (px)', 0, 2000, 'px'],
  borderWidth: ['Border (px)', 0, 80, 'px'],
  borderStyle: ['Border style', ['none', 'solid', 'dotted', 'dashed', 'double']],
  borderColor: ['Border colour', 'color'],
  objectFit: ['Fit', ['cover', 'contain', 'fill', 'none', 'scale-down']],
  objectPosition: ['Position', ['center', 'top', 'bottom', 'left', 'right']],
  opacity: ['Opacity (%)', 0, 100, '%'],
  gap: ['Gap (px)', 0, 400, 'px'],
  display: ['Layout', { block: 'Stack', flex: 'Flex', grid: 'Grid', 'inline-block': 'Inline' }],
  flexDirection: ['Direction', ['row', 'column', 'row-reverse', 'column-reverse']],
  flexWrap: ['Wrap', { nowrap: 'No wrap', wrap: 'Wrap', 'wrap-reverse': 'Reverse wrap' }],
  alignSelf: ['Align this layer', ['auto', 'flex-start', 'center', 'flex-end', 'stretch', 'baseline']],
  justifyContent: [
    'Distribute',
    ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'],
  ],
  alignItems: ['Align items', ['flex-start', 'center', 'flex-end', 'stretch', 'baseline']],
  gridTemplateColumns: [
    'Columns',
    Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => ['repeat(' + n + ', minmax(0, 1fr))', String(n)])),
  ],
  boxShadow: [
    'Shadow',
    {
      none: 'None',
      '0 2px 6px #0000001a': 'Small',
      '0 8px 24px #00000026': 'Medium',
      '0 18px 48px #00000033': 'Large',
    },
  ],
  animationPlayState: ['CSS animation', ['running', 'paused']],
}
for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
  styles['margin' + side] = [side, -500, 1000, 'px']
  styles['padding' + side] = [side, 0, 1000, 'px']
}
export function validStyle(key, value) {
  if (!Object.hasOwn(styles, key) || typeof value !== 'string') return false
  const [, type, max, unit] = styles[key]
  if (type === 'color') return /^#[0-9a-f]{6}$/i.test(value)
  if (Array.isArray(type)) return type.includes(value)
  if (typeof type === 'object') return Object.hasOwn(type, value)
  const number = value.slice(0, value.length - unit.length)
  return (
    value.endsWith(unit) &&
    /^-?\d{1,4}(?:\.\d{1,3})?$/.test(number) &&
    Number(number) >= type &&
    Number(number) <= max
  )
}
export function safeDestination(value) {
  if (typeof value !== 'string' || value.length > 1024 || !/^https?:\/\/[^\s\\]+$/i.test(value)) return ''
  try {
    const url = new URL(value)
    if (!url.username && !url.password && url.hostname) return value
  } catch {}
  return ''
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
}
function invalid() {
  throw Error('Check the edited layers and try again.')
}
export function cleanLayers(layers) {
  if (!object(layers) || Object.keys(layers).length > 790) invalid()
  const out = {}
  let added = 0
  for (const [id, item] of Object.entries(layers)) {
    if (!layerKey.test(id) || !object(item)) invalid()
    const result = {}
    if (id.startsWith('a')) {
      const add = item.add
      if (
        ++added > 40 ||
        !object(add) ||
        typeof add.after !== 'string' ||
        !layerKey.test(add.after) ||
        typeof add.tag !== 'string' ||
        !Object.hasOwn(blockTypes, add.tag)
      )
        invalid()
      result.add = { after: add.after, tag: add.tag }
    } else if (item.add !== undefined) invalid()
    for (const key of ['hidden', 'controls', 'autoplay', 'loop', 'muted']) {
      if (item[key] === undefined) continue
      if (typeof item[key] !== 'boolean') invalid()
      result[key] = item[key]
    }
    for (const key of ['text', 'alt']) {
      if (item[key] === undefined) continue
      const value = item[key]
      if (
        typeof value !== 'string' ||
        value.length > (key === 'alt' ? 250 : 2000) ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)
      )
        invalid()
      result[key] = value
    }
    if (item.order !== undefined) {
      if (!Number.isInteger(item.order) || item.order < 0 || item.order >= 790) invalid()
      result.order = item.order
    }
    if (item.href !== undefined) {
      if (!safeDestination(item.href))
        throw Error('Use a full web address beginning with https:// or http://.')
      result.href = item.href
    }
    if (item.video !== undefined) {
      if (typeof item.video !== 'string' || !/^[a-f0-9]{32}$/.test(item.video) || item.image !== undefined)
        invalid()
      result.video = item.video
    }
    // JPEG data and field references are checked against the project budget in checkImages.
    if (item.image !== undefined) result.image = item.image
    if (item.style !== undefined) {
      if (!object(item.style)) invalid()
      result.style = {}
      for (const [name, value] of Object.entries(item.style)) {
        if (!validStyle(name, value)) invalid()
        result.style[name] = value
      }
    }
    if (Object.keys(result).length) out[id] = result
  }
  for (const [id, item] of Object.entries(out)) {
    if (!item.add) continue
    const seen = new Set([id])
    let key = item.add.after
    while (key.startsWith('a')) {
      if (seen.has(key) || !out[key]?.add) invalid()
      seen.add(key)
      key = out[key].add.after
    }
  }
  return out
}
