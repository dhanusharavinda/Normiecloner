import { limits, preset, templates, cleanProject, checkImages } from './model.mjs'
import { animatePortrait } from './portrait.mjs'
import { mountClone } from './clone-view.mjs'
import { hasScene } from './layout.mjs'
import { markup, stylesheet } from './render.mjs'
import { animate } from './motion.mjs'
import { readResume, imageData } from './files.mjs'
import { createInspector } from './inspector.mjs'
import { templateTools } from './template-tools.mjs'
import { slideGesture, trackSliderGestures } from './sliders.mjs'
import { readBuild, writeBuild, restoreDraft } from './saved-builds.mjs'
import { createGallery } from './gallery.mjs'
import { sampleFields } from './template-cover.mjs'

trackSliderGestures()

const $ = (id) => document.getElementById(id)
const selectAll = (selector) => [...document.querySelectorAll(selector)]
const frame = document.querySelector('iframe')
const labels = {
  name: 'Your name',
  role: 'Target role',
  headline: 'Headline',
  bio: 'About you',
  skills: 'Skills',
  experience: 'Experience',
  education: 'Education',
  email: 'Public email',
  profile: 'Public profile URL',
  section: 'Project heading',
  title1: 'Project title',
  title2: 'Project title',
  body1: 'What you did',
  body2: 'What you did',
  link1: 'Project URL',
  link2: 'Project URL',
  alt1: 'Image description',
  alt2: 'Image description',
}
const groups = {
  intro: ['name', 'role', 'headline', 'bio', 'portrait'],
  skills: ['skills'],
  experience: ['experience'],
  education: ['education'],
  projects: [
    'section',
    'title1',
    'body1',
    'link1',
    'photo1',
    'alt1',
    'title2',
    'body2',
    'link2',
    'photo2',
    'alt2',
  ],
  contact: ['email', 'profile'],
}
let user,
  site,
  key,
  busy = false,
  publishing = false,
  filePending = false,
  selected = '0'
let project = { theme: preset(0), fields: {} }
let savedBuild, beforeDesign
let stopMotion = () => {},
  saveTimer,
  renderFrame,
  lastEdit
const undo = [],
  redo = []
