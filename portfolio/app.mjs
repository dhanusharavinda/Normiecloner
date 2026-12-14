import { limits, preset, templates, cleanTheme, cleanProject } from './model.mjs'
import { markup, stylesheet } from './render.mjs'
import { animate } from './motion.mjs'
import { readResume, imageData } from './files.mjs'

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
  filePending = false,
  selected = '0'
let project = { theme: preset(0), fields: {} }
let stopMotion = () => {},
  saveTimer,
  renderFrame,
  lastEdit
const undo = [],
  redo = []
const controls = new Map()
const previewFields = {
  'header strong': 'name',
  footer: 'name',
  '.role': 'role',
  h1: 'headline',
  '.intro p': 'bio',
  '.skills p': 'skills',
  '.experience p': 'experience',
  '.education p': 'education',
  '.projects h2': 'section',
  '.contact a[href^="mailto:"]': 'email',
  '.contact a[target]': 'profile',
  '.intro img': 'portrait',
}

function bindPreview(doc) {
  const mark = (node, field) => {
    if (!node || !controls.has(field)) return
    node.dataset.edit = field
    node.title = 'Edit ' + (labels[field] || 'image')
  }
  for (const [selector, field] of Object.entries(previewFields)) mark(doc.querySelector(selector), field)
  for (const article of doc.querySelectorAll('article')) {
    const n = article.dataset.number
    for (const [selector, prefix] of [
      ['h3', 'title'],
      ['p', 'body'],
      ['a', 'link'],
      ['img', 'photo'],
    ])
      mark(article.querySelector(selector), prefix + n)
  }
  doc.onclick = (event) => {
    const target = event.target.closest('[data-edit]')
    if (event.target.closest('a')) event.preventDefault()
    if (!target || busy) return
    const control = controls.get(target.dataset.edit)
    if (!control) return
    tab('content')
    const details = control.closest('details')
    if (details) details.open = true
    control.focus({ preventScroll: true })
    control.scrollIntoView({ block: 'center' })
  }
}

