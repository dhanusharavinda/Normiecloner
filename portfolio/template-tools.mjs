import { cleanTemplateEdits, templateBounds, templateChoices, templateParts } from './template-model.mjs'
import { pairSlider } from './sliders.mjs'

const controlsByGroup = [
  [
    'Size and layout',
    {
      width: 'Width (%)',
      height: 'Height (px)',
      flow: 'Layout',
      align: 'Alignment',
      fit: 'Image fit',
      position: 'Image position',
      columns: 'Columns',
      gap: 'Gap (px)',
    },
  ],
  [
    'Typography',
    {
      font: 'Typeface',
      weight: 'Weight',
      size: 'Size (px)',
      lineHeight: 'Line height',
      tracking: 'Tracking (px)',
    },
  ],
  ['Scale and rotation', { scale: 'Scale (%)', rotate: 'Rotation (°)' }],
  [
    'Spacing (px)',
    {
      padding: 'Vertical padding',
      paddingInline: 'Side padding',
      marginTop: 'Top margin',
      marginBottom: 'Bottom margin',
    },
  ],
  [
    'Colour and border',
    {
      background: 'Background',
      color: 'Text colour',
      opacity: 'Opacity (%)',
      radius: 'Corners (px)',
      borderWidth: 'Border (px)',
      borderColor: 'Border colour',
    },
  ],
]

// Show automatically sized layers at their current dimensions. These are
// hints only, so selecting a layer never freezes its responsive behaviour.
function measure(node) {
  if (!node) return {}
  const view = node.ownerDocument.defaultView
  const css = view.getComputedStyle(node)
  const font = parseFloat(css.fontSize)
  const parent = node.parentElement
  const container = view.getComputedStyle(parent)
  const space = parent.clientWidth - parseFloat(container.paddingLeft) - parseFloat(container.paddingRight)
  const fullTrack = container.display === 'grid' && container.gridTemplateColumns.includes(' ')
  const number = (property) => parseFloat(css[property]) || 0
  return {
    width: fullTrack || !space ? 100 : (100 * node.offsetWidth) / space,
    renderedWidth: node.offsetWidth,
    height: node.offsetHeight,
    size: font,
    weight: number('fontWeight'),
    lineHeight: number('lineHeight') / font || 1.2,
    tracking: number('letterSpacing'),
    radius: number('borderTopLeftRadius'),
    borderWidth: number('borderTopWidth'),
    opacity: number('opacity') * 100,
    padding: number('paddingTop'),
    paddingInline: number('paddingLeft'),
    marginTop: number('marginTop'),
    marginBottom: number('marginBottom'),
    gap: number('rowGap'),
    columns: css.display === 'grid' ? css.gridTemplateColumns.split(' ').length : 2,
    scale: 100,
    rotate: 0,
  }
}

