import { limits } from './model.mjs'
import { readResume } from './files.mjs'
const $ = (id) => document.getElementById(id)
const titles = {
  title1: 'First project',
  body1: 'First project description',
  link1: 'First project URL',
  title2: 'Second project',
  body2: 'Second project description',
  link2: 'Second project URL',
}

// Form controls are constructed from the verified server-side slot list, never
// from arbitrary IDs or markup sent back by the embedded page.
export function createTextForm({ api, labels, getProject, record, changed, focus, pending }) {
  const inputs = new Map()
  const bySlot = new Map()
  let generation,
    selecting = false
  const nameOf = (key) => titles[key] || labels[key] || key
  const resume = $('resumeText')
  const status = $('extractNote')
  const controls = [$('resumeFile'), resume, $('extractText')]
  function clear() {
    generation = null
    inputs.clear()
    bySlot.clear()
    for (const id of ['textFields', 'copyFields', 'suggestions']) $(id).replaceChildren()
    $('extraCopy').open = $('extractPanel').open = false
    $('findCopy').value = resume.value = $('resumeFile').value = status.textContent = ''
    $('applyText').hidden = $('extractPanel').hidden = true
    $('applyText').onclick = null
    for (const input of controls) input.disabled = false
    $('extractText').disabled = true
  }
  function refresh() {
    const project = getProject()
    if (project.generation !== generation) return
    for (const [key, { input, field, slot }] of inputs) {
      const current = field
        ? (project.fields[key] ?? '')
        : (project.edits[key] ?? (slot.omit ? '' : slot.text))
      if (input.value !== current) input.value = current
    }
  }
  function select(slot, field) {
    const row = inputs.get(bySlot.get(slot?.id) || field)
    if (!row) return
    if (!row.field) {
      $('extraCopy').open = true
      $('findCopy').value = ''
      filter()
    }
    selecting = true
    row.input.focus({ preventScroll: true })
    row.input.select()
    row.input.scrollIntoView({ block: 'center' })
    selecting = false
  }
  function add(slot, field) {
    const key = field || slot.id
    if (slot) bySlot.set(slot.id, key)
    if (inputs.has(key)) return
    const label = document.createElement('label')
    label.textContent = field ? nameOf(field) : slot.text
    const long = field
      ? ['bio', 'skills', 'body1', 'body2', 'experience', 'education'].includes(key)
      : slot.text.length > 48
    const input = document.createElement(long ? 'textarea' : 'input')
    if (long) input.rows = 3
    else if (field === 'email') input.type = 'email'
    else if (['profile', 'link1', 'link2'].includes(field)) input.type = 'url'
    input.name = key
    input.maxLength = field ? limits[key] : 2000
    input.onfocus = () => {
      if (slot && !selecting) focus(slot.id)
    }
    input.oninput = () => {
      if (getProject().generation !== generation) return
      record('text-' + key)
      const target = field ? getProject().fields : getProject().edits
      target[key] = input.value
      changed()
    }
    label.append(input)
    $(field ? 'textFields' : 'copyFields').append(label)
    inputs.set(key, { input, slot, field, label })
  }
  function filter() {
    const term = $('findCopy').value.toLowerCase().trim()
    for (const { input, slot, field, label } of inputs.values()) {
      if (!field) label.hidden = !(slot.text + ' ' + input.value).toLowerCase().includes(term)
    }
  }
  $('findCopy').oninput = filter
  function start(descriptor, ai) {
    clear()
    generation = getProject().generation
    $('captureTitle').textContent = descriptor.host
    $('extractPanel').hidden = !ai || descriptor.extracted
    const slots = descriptor.slots.filter((slot) => ['link', 'text'].includes(slot.kind))
    for (const field of Object.keys(limits)) {
      const assigned = slots.filter((slot) => slot.field === field)
      if (!assigned.length && ['name', 'headline'].includes(field)) add(null, field)
      for (const slot of assigned) add(slot, field)
    }
    for (const slot of slots) if (!slot.field && slot.text?.trim()) add(slot)
    $('extraCopy').hidden = !$('copyFields').childElementCount
    refresh()
  }
  function validate() {
    const length = resume.value.trim().length
    const valid =
      length > 0 && length <= 9000 && resume.value.split('\n').filter((line) => line.trim()).length <= 160
    $('extractText').disabled = !valid
    status.textContent = length && !valid ? 'Shorten to 9,000 characters and 160 lines or fewer.' : ''
  }
  resume.oninput = validate
  $('resumeFile').onchange = async () => {
    const file = $('resumeFile').files[0]
    if (!file) return
    const active = generation
    pending(true)
    for (const control of controls) control.disabled = true
    try {
      const text = await readResume(file)
      if (active === generation) {
        resume.value = text
        validate()
      }
    } catch (error) {
      if (active === generation) status.textContent = error.message
    } finally {
      pending(false)
      if (active === generation) {
        resume.disabled = $('resumeFile').disabled = false
        if (resume.value.trim()) validate()
      }
    }
  }
  $('extractText').onclick = async () => {
    const active = generation
    pending(true)
    for (const control of controls) control.disabled = true
    status.textContent = 'Extracting details… You can keep editing.'
    try {
      const { fields } = await api('extract', { generation, text: resume.value.trim() })
      if (active !== generation) return
      const suggestions = []
      for (const [key, value] of Object.entries(fields)) {
        if (!inputs.get(key)?.field || !value || getProject().fields[key] === value) continue
        const check = document.createElement('input')
        check.type = 'checkbox'
        check.checked = true
        const label = document.createElement('label')
        label.append(check, nameOf(key) + ' · ' + value)
        $('suggestions').append(label)
        suggestions.push({ check, key, value })
      }
      resume.value = $('resumeFile').value = ''
      status.textContent = suggestions.length
        ? 'Choose which details to apply. Other fields stay as they are.'
        : 'No new details for these fields. You can fill them manually.'
      $('applyText').hidden = !suggestions.length
      $('applyText').onclick = () => {
        if (generation !== active) return
        const chosen = suggestions.filter((item) => item.check.checked)
        if (!chosen.length) return
        record()
        for (const { key, value } of chosen) getProject().fields[key] = value
        $('suggestions').replaceChildren()
        $('applyText').hidden = $('extractPanel').hidden = true
        $('applyText').onclick = null
        changed()
      }
    } catch (err) {
      if (generation !== active) return
      for (const control of controls) control.disabled = false
      status.textContent = err.message + ' Manual editing is still available.'
    } finally {
      pending(false)
    }
  }
  return { start, clear, select, refresh }
}