async function api(action, body) {
  const res = await fetch('/studio/api/' + action, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Studio': '1', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok) throw Error(data.error || 'Please try again.')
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
  for (const button of selectAll('[data-tab]')) {
    const match = button.dataset.tab === id
    button.setAttribute('aria-pressed', String(match))
    $(button.dataset.tab).hidden = !match
  }
  document.querySelector('.scroll').scrollTop = 0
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
  try {
    localStorage.setItem(key, JSON.stringify({ project, selected, version: site?.version || null }))
    $('saved').textContent = 'Saved on this device'
  } catch {
    $('saved').textContent = 'Device storage full'
    note('Could not save your draft on this device.', true)
  }
}
function snapshot() {
  return { project: { fields: { ...project.fields }, theme: { ...project.theme } }, selected }
}
function record(field) {
  const now = Date.now()
  if (!field || field !== lastEdit?.field || now - lastEdit.time > 750) {
    undo.push(snapshot())
    if (undo.length > 35) undo.shift()
  }
  lastEdit = { field, time: now }
  redo.length = 0
}
function travel(from, to) {
  if (!from.length) return
  to.push(snapshot())
  ;({ project, selected } = from.pop())
  lastEdit = null
  sync()
  changed()
}
$('undo').onclick = () => travel(undo, redo)
$('redo').onclick = () => travel(redo, undo)
function changed() {
  $('saved').textContent = 'Saving…'
  clearTimeout(saveTimer)
  saveTimer = setTimeout(persist, 350)
  paint()
}
window.addEventListener('pagehide', () => {
  if (saveTimer) persist()
})

function reveal(field) {
  const group = Object.keys(groups).find((name) => groups[name].includes(field))
  const doc = frame.contentDocument
  if (!group || !doc) return
  const target = field === 'name' ? doc.querySelector('header') : doc.getElementById(group)
  target?.scrollIntoView({ block: 'nearest' })
}
function paint() {
  $('undo').disabled = !undo.length
  $('redo').disabled = !redo.length
  const f = project.fields
  $('questions').textContent = !f.name?.trim()
    ? 'What name should visitors see?'
    : !f.headline?.trim()
      ? 'What should someone remember about your work?'
      : 'Only filled fields will appear on your site.'
  $('previewLabel').textContent =
    f.name?.trim() && f.headline?.trim() ? 'Live preview' : 'Preview with prompts'
  cancelAnimationFrame(renderFrame)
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
    const rules =
      stylesheet(project.theme) +
      ' [data-edit]{cursor:pointer}[data-edit]:hover{outline:1px dashed currentColor;outline-offset:4px}'
    if (css.textContent !== rules) css.textContent = rules
    const holder = doc.createElement('template')
    holder.innerHTML = markup(project, !f.name?.trim() || !f.headline?.trim())
    if (doc.querySelector('main.reveal') && project.theme.motion === 'reveal') {
      holder.content.querySelectorAll('section').forEach((section) => {
        section.style.animation = 'none'
      })
    }
    const canvas = holder.content.querySelector('canvas')
    const keep =
      canvas &&
      oldCanvas &&
      canvas.dataset.mode === oldCanvas.dataset.mode &&
      canvas.dataset.color === oldCanvas.dataset.color
    if (keep) canvas.replaceWith(oldCanvas)
    else stopMotion()
    doc.body.replaceChildren(holder.content)
    bindPreview(doc)
    if (!keep) stopMotion = animate(doc)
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
    if (!picker.files.length) return
    picker.disabled = true
    try {
      const data = await imageData(picker.files[0])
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
  for (const name of ['look', 'template']) {
    $(name).value = selected
    $(name).querySelector('option[value="custom"]').hidden = selected !== 'custom'
  }
  drawOrder()
}
for (const id of ['template', 'look']) {
  templates.forEach(([name, job], i) => $(id).add(new Option(name + ' · ' + job, i)))
  const custom = new Option('Custom design', 'custom')
  custom.disabled = true
  $(id).add(custom)
  $(id).onchange = () => {
    record()
    selected = $(id).value
    project.theme = preset(Number(selected))
    $('reference').value = ''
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
    for (const id of ['template', 'look']) {
      $(id).querySelector('option[value="custom"]').hidden = false
      $(id).value = selected
    }
    changed()
  }
}

function price() {
  const hasText = !!$('resume').value.trim()
  const charge = !!$('reference').value.trim() || ($('useAI').checked && hasText)
  $('clear').hidden = !hasText
  $('cost').textContent =
    (charge ? '1 credit' : 'Free') + ' · ' + (user?.remaining ?? 0) + ' of 10 credits left this month'
  $('create').disabled = !user || busy || filePending || (charge && !user.remaining)
  $('publish').disabled = !user || busy || filePending
}
function clearText() {
  $('file').value = ''
  $('fileName').textContent = 'Choose or drop a file'
  $('resume').value = ''
  $('useAI').checked = false
  price()
}
$('clear').onclick = clearText
for (const id of ['reference', 'resume', 'useAI']) $(id).oninput = price
async function readFile(file) {
  if (!file || filePending || busy) return
  filePending = true
  price()
  note('Reading document…')
  try {
    $('resume').value = await readResume(file)
    $('fileName').textContent = file.name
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

async function follow(job) {
  while (job.state === 'working') {
    note(job.status + '…')
    await new Promise((resolve) => setTimeout(resolve, 750))
    job = await api('job?id=' + job.id)
  }
  if (job.state !== 'done') throw Error(job.message)
  user.remaining = job.remaining
  record()
  if (job.design) {
    project.theme = cleanTheme(job.design.theme)
    selected = 'custom'
    $('reference').value = ''
  }
  if (job.hasResume) project.fields = { ...job.fields }
  const f = project.fields
  if (!f.headline && f.role && f.skills) {
    const focus = f.skills
      .split(/[,;|\n]/)
      .slice(0, 2)
      .join(', ')
      .trim()
    if (focus && focus.length + f.role.length < 220) f.headline = f.role + ' · ' + focus
  }
  clearText()
  sync()
  changed()
  tab('content')
  const source = job.design ? 'Design adapted from ' + job.design.host + '. ' : ''
  const method = job.mode === 'openai' ? 'OpenAI matched your résumé. ' : ''
  note(source + method + (job.warning || 'Check your details before publishing.'))
}
async function runImport(task) {
  busy = true
  for (const field of selectAll('#import input,#import select,#import textarea,#import button'))
    field.disabled = true
  for (const button of selectAll('[data-tab]')) button.disabled = true
  $('undo').disabled = $('redo').disabled = true
  price()
  try {
    await task()
  } catch (err) {
    error(err)
  } finally {
    busy = false
    for (const element of selectAll(
      '#import input,#import select,#import textarea,#import button,[data-tab]',
    ))
      element.disabled = false
    $('undo').disabled = !undo.length
    $('redo').disabled = !redo.length
    price()
    if (saveTimer) persist()
  }
}
$('import').onsubmit = async (event) => {
  event.preventDefault()
  if (busy || filePending || !user) return
  let url = $('reference').value.trim()
  const text = $('resume').value.trim()
  if (!url && !text) {
    tab('content')
    note()
    controls.get('name').focus()
    return
  }
  if (
    text &&
    Object.values(project.fields).some(Boolean) &&
    !confirm('Replace the current content and images with a new résumé? You can undo this edit.')
  )
    return
  if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url
  if (url && (!URL.canParse(url) || !new URL(url).hostname.includes('.')))
    return note('Enter a public website URL.', true)
  const body = { url, text, useAI: $('useAI').checked, requestId: crypto.randomUUID() }
  await runImport(async () => follow(await api('import', body)))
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
  const f = project.fields
  if (!f.name?.trim() || !f.headline?.trim()) {
    tab('content')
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
  $('review').textContent = f.email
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
  $('confirm').disabled = $('remove').disabled = true
  $('shareError').textContent = ''
  try {
    const data = await api(action, {
      version: site?.version ?? null,
      slug: $('slug').value,
      project: action === 'publish' ? project : undefined,
    })
    site = data.removed ? null : data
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
    $('shareError').textContent = err.message
  } finally {
    $('confirm').disabled = $('remove').disabled = false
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
    await api(button.value, body)
    location.reload()
  } catch (err) {
    $('authError').textContent = err.message
  } finally {
    for (const element of $('auth').elements) element.disabled = false
  }
}
$('logout').onclick = async () => {
  try {
    persist()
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
  $('brand').href = user.hosted ? '/studio' : '/start'
  $('logout').hidden = !user.hosted
  $('aiRow').hidden = !user.ai
  $('privacy').textContent = user.hosted
    ? 'Matching runs on the Normie server by default. Check all details before publishing.'
    : 'Matching runs locally by default. Check all details before publishing.'
  key = 'normie-studio-v1-' + user.owner
  site = me.site
  const incoming = sessionStorage.getItem('normieReference')
  if (incoming) {
    $('reference').value = incoming
    sessionStorage.removeItem('normieReference')
  }
  let draft
  try {
    draft = JSON.parse(localStorage.getItem(key))
  } catch {}
  if (draft?.project && draft.version === (site?.version ?? null)) {
    try {
      const data = draft.project
      project = {
        fields: cleanProject({ fields: { ...data.fields, email: '', link1: '', link2: '', profile: '' } })
          .fields,
        theme: cleanTheme(data.theme),
      }
      for (const field of ['email', 'profile', 'link1', 'link2'])
        if (typeof data.fields[field] === 'string') project.fields[field] = data.fields[field]
      selected = draft.selected
    } catch {
      draft = null
    }
  } else if (site) {
    project = site.project
    selected = 'custom'
  }
  updateLink()
  sync()
  paint()
  price()
  if (me.job) await runImport(() => follow({ id: me.job, state: 'working', status: 'Resuming import' }))
  else if (!incoming && (site || draft)) tab('content')
}
init().catch(error)