const controls = new Map()
const templateInspector = templateTools({
  frame,
  controls,
  getProject: () => project,
  record,
  changed,
  open: () => tab('content'),
  orderChanged: drawOrder,
  canEdit: () => !busy && canEdit(),
})
async function api(action, body) {
  let res, data
  try {
    res = await fetch('/studio/api/' + action, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Studio': '1', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    })
    data = await res.json()
  } catch {
    // Proxies can return HTML error pages. Never put their text in the editor.
  }
  if (!res?.ok || !data) {
    const transient =
      !res ||
      (!body && res.status === 429) ||
      (res.status >= 500 && (!body || !data?.error)) ||
      (res.ok && !data)
    if (res?.status === 401 && user?.hosted) {
      if (saveTimer) persist()
      $('share').close()
      $('authError').textContent = 'Your session expired. Sign in again to continue.'
      if (!$('account').open) $('account').showModal()
    }
    const fallback =
      res?.status === 413
        ? 'This upload is too large for the server.'
        : 'Could not reach Studio. Check your connection and try again.'
    const retryAfter = Math.max(0, Math.min(60000, Number(res?.headers.get('retry-after')) * 1000 || 0))
    throw Object.assign(Error(data?.error || fallback), { transient, status: res?.status, retryAfter })
  }
  return data
}
function note(message = '', error = false) {
  $('notice').textContent = message
  $('notice').hidden = !message
  $('notice').classList.toggle('error', error)
  if (message) document.querySelector('.scroll').scrollTop = 0
}
function error(err) {
  note(err.message, true)
}
function tab(id) {
  if (id !== 'start' && step === 'complete' && !$('clonePreview').hidden) compare(false)
  for (const button of selectAll('[data-tab]')) {
    const match = button.dataset.tab === id
    button.setAttribute('aria-pressed', String(match))
    $(button.dataset.tab).hidden = !match
  }
  document.querySelector('.scroll').scrollTop = 0
  if (project.clone) pickMode(id === 'content')
}
for (const button of selectAll('[data-tab]'))
  button.onclick = () => {
    note()
    tab(button.dataset.tab)
  }
for (const id of ['desktop', 'phone']) {
  $(id).onclick = () => {
    $('stage').classList.toggle('phone', id === 'phone')
    for (const choice of ['desktop', 'phone']) $(choice).setAttribute('aria-pressed', String(id === choice))
  }
}

function persist() {
  clearTimeout(saveTimer)
  saveTimer = null
  if (!key) return
  const version = site?.version || null
  const failed = () => {
    $('saved').textContent = 'Could not save'
    note('Could not save your draft on this device. Check browser storage.', true)
  }
  if (savedBuild && project.clone) {
    const active = savedBuild
    writeBuild(user.owner, active, project, version)
      .then(() => {
        if (active === savedBuild && !saveTimer) $('saved').textContent = 'Saved on this device'
      })
      .catch(failed)
    if (savedBuild.staged) return
  }
  try {
    localStorage.setItem(key, JSON.stringify({ project, selected, version, savedBuild }))
    $('saved').textContent = 'Saved on this device'
  } catch {
    $('saved').textContent = 'Device storage full'
    note('Could not save your draft on this device.', true)
  }
}
function snapshot() {
  return {
    project: {
      ...project,
      edits: { ...project.edits },
      imageEdits: { ...project.imageEdits },
      fields: { ...project.fields },
      theme: { ...project.theme },
    },
    selected,
    savedBuild,
  }
}
function record(field) {
  const now = Date.now()
  if (
    !field ||
    field !== lastEdit?.field ||
    lastEdit.gesture !== slideGesture ||
    (!slideGesture && now - lastEdit.time > 750)
  ) {
    undo.push(snapshot())
    if (undo.length > 35) undo.shift()
  }
  lastEdit = { field, time: now, gesture: slideGesture }
  redo.length = 0
}
function travel(from, to) {
  if (!from.length) return
  to.push(snapshot())
  ;({ project, selected, savedBuild } = from.pop())
  lastEdit = null
  sync()
  changed()
}
$('undo').onclick = () => travel(undo, redo)
$('redo').onclick = () => travel(redo, undo)
let sliderFrame
function changed() {
  $('saved').textContent = 'Saving…'
  clearTimeout(saveTimer)
  saveTimer = setTimeout(persist, 350)
  // A fast pointer can fire more events than the display can draw. Keep
  // edits synchronous, but only serialize the captured site once per frame.
  if (slideGesture) {
    if (!sliderFrame)
      sliderFrame = requestAnimationFrame(() => {
        sliderFrame = null
        paint()
      })
  } else {
    cancelAnimationFrame(sliderFrame)
    sliderFrame = null
    paint()
  }
}
window.addEventListener('pagehide', () => {
  if (saveTimer) persist()
})

let player,
  playback,
  picking = false
function pickMode(enabled) {
  picking = enabled
  $('pick').setAttribute('aria-pressed', String(enabled))
  $('interact').setAttribute('aria-pressed', String(!enabled))
  player?.paint(project, picking)
}
$('pick').onclick = () => tab('content')
$('interact').onclick = () => pickMode(false)
$('editPortfolio').onclick = () => {
  compare(false)
  tab('content')
}
const inspector = createInspector({
  controls,
  labels,
  getProject: () => project,
  record,
  changed,
  note,
  player: () => player,
  canEdit: () => !busy && canEdit(),
  open: () => {
    if ($('content').hidden || !picking) tab('content')
  },
  pending: () => filePending,
  uploading: (value) => {
    filePending = value
    price()
  },
})
function releaseClone() {
  player?.destroy()
  if (playback) inspector.clear()
  player = playback = null
  picking = false
}
function displayClone(recovered) {
  const id = project.generation
  if (playback?.id === id) {
    player?.paint(project, picking)
    inspector.refresh()
    return
  }
  releaseClone()
  picking = !$('content').hidden
  pickMode(picking)
  const current = (playback = { id })
  inspector.clear()
  const load = recovered ? Promise.resolve(recovered) : api('play', { id })
  load
    .then((descriptor) => {
      if (playback !== current) return
      current.url = descriptor.url
      current.checked = Date.now()
      inspector.start(descriptor.slots)
      player = mountClone($('cloneView'), descriptor, {
        ...inspector.hooks,
        warn: (message) => reconnect(current, message),
      })
      player.paint(project, picking)
    })
    .catch((err) => {
      if (playback !== current) return
      releaseClone()
      error(err)
    })
}
async function reconnect(current, warning = '') {
  if (!current?.url || current.checking || document.hidden) return
  current.checking = true
  try {
    const descriptor = await api('play', { id: current.id })
    if (playback !== current) return
    current.checked = Date.now()
    if (descriptor.url !== current.url) {
      releaseClone()
      displayClone(descriptor)
    } else if (warning) note(warning, true)
  } catch (err) {
    if (playback === current) error(err)
  } finally {
    current.checking = false
  }
}
document.addEventListener('visibilitychange', () => {
  // The frame already pings its session. Rapid tab switches do not need
  // to fetch the full set of editable layers again.
  if (!document.hidden && playback && Date.now() - playback.checked >= 30000) reconnect(playback)
})
window.addEventListener('pageshow', (event) => {
  if (event.persisted) reconnect(playback)
})
function reveal(field) {
  if (project.clone && !sample) return
  const group = Object.keys(groups).find((name) => groups[name].includes(field))
  const doc = frame.contentDocument
  if (!group || !doc) return
  const target = field === 'name' ? doc.querySelector('header') : doc.getElementById(group)
  target?.scrollIntoView({ block: 'nearest' })
}
function paint() {
  price()
  const view = sample || project
  templateInspector.show(!view.clone && canEdit())
  $('detailsHeading').hidden = $('questions').hidden = !!view.clone
  $('content').classList.toggle('editingClone', !!view.clone)
  const f = view.fields
  $('questions').textContent = !f.name?.trim()
    ? 'What name should visitors see?'
    : !f.headline?.trim()
      ? 'What should someone remember about your work?'
      : view.clone
        ? 'Replace the original photos and review the text before publishing.'
        : 'Only filled fields will appear on your site.'
  cancelAnimationFrame(renderFrame)
  $('elementEditor').hidden = !view.clone
  $('cloneView').hidden = !view.clone
  frame.hidden = !!view.clone
  document.querySelector('[data-tab=style]').hidden = !!view.clone
  if (!$('galleryDock').hidden || !$('samplePlayback').hidden) {
    // The gallery has its own still covers and only animates an opened design.
    stopMotion()
    frame.contentDocument?.querySelector('canvas')?.remove()
    releaseClone()
    frame.hidden = true
    return
  }
  if (view.clone) {
    stopMotion()
    displayClone()
    return
  }
  releaseClone()
  $('profile').hidden = false
  renderFrame = requestAnimationFrame(() => {
    const doc = frame.contentDocument
    if (!doc?.body) return
    const oldCanvas = doc.querySelector('canvas')
    const scroll = doc.documentElement.scrollTop
    let css = doc.querySelector('style')
    if (!css) {
      css = doc.createElement('style')
      doc.head.append(css)
    }
    const rules = stylesheet(view.theme, view)
    if (css.textContent !== rules) css.textContent = rules
    const holder = doc.createElement('template')
    holder.innerHTML = markup(view, !f.name?.trim() || !f.headline?.trim())
    if (doc.querySelector('main.reveal') && view.theme.motion === 'reveal') {
      holder.content.querySelectorAll('section').forEach((section) => {
        section.style.animation = 'none'
      })
    }
    const canvas = holder.content.querySelector('canvas')
    const keep =
      canvas &&
      oldCanvas &&
      ['mode', 'color', 'photo', 'name', 'ink', 'portrait'].every(
        (key) => canvas.dataset[key] === oldCanvas.dataset[key],
      )
    if (keep) canvas.replaceWith(oldCanvas)
    else stopMotion()
    doc.body.replaceChildren(holder.content)
    templateInspector.bind(doc)
    if (!keep) stopMotion = hasScene(view) ? animatePortrait(doc) : animate(doc)
    doc.documentElement.scrollTop = scroll
    reveal(document.activeElement.dataset.field)
  })
}

function input(parent, field, rows = 0, placeholder = '') {
  const label = document.createElement('label')
  label.textContent = labels[field]
  const control = document.createElement(rows ? 'textarea' : 'input')
  if (rows) control.rows = rows
  if (field === 'email') control.type = 'email'
  if (field.startsWith('link') || field === 'profile') control.type = 'url'
  control.placeholder = placeholder || (control.type === 'url' ? 'https://' : '')
  control.maxLength = limits[field]
  control.name = field
  control.dataset.field = field
  controls.set(field, control)
  control.onfocus = () => reveal(field)
  control.oninput = () => {
    record(field)
    project.fields[field] = control.value
    changed()
  }
  label.append(control)
  parent.append(label)
}
function upload(parent, field, labelText) {
  const label = document.createElement('label')
  label.textContent = labelText
  const picker = document.createElement('input')
  picker.type = 'file'
  controls.set(field, picker)
  picker.accept = 'image/jpeg,image/webp,image/png'
  label.append(picker)
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'quiet'
  remove.textContent = 'Remove image'
  remove.dataset.image = field
  remove.onclick = () => {
    record()
    delete project.fields[field]
    remove.hidden = true
    changed()
  }
  picker.onchange = async () => {
    if (!picker.files.length || busy || filePending) return
    filePending = true
    price()
    picker.disabled = true
    try {
      const data = await imageData(picker.files[0])
      checkImages({ ...project.fields, [field]: data }, project.imageEdits, project.layers)
      record()
      project.fields[field] = data
      remove.hidden = false
      changed()
      requestAnimationFrame(() => reveal(field))
    } catch (err) {
      error(err)
    } finally {
      picker.disabled = false
      picker.value = ''
      filePending = false
      price()
    }
  }
  parent.append(label, remove)
}
function group(label) {
  const details = document.createElement('details')
  const summary = document.createElement('summary')
  summary.textContent = label
  details.append(summary)
  $('profile').append(details)
  return details
}
const profile = $('profile')
profile.onsubmit = (event) => event.preventDefault()
input(profile, 'name', 0, 'Your name')
input(profile, 'role', 0, 'What role are you looking for?')
input(profile, 'headline', 2, 'What do you do?')
input(profile, 'bio', 4, 'Introduce yourself')
upload(profile, 'portrait', 'Portrait or cover image')
input(profile, 'skills', 2)
for (const n of [1, 2]) {
  const panel = group('Project ' + n)
  if (n === 1) input(panel, 'section', 0, 'Selected work')
  input(panel, 'title' + n)
  input(panel, 'body' + n, 4)
  input(panel, 'link' + n)
  upload(panel, 'photo' + n, 'Project image')
  input(panel, 'alt' + n)
}
const background = group('Experience and education')
input(background, 'experience', 5)
input(background, 'education', 4)
const contact = group('Contact details')
input(contact, 'email')
input(contact, 'profile')

function drawOrder() {
  const order = project.theme.order
  $('order').replaceChildren()
  order.forEach((section, index) => {
    const row = document.createElement('div')
    const label = document.createElement('span')
    label.textContent = section[0].toUpperCase() + section.slice(1)
    row.append(label)
    for (const direction of [-1, 1]) {
      const button = document.createElement('button')
      button.textContent = direction < 0 ? '↑' : '↓'
      button.setAttribute('aria-label', 'Move ' + section + (direction < 0 ? ' up' : ' down'))
      const target = index + direction
      button.disabled = !order[target]
      button.onclick = () => {
        record()
        const next = order.slice()
        next.splice(index, 1)
        next.splice(target, 0, section)
        project.theme.order = next
        drawOrder()
        changed()
      }
      row.append(button)
    }
    $('order').append(row)
  })
}

function sync() {
  for (const [field, control] of controls)
    if (control.type !== 'file') control.value = project.fields[field] || ''
  for (const button of selectAll('[data-image]')) button.hidden = !project.fields[button.dataset.image]
  for (const control of selectAll('[data-theme]')) control.value = project.theme[control.dataset.theme]
  $('look').value = selected
  $('look').querySelector('option[value="custom"]').hidden = selected !== 'custom'
  drawOrder()
}
for (const id of ['template', 'look']) {
  templates.forEach(([name, job], i) => $(id).add(new Option(name + ' · ' + job, i)))
  if (id === 'template') continue
  const custom = new Option('Custom design', 'custom')
  custom.disabled = true
  $(id).add(custom)
  $(id).onchange = () => {
    record()
    selected = $(id).value
    project.theme = preset(Number(selected))
    delete project.layout
    sync()
    price()
    changed()
  }
}
for (const control of selectAll('[data-theme]')) {
  control.oninput = () => {
    const field = control.dataset.theme
    record(field)
    project.theme[field] = typeof project.theme[field] === 'number' ? Number(control.value) : control.value
    selected = 'custom'
    $('look').querySelector('option[value="custom"]').hidden = false
    $('look').value = selected
    changed()
  }
}

let step = 'source',
  source,
  interview,
  questionIndex,
  answers,
  uploaded = false
let portrait, sample
const gallery = createGallery({
  api,
  labels,
  choose(value) {
    $('template').value = value
    $('template').dispatchEvent(new Event('input'))
    prepare()
  },
  editBuild(file) {
    $('savedClone').value = file
    $('savedClone').dispatchEvent(new Event('input'))
    prepare(true)
  },
  importURL: (body) => runImport(() => trackJob(body)),
})
function canEdit() {
  return !!(project.generation || site) && (!source || !!savedBuild?.staged) && !sample
}
function price() {
  const hasURL = !!$('reference').value.trim()
  const file = $('savedClone').value
  const template = $('template').value !== ''
  const ready = !!user && user.remaining > 0 && !busy && !filePending
  const localFile = file && user && !user.hosted
  const design = !!savedBuild?.staged
  const browsing =
    !!user && step === 'source' && !project.generation && !site && !hasURL && !file && !template && !busy
  $('galleryDock').hidden = !browsing
  gallery.busy(!user || busy || filePending)
  $('savedActions').hidden = !localFile
  if (localFile) $('openSaved').href = '/result?' + new URLSearchParams({ file, preview: '1' })
  $('editSaved').disabled = !!(busy || filePending)
  $('reset').disabled = $('clear').disabled = busy || filePending
  $('editDesign').hidden = !design
  $('rematch').hidden = !savedBuild?.file || design || !!user?.hosted
  $('rematch').disabled = !ready
  $('rematch').title = user?.remaining
    ? 'Start a new match from the saved design. One credit when completed.'
    : 'No credits left this month.'
  $('designNotice').hidden = !design
  $('designNotice').textContent = design
    ? (savedBuild.still ? 'Saved still image. The original 3D model is missing. ' : '') +
      'Edit this design locally. Add your résumé to personalize and publish.'
    : ''
  const text = $('resume').value.trim()
  const lines = text.split('\n').filter((line) => line.trim()).length
  const tooLong = text.length > 9000 || lines > 160
  $('prepare').textContent = template ? 'Use template' : file ? 'Open saved portfolio' : 'Clone and verify'
  $('prepare').disabled = localFile ? busy || filePending : !ready || !(hasURL || template)
  $('cost').textContent =
    '1 credit per finished portfolio · ' + (user?.remaining ?? 0) + ' of 10 left this month'
  $('create').disabled = !ready || !uploaded || !text || tooLong || !user.ai
  $('excerpts').hidden = !uploaded
  $('count').textContent = tooLong
    ? 'Shorten the text to 9,000 characters and 160 lines or fewer.'
    : text.length.toLocaleString() + ' characters · ' + lines + ' lines'
  $('count').classList.toggle('error', tooLong)
  const locked = !user || busy || filePending || !canEdit()
  $('publish').disabled = locked || publishing
  $('publish').textContent = design ? 'Add résumé' : 'Publish'
  $('undo').disabled = locked || !undo.length
  $('redo').disabled = locked || !redo.length
  for (const button of selectAll('[data-tab]'))
    button.disabled = button.dataset.tab === 'start' ? busy : locked
  $('desktop').hidden = $('phone').hidden = browsing || !$('clonePreview').hidden || !$('building').hidden
  $('interact').hidden = $('pick').hidden = $('desktop').hidden || !project.clone || !canEdit()
  $('previewLabel').textContent = browsing
    ? 'Template library'
    : !$('building').hidden
      ? 'Checking design'
      : !$('clonePreview').hidden
        ? source?.review
          ? 'Clone preview'
          : 'Verified clone'
        : canEdit()
          ? savedBuild?.still
            ? 'Still preview'
            : 'Live preview'
          : 'Template preview'
  if (step === 'interview' && interview) {
    const last = questionIndex + 1 === interview.questions.length
    const empty = !$('answer').value.trim()
    const required = ['name', 'headline'].includes(interview.questions[questionIndex].field)
    $('next').disabled = busy || (empty && (required || !last))
    $('next').textContent = last ? (empty && !required ? 'Skip and finish' : 'Finish portfolio') : 'Continue'
    $('skip').hidden = required || (last && empty)
    $('backQuestion').hidden = questionIndex === 0
  }
}
function show(next) {
  step = next
  const stages = ['source', 'upload', 'interview', 'complete']
  const steps = selectAll('.steps span')
  stages.forEach((name, index) => {
    $(name).hidden = next !== name
    if (name === next) steps[index].setAttribute('aria-current', 'step')
    else steps[index].removeAttribute('aria-current')
  })
  $('reset').hidden = step === 'source'
  $('reset').textContent = step === 'complete' ? 'Start another design' : 'Change design'
  $('verified').hidden = !source
  note()
  tab('start')
  price()
}
function clearText() {
  $('file').value = ''
  $('fileName').textContent = 'Choose or drop a file'
  $('resume').value = ''
  $('extract').open = uploaded = false
  price()
}
function compare(visible) {
  $('clonePreview').hidden = !visible
  $('compare').textContent = visible ? 'Back to my portfolio' : 'Show original clone'
  price()
}
$('compare').onclick = () => compare($('clonePreview').hidden)
function reset() {
  gallery.clearSample()
  if (source?.libraryName) $('template').value = ''
  if (savedBuild?.staged && beforeDesign) {
    if (saveTimer) persist()
    ;({ project, selected, savedBuild } = beforeDesign)
    beforeDesign = null
    clearHistory()
    releaseClone()
    sync()
    history.replaceState(null, '', '/studio')
  }
  $('compare').hidden = true
  $('clonePreview').hidden = true
  $('clonePreview').removeAttribute('src')
  $('headshot').value = $('answer').value = ''
  source = interview = answers = portrait = sample = null
  clearText()
  show('source')
  paint()
}
$('reset').onclick = reset
$('editDesign').onclick = () => tab('content')
$('editSaved').onclick = () => prepare(true)
$('rematch').onclick = async () => {
  if (!savedBuild?.file || savedBuild.staged || !user.remaining) return
  const file = savedBuild.file
  await runImport(async () => {
    await trackJob({ file })
    if (savedBuild?.staged)
      note(
        'New match from the saved design. Your published site stays unchanged until you publish again. One credit when finished.',
      )
  })
}
$('reviewSite').onclick = () => $('publish').click()
$('clear').onclick = clearText
$('resume').oninput = $('answer').oninput = price
const choices = ['reference', 'savedClone', 'template']
for (const choice of choices)
  $(choice).oninput = () => {
    for (const other of choices) if (other !== choice) $(other).value = ''
    gallery.clearSample()
    const item = gallery.selected()
    const index = item ? 0 : Number($('template').value)
    sample = $('template').value === '' ? null : { theme: preset(index), fields: sampleFields(index) }
    if (item) gallery.sample(item)
    note()
    paint()
  }
async function readFile(file) {
  if (!file || filePending || busy || step !== 'upload') return
  filePending = true
  price()
  note('Reading document…')
  try {
    $('resume').value = await readResume(file)
    $('fileName').textContent = file.name
    uploaded = true
    price()
    $('extract').open = $('count').classList.contains('error')
    note()
  } catch (err) {
    clearText()
    error(err)
  } finally {
    filePending = false
    price()
  }
}
$('file').onchange = () => readFile($('file').files[0])
const uploadArea = document.querySelector('.upload')
uploadArea.ondragover = (e) => {
  e.preventDefault()
  uploadArea.classList.add('over')
}
uploadArea.ondragleave = () => uploadArea.classList.remove('over')
uploadArea.ondrop = (e) => {
  e.preventDefault()
  uploadArea.classList.remove('over')
  readFile(e.dataTransfer.files[0])
}

function ask() {
  const { questions } = interview
  const item = questions[questionIndex]
  $('step').textContent = 'Question ' + (questionIndex + 1) + ' of ' + questions.length
  $('prompt').textContent = item.question
  $('answer').value = answers[questionIndex] || ''
  $('answer').placeholder = ['link1', 'link2', 'profile'].includes(item.field)
    ? 'https://…'
    : item.field === 'email'
      ? 'Public email address'
      : 'Text to show on your portfolio'
  $('answer').maxLength = limits[item.field] || 600
  show('interview')
  requestAnimationFrame(() => $('answer').focus())
}
// A response can be lost after a paid match finishes. Keep only the job ID
// and local build reference in this tab, never the résumé or interview.
function rememberPending(value) {
  try {
    if (value) sessionStorage.setItem(key + '-pending', JSON.stringify(value))
    else sessionStorage.removeItem(key + '-pending')
  } catch {}
}
function pendingJob() {
  try {
    const pending = JSON.parse(sessionStorage.getItem(key + '-pending'))
    if (/^[a-f0-9-]{36}$/.test(pending?.id)) return pending
  } catch {}
}
async function jobStatus(id) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api('job?id=' + encodeURIComponent(id))
    } catch (err) {
      if (!err.transient) throw err
      if (attempt === 2)
        throw Object.assign(Error('Connection interrupted. Reload Studio to recover this import.'), {
          transient: true,
        })
      note('Reconnecting to your import…')
      await new Promise((resolve) => setTimeout(resolve, Math.max(err.retryAfter, 750 * 2 ** attempt)))
    }
  }
}
async function trackJob(body, editFirst = false, resume) {
  const pending = resume || {
    id: crypto.randomUUID(),
    editFirst,
    build: body.sourceId && savedBuild?.staged ? savedBuild : undefined,
  }
  rememberPending(pending)
  let keep = false
  let submitted = !!resume
  try {
    let job
    if (!resume) {
      try {
        job = await api(body.sourceId ? 'import' : 'prepare', { ...body, requestId: pending.id })
      } catch (err) {
        // Check the original ID instead of resending a potentially paid request.
        if (!err.transient) throw err
      }
      submitted = true
    }
    await follow(job || (await jobStatus(pending.id)), pending)
  } catch (err) {
    keep = !!err.transient || (err.status === 401 && submitted)
    throw err
  } finally {
    if (!keep) rememberPending(null)
  }
}
// Spread polls across clients. Keep the first update fast, then ease off
// while queued or watching an unchanged status. Wake on a return to the tab.
function waitForProgress(position, repeats) {
  const limit = document.hidden
    ? 8000
    : position > 10
      ? 6000
      : position > 1
        ? 3000
        : Math.min(2500, 750 + repeats * 500)
  return new Promise((resolve) => {
    const timer = setTimeout(finish, Math.round(limit * (0.85 + Math.random() * 0.15)))
    function finish() {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      resolve()
    }
    function wake() {
      if (!document.hidden) finish()
    }
    document.addEventListener('visibilitychange', wake)
  })
}
async function follow(job, { editFirst, build }) {
  let previous,
    repeats = 0
  while (job.state === 'working') {
    if (job.status !== previous) {
      previous = job.status
      repeats = 0
      if (job.stage === 'catalog') gallery.progress(job.status + '…')
      if (job.stage === 'prepare') {
        $('building').hidden = false
        $('buildStatus').textContent = job.status
        price()
      }
    }
    // Replace a reconnect notice even if the server is still on the same step.
    if ($('notice').textContent !== job.status + '…') note(job.status + '…')
    await waitForProgress(job.position, repeats++)
    job = await jobStatus(job.id)
  }
  if (job.state === 'template') {
    await gallery.created(job.catalogId)
    note('Template draft created. Review its fields before listing.')
    return
  }
  if (job.state === 'ready') {
    source = job
    $('sourceName').textContent = job.libraryName || job.host
    $('sourceInfo').textContent = job.libraryName
      ? 'Imported template · Sample content'
      : !job.preview
        ? 'Template ready'
        : job.review
          ? 'Page loaded · ' +
            job.count +
            ' elements detected. A playback check reported an issue. Review the animations and links before publishing.'
          : 'Clone verified · ' + job.count + ' elements detected'
    if (job.saved && job.file && !user.hosted) {
      if (job.saved.still)
        $('sourceInfo').textContent =
          'Saved still image. The original 3D model is missing. You can edit or replace the artwork.'
      await openDesign(job, editFirst)
      return
    } else if (job.libraryName) {
      if ($('samplePlayback').hidden) {
        $('clonePreview').src = job.preview
        $('clonePreview').hidden = false
      }
    } else if (job.preview) {
      $('clonePreview').src = job.preview
      $('clonePreview').hidden = false
    } else {
      sample = { theme: preset(job.template), fields: sampleFields(job.template) }
      paint()
    }
    show('upload')
    return
  }
  if (job.state === 'questions') {
    if (!source || !uploaded)
      throw Error('Please verify your design and upload your résumé again to continue.')
    interview = job
    answers = []
    questionIndex = 0
    ask()
    return
  }
  if (job.state !== 'done') throw Error(job.message)
  user.remaining = job.remaining
  if (!user.hosted && build?.staged && job.project.clone && project.generation !== job.project.generation) {
    const draft = await readBuild(user.owner, build.archive, true)
    project =
      draft?.project.generation === job.project.generation
        ? draft.project
        : cleanProject({
            generation: job.project.generation,
            theme: job.project.theme,
            clone: true,
            fields: {},
          })
    savedBuild = build
  }
  const design = savedBuild?.staged && job.project.clone && project.generation === job.project.generation
  if (design) {
    releaseClone()
    clearHistory()
    savedBuild = { ...savedBuild, staged: false }
    beforeDesign = null
    history.replaceState(null, '', '/studio')
    // Keep deliberate edits to the verified design when matching finishes.
    const layers = { ...job.project.layers }
    for (const id of Object.keys(layers))
      if (Object.hasOwn(project.edits || {}, id) || Object.hasOwn(project.imageEdits || {}, id))
        delete layers[id]
    project = {
      ...job.project,
      layers: { ...layers, ...project.layers },
      imageEdits: project.imageEdits,
      fields: { ...job.project.fields, ...project.fields },
      edits: { ...job.project.edits, ...project.edits },
    }
  } else {
    if (project.generation || site) record()
    project = job.project
    savedBuild = undefined
  }
  if (portrait) project.fields.portrait = portrait
  selected = job.template === undefined ? 'custom' : String(job.template)
  $('summary').textContent = 'AI matched ' + job.matches + ' design elements to your portfolio.'
  $('editingTip').textContent = project.clone
    ? 'Choose Edit portfolio and click in the preview to change text, media or entire sections. Use Layers to find anything hidden.'
    : 'Click text or images in the preview to edit. Review your details before publishing.'
  const preview = source?.preview
  reset()
  if (preview) {
    $('clonePreview').src = preview
    $('compare').hidden = false
    compare(false)
  }
  for (const choice of choices) $(choice).value = ''
  sync()
  show('complete')
  changed()
  frame.contentDocument?.documentElement.scrollTo(0, 0)
}
async function runImport(task) {
  if (busy || filePending) return
  busy = true
  const fields = selectAll('#import input,#import select,#import textarea,#import button')
  for (const field of fields) field.disabled = true
  price()
  try {
    await task()
  } catch (err) {
    gallery.error(err)
    error(err)
  } finally {
    busy = false
    $('building').hidden = true
    for (const field of fields) field.disabled = false
    price()
    if (saveTimer) persist()
  }
}
function clearHistory() {
  undo.length = redo.length = 0
  lastEdit = null
}
async function openDesign(job, editFirst) {
  if (saveTimer) persist()
  beforeDesign = snapshot()
  const { archive, generation, theme, still } = job.saved
  const saved = await readBuild(user.owner, archive, true)
  const restore = saved?.project.generation === generation
  savedBuild = { file: job.file, archive, staged: true, still }
  project = restore ? saved.project : cleanProject({ generation, theme, clone: true, fields: {} })
  selected = 'custom'
  clearHistory()
  releaseClone()
  sync()
  $('clonePreview').hidden = true
  show('upload')
  if (editFirst) tab('content')
  paint()
  history.replaceState(
    null,
    '',
    '/studio?' + new URLSearchParams({ clone: job.file, ...(editFirst ? { edit: '1' } : {}) }),
  )
}
async function resumeBuild(file) {
  if (saveTimer) persist()
  note('Checking saved edits…')
  const { archive, matched } = await api('saved', { file })
  if (!matched.length) return false
  const saved = await readBuild(user.owner, archive, false)
  const belongs = (p) => p?.clone && matched.includes(p.generation)
  const published = site?.project
  const latest =
    saved && (saved.version === site?.version || saved.project.generation !== published?.generation)
      ? saved.project
      : null
  const existing = [project, latest, published].find(belongs)
  if (!existing) return false
  const still = existing === project ? savedBuild?.still : saved?.still
  savedBuild = { file, archive, staged: false, still: !!still }
  project = restoreDraft(existing)
  selected = 'custom'
  sample = source = null
  clearHistory()
  sync()
  show('source')
  tab('content')
  paint()
  persist()
  history.replaceState(null, '', '/studio')
  return true
}
async function prepare(editFirst = false) {
  let url = $('reference').value.trim()
  const file = $('savedClone').value
  if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url
  if (url && (!URL.canParse(url) || !new URL(url).hostname.includes('.')))
    return note('Enter a public website URL.', true)
  if (!url && !file && $('template').value === '') return
  const imported = gallery.selected()
  const body = url
    ? { url }
    : file
      ? { file }
      : imported
        ? { catalogId: imported.id, version: imported.version }
        : { template: Number($('template').value) }
  await runImport(async () => {
    if (file && !url && !user.hosted && (await resumeBuild(file))) return
    await trackJob(body, editFirst)
  })
}
async function match() {
  await runImport(async () => {
    const file = $('headshot').files[0]
    if (!interview) portrait = file ? await imageData(file) : null
    if (portrait && savedBuild?.staged)
      checkImages({ ...project.fields, portrait }, project.imageEdits, project.layers)
    await trackJob({
      sourceId: source.id,
      provider: user.ai,
      text: $('resume').value.trim(),
      round: interview?.round,
      answers: interview ? answers : undefined,
    })
  })
}
function answer(value) {
  const { field } = interview.questions[questionIndex]
  if (value) {
    try {
      cleanProject({ fields: { [field]: value } })
    } catch (err) {
      error(err)
      $('answer').focus()
      return
    }
  }
  answers[questionIndex] = value
  if (questionIndex + 1 === interview.questions.length) return match()
  questionIndex++
  ask()
}
$('backQuestion').onclick = () => {
  if (questionIndex === 0 || busy) return
  answers[questionIndex] = $('answer').value
  questionIndex--
  ask()
}
$('skip').onclick = () => answer('')
$('import').onsubmit = async (event) => {
  event.preventDefault()
  if (busy || filePending || !user) return
  if (step === 'source') return prepare()
  if (!user.remaining) return
  if (step === 'upload' && !$('create').disabled) return match()
  if (step === 'interview' && !$('next').disabled) return answer($('answer').value.trim())
}