export function templateTools({ frame, controls, getProject, record, changed, open, canEdit, orderChanged }) {
  const panel = document.createElement('div')
  panel.id = 'templateInspector'
  panel.hidden = true
  panel.innerHTML = `
    <style>
      #templateInspector{padding-block:12px 16px;margin-bottom:16px;border-block:1px solid var(--stroke)}
      #templateInspector .tools,#templateInspector .line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      #templateInspector .line{justify-content:space-between}
      #templateInspector button:not(.quiet){padding:8px 10px;font-size:13px}
      #templateInspector [data-part=hide]{margin-left:auto;color:#a73521}
      #templateInspector [data-part=hide].restore{color:#165246;background:#e5f2ee}
      #templateInspector .tools{margin-top:10px}
      #templateInspector .settings{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-items:start;border:0;padding:0;min-width:0;margin:16px 0}
      #templateInspector .settings legend{font-weight:600;padding:0;margin-bottom:8px}
      #templateInspector .templateSetting{position:relative;min-width:0}
      #templateInspector .settings label{font-size:12px;margin:0}
      #templateInspector .settings input:not([type=range]),#templateInspector .settings select{min-height:36px;margin-top:5px}
      #templateInspector .settings input[type=color]{padding:2px}
      #templateInspector .settings button{position:absolute;top:-3px;right:0;width:22px;height:22px;padding:0;font-size:17px;border:none}
      #templateInspector .numericStyle{margin:0}
      #templateInspector .numericStyle label{display:contents}
      #templateInspector .settings .numericStyle input[type=number]{grid-area:1 / 2 / span 2;margin:0;padding:4px 6px;text-align:right;font-variant-numeric:tabular-nums}
      #templateInspector .settings .numericStyle button{grid-area:1 / 3 / span 2;position:static;width:24px;min-height:32px}
      #templateInspector .settings .layerSize{margin-left:8px}
      #templateInspector details{margin-top:12px;padding-top:12px}
      #templateInspector summary{font-weight:550}
      #templateInspector .hint{margin:8px 0 0}
      #templateInspector .quiet{background:transparent}
      #templateInspector select{text-overflow:ellipsis}
    </style>
    <div class="line"><strong>Template layers</strong><button type="button" class="quiet" data-part="clear">Deselect</button></div>
    <select aria-label="Template layer" data-part="list"></select>
    <p class="hint" data-part="help">Click a part of your preview or choose a layer here.</p>
    <button class="quiet" type="button" data-part="restore" hidden>Restore all hidden layers</button>
    <div data-part="tools" hidden>
      <div class="tools">
        <button type="button" data-part="parent"></button>
        <button type="button" data-part="up" aria-label="Move section up" title="Move section up">↑</button>
        <button type="button" data-part="down" aria-label="Move section down" title="Move section down">↓</button>
        <button type="button" data-part="hide"></button>
      </div>
      <div data-part="field"></div>
      <label data-part="static">Label<input type="text" maxlength="100" data-part="caption"></label>
      <details>
        <summary>Appearance and spacing</summary>
        <button class="quiet" type="button" data-part="reset">Reset appearance</button>
      </details>
    </div>`
  document.getElementById('profile').before(panel)
  const get = (key) => panel.querySelector('[data-part="' + key + '"]')
  const list = get('list')
  const size = document.createElement('span')
  size.className = 'layerSize'
  size.title = 'Current layout size in pixels, before scaling and rotation'
  const settings = []
  let selected = '',
    mounted,
    generation,
    placeholder,
    options
  const edits = () => getProject().templateEdits || {}
  const current = () => edits()[selected] || {}
  const target = () =>
    selected ? frame.contentDocument?.querySelector(templateParts[selected].selector) : null
  function apply(next, field) {
    if (!selected || !canEdit() || getProject().clone) return
    record(field && 'template.' + selected + '.' + field)
    getProject().templateEdits = cleanTemplateEdits({ ...edits(), [selected]: next })
    changed()
  }
  function update(key, value) {
    const next = { ...current(), [key]: value }
    if (key === 'columns' && value) next.flow = 'grid'
    if (key === 'flow' && value !== 'grid') delete next.columns
    apply(next, key)
  }
  function sectionStep(direction) {
    const node = target()
    if (!node || node.localName !== 'section') return
    const order = getProject().theme.order
    const start = order.indexOf(node.id)
    if (start === -1) return
    for (let i = start + direction; order[i]; i += direction) {
      if (node.ownerDocument.getElementById(order[i])) return [start, i]
    }
  }
  function move(direction) {
    const pair = sectionStep(direction)
    if (!pair || !canEdit()) return
    const [from, to] = pair
    const project = getProject()
    const order = project.theme.order.slice()
    order.splice(to, 0, ...order.splice(from, 1))
    record()
    project.theme.order = order
    orderChanged?.()
    changed()
    requestAnimationFrame(() => target()?.scrollIntoView({ block: 'nearest' }))
  }
  function colors(node, key) {
    const property =
      key === 'background' ? 'backgroundColor' : key === 'borderColor' ? 'borderTopColor' : 'color'
    for (let el = node; el; el = el.parentElement) {
      const color = el.ownerDocument.defaultView.getComputedStyle(el)[property]
      const rgb = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
      if (rgb)
        return (
          '#' +
          rgb
            .slice(1)
            .map((n) => Number(n).toString(16).padStart(2, '0'))
            .join('')
        )
    }
    const theme = getProject().theme
    return key === 'background' ? theme.background : theme.ink
  }
  for (const [title, fields] of controlsByGroup) {
    const group = document.createElement('fieldset')
    group.className = 'settings'
    const legend = document.createElement('legend')
    legend.textContent = title
    if (title === 'Size and layout') legend.append(size)
    group.append(legend)
    for (const [key, caption] of Object.entries(fields)) {
      const host = document.createElement('div')
      host.className = 'templateSetting'
      const label = document.createElement('label')
      const text = document.createElement('span')
      text.textContent = caption
      label.append(text)
      const choices = templateChoices[key]
      const input = document.createElement(choices ? 'select' : 'input')
      input.dataset.style = key
      if (choices) {
        input.add(new Option('Default', ''))
        for (const [value, name] of Object.entries(choices)) input.add(new Option(name, value))
      } else if (templateBounds[key]) {
        const [min, max, step = 1] = templateBounds[key]
        Object.assign(input, { type: 'number', min, max, step, placeholder: 'Auto' })
        input.onblur = () => (input.value = current()[key] ?? '')
      } else input.type = 'color'
      input.oninput = () => {
        if (!input.validity.valid) return
        update(key, input.type === 'number' && input.value ? input.valueAsNumber : input.value)
      }
      const reset = document.createElement('button')
      reset.type = 'button'
      reset.textContent = '×'
      reset.setAttribute('aria-label', 'Reset ' + caption.toLowerCase())
      reset.onclick = () => update(key, undefined)
      label.append(input)
      host.append(label, reset)
      const slider =
        input.type === 'number'
          ? pairSlider(input, { key, label: title === 'Spacing (px)' ? caption + ' (px)' : caption, host })
          : null
      if (slider) host.classList.add('styleField', 'numericStyle')
      settings.push({ host, input, key, reset, slider })
      group.append(host)
    }
    get('reset').before(group)
  }

  // Keep the original field and upload handlers, including their validation
  // and focus behavior. Put them back in the form on selection change.
  function mountField() {
    if (mounted === selected) return
    if (placeholder) placeholder.replaceWith(...get('field').children)
    placeholder = null
    mounted = selected
    const key = templateParts[selected]?.field
    const control = controls.get(key)
    const label = control?.closest('label')
    if (!label) return
    placeholder = document.createComment('Selected field')
    label.before(placeholder)
    const remove = label.nextElementSibling
    get('field').append(label)
    if (remove?.dataset.image === key) get('field').append(remove)
  }
  function sync() {
    const part = templateParts[selected]
    mountField()
    list.value = selected
    get('tools').hidden = get('clear').hidden = !part
    get('help').hidden = !!part
    get('restore').hidden = !Object.values(edits()).some((style) => style.hidden)
    const doc = frame.contentDocument
    doc?.querySelector('[data-part-current]')?.removeAttribute('data-part-current')
    if (!part) return
    const node = target()
    node?.setAttribute('data-part-current', '')
    const style = current()
    const parent = node?.parentElement?.closest('[data-template-part]')?.dataset.templatePart || part.parent
    get('parent').hidden = !parent || !list.querySelector('option[value="' + parent + '"]')
    if (parent) {
      get('parent').textContent = '↑ ' + templateParts[parent].label
      get('parent').onclick = () => choose(parent)
    }
    get('up').hidden = get('down').hidden = node?.localName !== 'section'
    get('up').disabled = !sectionStep(-1)
    get('down').disabled = !sectionStep(1)
    get('hide').textContent = style.hidden ? 'Restore' : 'Hide'
    get('hide').hidden = selected === 'page'
    get('hide').classList.toggle('restore', !!style.hidden)
    get('static').hidden = !part.copy
    if (part.copy && document.activeElement !== get('caption')) {
      get('caption').value = style.text ?? ''
      get('caption').placeholder = part.copy
    }
    const media = ['portrait', 'photo1', 'photo2'].includes(part.field)
    const measured = measure(node)
    size.textContent = node ? measured.renderedWidth + ' × ' + measured.height + ' px' : ''
    const image = media && (node?.matches('img') || node?.querySelector('img'))
    for (const { host, input, key, reset, slider } of settings) {
      host.hidden =
        (['fit', 'position'].includes(key) && !image) ||
        (['font', 'weight', 'size', 'tracking', 'lineHeight'].includes(key) && (media || part.group)) ||
        (key === 'color' && media) ||
        (['flow', 'gap', 'columns'].includes(key) && !part.group) ||
        (key === 'columns' && selected !== 'cards' && style.flow !== 'grid')
      if (host.hidden) continue
      reset.hidden = style[key] === undefined
      const value = style[key] ?? (input.type === 'color' ? colors(node, key) : '')
      if (document.activeElement !== input) input.value = value
      slider?.(value, measured[key])
    }
    for (const group of panel.querySelectorAll('.settings')) {
      group.hidden = !group.querySelector('.templateSetting:not([hidden])')
    }
    get('reset').disabled = !Object.keys(style).some((key) => key !== 'hidden' && key !== 'text')
  }
  function choose(id, focus = false) {
    selected = id
    sync()
    if (!id) return
    const part = templateParts[id]
    if (focus) {
      const control = controls.get(part.field) || (part.copy ? get('caption') : list)
      control.focus({ preventScroll: true })
    }
    target()?.scrollIntoView({ block: 'nearest' })
  }
  // The phone toggle can change wrapping and automatic size without an edit.
  new ResizeObserver(() => {
    if (selected && !panel.hidden) sync()
  }).observe(frame)
  list.onchange = () => choose(list.value)
  get('caption').oninput = (e) => update('text', e.target.value)
  get('clear').onclick = () => choose('')
  get('up').onclick = () => move(-1)
  get('down').onclick = () => move(1)
  get('restore').onclick = () => {
    if (!canEdit() || getProject().clone) return
    const next = cleanTemplateEdits(edits())
    for (const style of Object.values(next)) delete style.hidden
    record()
    getProject().templateEdits = cleanTemplateEdits(next)
    changed()
  }
  get('hide').onclick = () => apply({ ...current(), hidden: !current().hidden })
  get('reset').onclick = () => apply({ hidden: current().hidden, text: current().text })

  function bind(doc) {
    if (!doc.getElementById('templateFocus')) {
      const style = doc.createElement('style')
      style.id = 'templateFocus'
      style.textContent = `[data-template-part]{cursor:pointer}
        [data-template-part]:hover:not(:has([data-template-part]:hover)){outline:2px dashed #ff583c;outline-offset:-2px}
        [data-part-current]{outline:2px solid #ff583c;outline-offset:-2px}`
      doc.head.append(style)
    }
    doc.onclick = (event) => {
      const anchor = event.target.closest('a')
      if (anchor) event.preventDefault()
      const element = event.target.closest('[data-template-part]')
      if (!element || panel.hidden || !canEdit()) {
        if (anchor?.hash) doc.getElementById(anchor.hash.slice(1))?.scrollIntoView()
        return
      }
      open()
      choose(element.dataset.templatePart, true)
    }
    if (panel.hidden) return
    const hidden = []
    const styles = edits()
    for (const [key, part] of Object.entries(templateParts)) {
      const node = doc.querySelector(part.selector)
      if (node) node.dataset.templatePart = key
      else if (styles[key]?.hidden || selected === key) hidden.push(key)
    }
    // Hidden parts stay selectable, even when removing the last child
    // collapsed a card or an entire section.
    const available = Array.from(
      doc.querySelectorAll('[data-template-part]'),
      (el) => el.dataset.templatePart,
    ).concat(hidden)
    const signature = available.map((key) => key + (styles[key]?.hidden ? '*' : '')).join(',')
    if (signature !== options) {
      options = signature
      list.replaceChildren(new Option('Choose a layer', ''))
      for (const key of available) {
        const part = templateParts[key]
        const parent = templateParts[part.parent]
        const title = parent ? parent.label + ' / ' + part.label : part.label
        list.add(new Option(title + (styles[key]?.hidden ? ' (hidden)' : ''), key))
      }
    }
    sync()
  }
  function show(visible) {
    panel.hidden = !visible
    const next = getProject().generation
    if (!visible || generation !== next) {
      generation = next
      selected = ''
      mountField()
    }
  }
  return { bind, show }
}
