import { cleanTemplateEdits, templateBounds, templateParts } from './template-model.mjs'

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
      #templateInspector .settings{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      #templateInspector .settings label{font-size:13px;margin:6px 0 0}
      #templateInspector .settings input,#templateInspector .settings select{min-height:36px;margin-top:3px}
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
        <div class="settings">
          <label>Background<input data-style="background" type="color"></label>
          <label>Text color<input data-style="color" type="color"></label>
          <label>Typeface<select data-style="font"><option value="">Default</option><option value="sans">Sans serif</option><option value="serif">Serif</option><option value="mono">Mono</option></select></label>
          <label>Alignment<select data-style="align"><option value="">Default</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
          <label>Size (px)<input data-style="size" type="number" placeholder="Auto"></label>
          <label>Weight<select data-style="weight"><option value="">Default</option><option value="300">Light</option><option value="400">Regular</option><option value="500">Medium</option><option value="600">Semibold</option><option value="700">Bold</option><option value="900">Black</option></select></label>
          <label>Padding (px)<input data-style="padding" type="number" placeholder="Auto"></label>
          <label>Corners (px)<input data-style="radius" type="number" placeholder="Auto"></label>
          <label>Width (%)<input data-style="width" type="number" placeholder="Auto"></label>
        </div>
        <button class="quiet" type="button" data-part="reset">Reset appearance</button>
      </details>
    </div>`
  document.getElementById('profile').before(panel)
  const get = (key) => panel.querySelector('[data-part="' + key + '"]')
  const list = get('list')
  const settings = panel.querySelectorAll('[data-style]')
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
    apply({ ...current(), [key]: value }, key)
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
    const property = key === 'background' ? 'backgroundColor' : 'color'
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
  for (const input of settings) {
    const key = input.dataset.style
    if (input.type === 'number') {
      const [min, max] = templateBounds[key]
      input.min = min
      input.max = max
      input.onblur = () => (input.value = current()[key] ?? '')
    }
    input.oninput = () => {
      if (input.validity.badInput) return
      const value = input.value && templateBounds[key] ? Number(input.value) : input.value
      update(key, value)
    }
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
    get('parent').hidden = !part.parent || !list.querySelector('option[value="' + part.parent + '"]')
    if (part.parent) get('parent').textContent = '↑ ' + templateParts[part.parent].label
    get('up').hidden = get('down').hidden = node?.localName !== 'section'
    get('up').disabled = !sectionStep(-1)
    get('down').disabled = !sectionStep(1)
    get('hide').textContent = style.hidden ? 'Restore' : 'Hide'
    get('hide').classList.toggle('restore', !!style.hidden)
    get('static').hidden = !part.copy
    if (part.copy && document.activeElement !== get('caption')) {
      get('caption').value = style.text ?? ''
      get('caption').placeholder = part.copy
    }
    const media = ['portrait', 'photo1', 'photo2'].includes(part.field)
    for (const input of settings) {
      const key = input.dataset.style
      input.parentElement.hidden =
        key === 'width'
          ? !media
          : ['color', 'font', 'weight', 'size', 'align'].includes(key) && (media || part.group)
      if (input.parentElement.hidden || document.activeElement === input) continue
      input.value = style[key] ?? (input.type === 'color' ? colors(node, key) : '')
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
  list.onchange = () => choose(list.value)
  get('caption').oninput = (e) => update('text', e.target.value)
  get('clear').onclick = () => choose('')
  get('parent').onclick = () => choose(templateParts[selected].parent)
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