function updateLink() {
  $('live').hidden = !site
  $('result').hidden = !site
  if (site) {
    $('live').href = site.url
    $('published').href = site.url
    $('published').textContent = site.url
  }
  $('copy').textContent = 'Copy link'
}
function address() {
  const slug = $('slug').value
  $('address').textContent = user.domain
    ? 'https://' + slug + '.' + user.domain
    : location.origin + '/p/' + slug
  if (site && slug !== site.slug) $('address').textContent += ' · Your previous address will stop working.'
}
$('slug').oninput = address
$('publish').onclick = () => {
  if (savedBuild?.staged) {
    tab('start')
    if (step === 'upload') $('file').focus()
    return
  }
  if (step === 'complete') compare(false)
  const f = project.fields
  if (!f.name?.trim() || !f.headline?.trim()) {
    tab('content')
    if (project.clone) inspector.profile()
    note('Add a name and a headline to publish. The rest is optional.', true)
    controls.get(!f.name?.trim() ? 'name' : 'headline').focus()
    return
  }
  try {
    cleanProject(project)
  } catch (err) {
    tab('content')
    return error(err)
  }
  $('scope').textContent = user.hosted
    ? 'Anyone with the link can see all filled fields and images.'
    : 'This link works on this computer while Normie is running. It includes all filled fields and images.'
  if (project.clone)
    $('scope').textContent +=
      ' This page runs captured scripts. Review any remaining original images, claims and contact details.'
  $('review').textContent =
    f.email && !project.templateEdits?.contactBlock?.hidden && !project.templateEdits?.email?.hidden
      ? 'Visible contact email · ' + f.email
      : 'Empty fields and preview prompts stay private.'
  $('publishTitle').textContent = site ? 'Update your portfolio' : 'Publish portfolio'
  $('confirm').textContent = site ? 'Publish changes' : 'Publish'
  $('slug').value =
    site?.slug ||
    f.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 32)
      .replace(/^-|-$/g, '')
  $('publishForm').hidden = false
  $('shareError').textContent = ''
  address()
  updateLink()
  $('share').showModal()
}
document.querySelector('.close').onclick = () => $('share').close()
async function publish(action) {
  if (publishing) return
  publishing = true
  $('slug').disabled = $('confirm').disabled = $('remove').disabled = true
  price()
  $('shareError').textContent = ''
  try {
    const submitted = {
      version: site?.version ?? null,
      slug: $('slug').value,
      project: action === 'publish' ? cleanProject(project) : undefined,
    }
    let data
    try {
      data = await api(action, submitted)
    } catch (err) {
      // If the write committed but the reply was interrupted, confirm the
      // exact owner, public address and content instead of sending it twice.
      if (!err.transient) throw err
      const current = await api('me')
      if (current.owner !== user.owner) throw err
      if (action === 'unpublish' && !current.site) data = { removed: true }
      else if (
        action === 'publish' &&
        current.site?.slug === submitted.slug.trim().toLowerCase() &&
        JSON.stringify(current.site.project) === JSON.stringify(submitted.project)
      )
        data = current.site
      else throw err
    }
    site = data.removed ? null : { ...data, project: submitted.project }
    updateLink()
    persist()
    if (site) {
      $('publishForm').hidden = true
      $('publishTitle').textContent = user.hosted ? 'Portfolio published' : 'Local link ready'
    } else {
      $('share').close()
      note('Site unpublished. This draft is still on your device.')
    }
  } catch (err) {
    if ($('share').open) $('shareError').textContent = err.message
    else error(err)
  } finally {
    publishing = false
    $('slug').disabled = $('confirm').disabled = $('remove').disabled = false
    price()
  }
}
$('publishForm').onsubmit = (event) => {
  event.preventDefault()
  publish('publish')
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(site.url)
    $('copy').textContent = 'Copied'
  } catch {
    $('shareError').textContent = 'Select and copy the link above.'
  }
}
$('remove').onclick = () => {
  if (confirm('Unpublish this link? Your draft stays on this device.')) publish('unpublish')
}

$('account').oncancel = (e) => e.preventDefault()
$('auth').onsubmit = async (event) => {
  event.preventDefault()
  const button = event.submitter
  const body = Object.fromEntries(new FormData($('auth')))
  for (const element of $('auth').elements) element.disabled = true
  try {
    await api(button?.value || 'login', body)
    location.reload()
  } catch (err) {
    $('authError').textContent = err.message
  } finally {
    for (const element of $('auth').elements) element.disabled = false
  }
}
$('logout').onclick = async () => {
  try {
    if (saveTimer) persist()
    await api('logout', {})
    location.reload()
  } catch (err) {
    error(err)
  }
}
async function init() {
  const me = await api('me')
  if (me.login) {
    $('account').showModal()
    return
  }
  user = me
  gallery.init(user)
  $('brand').href = user.hosted ? '/studio' : '/start'
  $('logout').hidden = !user.hosted
  if (user.ai === 'openai') $('create').textContent = 'Match with OpenAI'
  $('provider').textContent =
    user.ai === 'ollama'
      ? 'AI runs on the Normie server with Ollama.'
      : user.ai
        ? 'We send résumé excerpts, design labels and your answers to OpenAI. Abuse monitoring logs may retain data for up to 30 days.'
        : user.hosted
          ? 'AI is not configured on this server. Matching is unavailable.'
          : 'Run Connect OpenAI.cmd in your Normie folder, then refresh Studio.'
  key = 'normie-studio-v1-' + user.owner
  site = me.site
  let incoming
  try {
    incoming = sessionStorage.getItem('normieReference')
    if (incoming) {
      $('reference').value = incoming
      sessionStorage.removeItem('normieReference')
    }
  } catch {}
  let draft
  try {
    draft = JSON.parse(localStorage.getItem(key))
  } catch {}
  if (draft?.project && draft.version === (site?.version ?? null)) {
    try {
      const data = draft.project
      project = restoreDraft(data)
      if (
        !user.hosted &&
        project.clone &&
        /^[a-f0-9]{64}$/.test(draft.savedBuild?.archive) &&
        !draft.savedBuild.staged
      )
        savedBuild = draft.savedBuild
      selected = draft.selected
    } catch {
      draft = null
    }
  }
  if (!project.generation && site) {
    project = structuredClone(site.project)
    selected = 'custom'
  }
  updateLink()
  sync()
  show('source')
  paint()
  let file, editFirst
  if (!user.hosted) {
    const records = await fetch('/local/history')
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
    const builds = records.filter((record) => record.mode === 'interactive')
    gallery.setBuilds(builds)
    for (const record of builds) {
      $('savedClone').add(
        new Option(
          (record.host || record.file) + ' · ' + new Date(record.created || record.started).toLocaleString(),
          record.file,
        ),
      )
    }
    $('library').hidden = $('savedClone').options.length < 2
    file = new URLSearchParams(location.search).get('clone')
    editFirst = new URLSearchParams(location.search).get('edit') === '1'
    if (file) {
      $('savedClone').value = file
      $('reference').value = ''
      history.replaceState(null, '', '/studio')
    }
  }
  price()
  const pending = pendingJob()
  const resume = me.job && me.job !== pending?.id ? { id: me.job } : pending
  if (resume) await runImport(() => trackJob(null, false, resume))
  else if (file && !$('prepare').disabled) await prepare(editFirst)
  else if (file)
    note(
      user.remaining
        ? 'That build is unavailable. Select another saved clone.'
        : 'No credits left this month.',
      true,
    )
  else if (!incoming && canEdit()) tab('content')
}
init().catch(error)
