const $ = (id) => document.getElementById(id),
  params = new URLSearchParams(location.search),
  form = $('form')
const date = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const size = (n) => (n < 1048576 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB')
const clock = (ms) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
const el = (tag, text, cls) => {
  const n = document.createElement(tag)
  if (text) n.textContent = text
  if (cls) n.className = cls
  return n
}
const glyph = (id) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  n.innerHTML = '<use href="#' + id + '"/>'
  return n
}
const json = async (path, opts) => {
  const r = await fetch(path, opts)
  const data = await r.json()
  if (data.error) throw Object.assign(Error(data.error), { status: r.status })
  if (!r.ok) throw Error('Cannot reach local builder')
  return data
}
function theme(light) {
  document.documentElement.classList.toggle('dark', !light)
  document.querySelector('meta[name=theme-color]').content = light ? '#f5f0e9' : '#102433'
  $('theme').replaceChildren(glyph(light ? 'moon' : 'sun'))
  $('theme').ariaLabel = light ? 'Use dark theme' : 'Use light theme'
}
theme(!document.documentElement.classList.contains('dark'))
$('theme').onclick = () => {
  const light = document.documentElement.classList.contains('dark')
  theme(light)
  try {
    localStorage.setItem('normieTheme', light ? 'light' : 'dark')
  } catch {}
}
const homeTitle = 'Normie – Turn Websites into Editable Code'
const sections = ['create', 'working', 'complete', 'library', 'recent']
function view(...ids) {
  for (const s of sections) $(s).hidden = !ids.includes(s)
  document.querySelector('main').prepend($(ids[0]))
  document.title = {
    create: homeTitle,
    working: 'Building your project · Normie',
    complete: 'Project preview · Normie',
    library: 'Downloads · Normie',
  }[ids[0]]
  const lib = ids.includes('library')
  $(lib ? 'newTab' : 'historyTab').removeAttribute('aria-current')
  $(lib ? 'historyTab' : 'newTab').setAttribute('aria-current', 'page')
}
function title(item) {
  return item.host || item.file.replace(/-\d{12,}\.zip$/, '').replaceAll('-', ' ')
}
function link(a, item) {
  a.href = '/downloads/' + encodeURIComponent(item.file)
  a.download = item.file
  a.setAttribute('aria-label', 'Download ' + item.file)
}
let records = []
function rows(lib = false) {
  $('recentTitle').hidden = lib
  const query = lib ? $('query').value.trim().toLowerCase() : ''
  const filtered = records.filter((r) => (title(r) + ' ' + r.file).toLowerCase().includes(query))
  $('empty').hidden = filtered.length > 0
  $('empty').textContent = records.length
    ? 'No matching downloads.'
    : 'Your completed projects will appear here.'
  $('list').replaceChildren()
  for (const item of filtered.slice(0, lib ? undefined : 3)) {
    const row = el('div', null, 'entry'),
      a = el('a'),
      label = el('span', null, 'label'),
      icon = el('span', null, 'mini'),
      dl = el('a', null, 'mini')
    const file = encodeURIComponent(item.file)
    a.href = '/result?file=' + file
    icon.append(glyph('folder'))
    const q = item.quality
    label.append(
      el('strong', title(item)),
      el('small', item.pages ? item.pages + ' page' + (item.pages === 1 ? '' : 's') : '', 'pages'),
      el(
        'small',
        q ? (q.review ? 'Review' : 'Checked') : 'Saved',
        'score ' + (q ? (q.review ? 'review' : 'checked') : ''),
      ),
      el('small', date.format(item.created), 'stamp'),
    )
    a.append(icon, label)
    a.title = item.file
    const actions = el('div', null, 'entryActions')
    const preview = el('a', 'Preview')
    preview.href = a.href + '&preview=1'
    preview.title = 'Preview ' + title(item)
    actions.append(preview)
    if (item.mode === 'interactive') {
      const edit = el('a', 'Edit', 'editDesign')
      edit.href = '/studio?clone=' + file + '&edit=1'
      edit.title = 'Edit ' + title(item)
      actions.append(edit)
    }
    link(dl, item)
    dl.append(glyph('down'))
    row.append(a, el('span', size(item.bytes)), actions, dl)
    $('list').append(row)
  }
}
$('query').oninput = () => rows(true)
function reveal(item, fresh = false) {
  view('complete')
  window.scrollTo(0, 0)
  qualityPanel(item)
  $('domain').textContent = title(item)
  $('contents').replaceChildren(
    ...['pages/', 'components/', 'public/', 'package.json', 'TOUR.md'].map((v) => el('span', v)),
  )
  if (item.quality) $('contents').append(el('span', 'quality.json'))
  link($('get'), item)
  link($('fastDownload'), item)
  $('useClone').href = '/studio?clone=' + encodeURIComponent(item.file)
  $('editDesign').href = $('useClone').href + '&edit=1'
  $('editDesign').hidden = $('useClone').hidden = item.mode !== 'interactive'
  startStudio(item, fresh)
  $('filename').replaceChildren(document.createTextNode(item.file + ' '), el('b', '· ' + size(item.bytes)))
  const facts = []
  if (item.pages)
    facts.push(
      item.pages + ' page' + (item.pages === 1 ? '' : 's'),
      item.components + ' components',
      item.assets + ' resources',
      clock(item.duration) + ' elapsed',
    )
  else facts.push('Saved ' + date.format(item.created))
  $('facts').replaceChildren(...facts.map((f) => el('span', f)))
  $('warnings').hidden = !item.issues?.length
  if (item.issues?.length) {
    $('warnings').querySelector('summary').textContent = 'Capture notes (' + item.issues.length + ')'
    $('warnings')
      .querySelector('ul')
      .replaceChildren(...item.issues.map((s) => el('li', s)))
  }
  const media = item.mediaOrigins?.length
  $('useMedia').hidden = !media
  $('mediaSwitch').checked = false
  $('devCmd').textContent = 'npm run dev'
  $('mediaHelp').hidden = !media
  if (media)
    $('mediaHelp').textContent =
      'Online mode loads images and video from ' +
      item.mediaOrigins.join(', ') +
      '. Only enable it for sites you trust.'
  $('paths').textContent =
    item.mode === 'interactive'
      ? 'Open 127.0.0.1:3000 for playback. Open /snapshot for the editable version. External services may be unavailable.'
      : item.mode === 'static'
        ? 'Open 127.0.0.1:3000 to view your project.'
        : 'See TOUR.md in the project for details.'
}
$('copyCmd').onclick = async () => {
  const button = $('copyCmd'),
    label = button.querySelector('span')
  try {
    await navigator.clipboard.writeText('npm install\n' + $('devCmd').textContent)
    label.textContent = 'Copied'
    button.querySelector('use').setAttribute('href', '#check')
  } catch {
    label.textContent = 'Select the commands below'
  }
  setTimeout(() => {
    label.textContent = 'Copy commands'
    button.querySelector('use').setAttribute('href', '#copy')
  }, 2300)
}
const stages = [
  'Open website',
  'Read layouts',
  'Collect assets',
  'Record motion',
  'Write components',
  'Build and verify',
  'Compare and repair',
  'Prepare download',
]
function update(job) {
  const s = job.status,
    step = /Packing/.test(s)
      ? 7
      : /Comparing|Checking motion|Repairing/.test(s)
        ? 6
        : /Verifying|Retrying/.test(s)
          ? 5
          : /Writing/.test(s)
            ? 4
            : /Recording/.test(s)
              ? 3
              : /assets|media|resources|touch/.test(s)
                ? 2
                : /Reading/.test(s)
                  ? 1
                  : 0
  $('progress').style.width = ((step + 1) / stages.length) * 100 + '%'
  $('steps').replaceChildren(
    ...stages.map((t, k) => el('li', t, k < step ? 'done' : k === step ? 'now' : '')),
  )
  $('runningHost').textContent = job.host
  $('clock').textContent = clock(Math.max(0, Date.now() - job.started))
  $('zipname').textContent = job.host + '.zip'
  $('status').textContent =
    (job.page ? 'Page ' + job.page + (job.total > 1 ? ' of ' + job.total : '') + ' · ' : '') + s
}
async function follow(j) {
  view('working')
  sessionStorage.setItem('activeBuild', j.id)
  history.replaceState(null, '', '/start?job=' + encodeURIComponent(j.id))
  while (!j.file) {
    update(j)
    await new Promise((r) => setTimeout(r, 950))
    j = await json('/local/status?id=' + encodeURIComponent(j.id))
  }
  records = await json('/local/history')
  history.replaceState(null, '', '/result?file=' + encodeURIComponent(j.file))
  sessionStorage.removeItem('activeBuild')
  reveal(
    records.find((x) => x.file === j.file),
    true,
  )
}
function fail(err) {
  sessionStorage.removeItem('activeBuild')
  view('create', 'recent')
  rows()
  $('error').hidden = false
  $('error').textContent = err.message
}
form.onsubmit = async (e) => {
  e.preventDefault()
  const b = form.querySelector('button')
  if (b.disabled) return
  $('error').hidden = true
  b.disabled = true
  try {
    let url = form.elements.url.value.trim()
    if (!url) throw Error('Enter a website address.')
    if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url
    if (!URL.canParse(url)) throw Error('Enter a valid website address.')
    const u = new URL(url)
    if (
      !['https:', 'http:'].includes(u.protocol) ||
      !u.hostname.includes('.') ||
      u.username ||
      u.password ||
      u.port
    )
      throw Error('Enter a public website address.')
    const data = new URLSearchParams(new FormData(form))
    data.set('url', u.href)
    await follow(await json('/local/build?' + data, { method: 'POST', headers: { 'X-Local': '1' } }))
  } catch (err) {
    fail(err)
  } finally {
    b.disabled = false
  }
}
function hint() {
  const scope = form.elements.pages.value === '5' ? 'Includes linked pages from the same site. ' : ''
  $('hint').textContent =
    scope +
    (form.elements.mode.value === 'interactive'
      ? 'Only copy sites you have permission to use.'
      : 'Export the layout without the original scripts.')
}
document.querySelector('.studioLink').addEventListener('click', () => {
  const reference = form.elements.url.value.trim()
  if (reference) sessionStorage.setItem('normieReference', reference)
})
form.onchange = hint
hint()
$('guideBtn').onclick = () => $('guide').showModal()
$('gotIt').onclick = $('closeGuide').onclick = () => $('guide').close()
$('searchBtn').onclick = () => {
  if (location.pathname === '/dashboard') $('query').focus()
  else location.assign('/dashboard?search=1')
}
$('mediaSwitch').onchange = () => {
  $('devCmd').textContent = $('mediaSwitch').checked ? 'npm run dev:media' : 'npm run dev'
}

async function init() {
  form.elements.url.value = params.get('url') || ''
  records = await json('/local/history')
  if (location.pathname === '/dashboard') {
    view('library', 'recent')
    rows(true)
    if (params.has('search')) $('query').focus()
    return
  }
  if (params.has('file')) {
    const item = records.find((i) => i.file === params.get('file'))
    if (item) return reveal(item)
    throw Error('This download is no longer available.')
  }
  if (params.has('job')) return follow(await json('/local/status?id=' + encodeURIComponent(params.get('job'))))
  const previous = sessionStorage.getItem('activeBuild')
  if (previous && !params.has('url') && !document.referrer.endsWith('/result')) {
    sessionStorage.removeItem('activeBuild')
    const item = records.find((r) => r.id === previous)
    if (item) {
      history.replaceState(null, '', '/result?file=' + encodeURIComponent(item.file))
      return reveal(item)
    }
  }
  view('create', 'recent')
  rows()
  if (params.has('url')) form.elements.url.focus()
}
init().catch(fail)

function qualityPanel(item) {
  const q = item.quality,
    box = $('quality')
  box.replaceChildren()
  box.hidden = !q
  document.querySelector('.ready .title').textContent = q?.review ? 'Review your build' : 'Project ready'
  document.querySelector('.ready .tick').classList.toggle('attention', !!q?.review)
  document
    .querySelector('.ready .tick')
    .replaceChildren(q?.review ? document.createTextNode('!') : glyph('check'))
  if (!q) return
  const percent = (n) => (n == null ? '—' : n.toFixed(1) + '%')
  const header = el('div', null, 'qhead')
  header.append(
    el('strong', 'Quality report'),
    el('span', q.review ? 'Review suggested' : 'Checks passed', q.review ? 'notice' : 'pass'),
  )
  const grid = el('div', null, 'qgrid')
  for (const [name, value] of [
    ['Production build', q.build === 'passed' ? 'Passed' : 'Failed'],
    ['Layout match', percent(q.layout)],
    ['Motion frames', percent(q.motion)],
    ['Missing paths', String(q.missing.length)],
  ]) {
    const cell = el('div')
    cell.append(el('span', name), el('strong', value))
    grid.append(cell)
  }
  box.append(header, grid)
  const info = el(
    'p',
    q.frames.length +
      ' views sampled · ' +
      q.attempts +
      ' build attempt' +
      (q.attempts === 1 ? '' : 's') +
      ' · ' +
      q.repairs.length +
      ' automatic fixes' +
      (q.webgl ? ' · WebGL sampled' : q.canvas ? ' · Canvas sampled' : ''),
    'qinfo',
  )
  box.append(info)
  const details = (title, rows) => {
    if (!rows.length) return
    const d = el('details'),
      list = el('ul')
    d.append(el('summary', title + ' (' + rows.length + ')'), list)
    list.append(...rows.map((v) => el('li', v)))
    box.append(d)
  }
  details('Issues to review', [
    ...q.errors,
    ...q.missing.map((path) =>
      q.alsoMissingOnSource?.includes(path) ? path + ' (also returned 404 on the original site)' : path,
    ),
    ...q.warnings,
  ])
  details('Automatic fixes', q.repairs)
  details('External hosts blocked during preview', q.external)
  if (!q.frames.length) return
  const fold = el('details', null, 'qview')
  const worst = q.frames.reduce((r, f) => (f.similarity < r.similarity ? f : r))
  const pick = el('select')
  pick.setAttribute('aria-label', 'Comparison view')
  const labels = {
    idle: 'At rest',
    entered: 'After Enter',
    hover: 'Hover',
    wheel: 'First scroll',
    middle: 'Midpage',
    end: 'Near end',
  }
  for (const frame of q.frames) {
    const label = frame.name.split('-').pop()
    const opt = el(
      'option',
      'Page ' + frame.group + ' · ' + (labels[label] || label + ' px') + ' · ' + percent(frame.similarity),
    )
    opt.value = frame.name
    opt.selected = frame === worst
    pick.append(opt)
  }
  const views = el('div', null, 'qimages')
  const change = () => {
    if (!fold.open) return
    views.replaceChildren()
    for (const [name, prefix, suffix] of [
      ['Original', 'reference', ''],
      ['Local build', 'quality', ''],
      ['Difference', 'quality', '-diff'],
    ]) {
      const link = el('a'),
        img = el('img')
      img.src =
        '/local/frame?' +
        new URLSearchParams({ file: item.file, image: prefix + '-' + pick.value + suffix + '.png' })
      img.alt = name + ' · ' + pick.selectedOptions[0].textContent
      link.href = img.src
      link.target = '_blank'
      link.rel = 'noopener'
      link.append(img, el('span', name + ' ↗'))
      views.append(link)
    }
  }
  pick.onchange = change
  fold.ontoggle = change
  fold.append(
    el('summary', 'Compare screenshots · lowest match ' + percent(worst.similarity)),
    pick,
    views,
    el(
      'p',
      'Layout covers the first screen at 390, 1024 and 1440 px. Motion samples desktop interactions and scroll positions. Percentages average matching pixels per view, allowing 16 levels of color variation per channel. Red shows larger changes. Video timing, banners and 3D rendering can affect the score. A frame below 95% triggers review.',
      'qinfo',
    ),
  )
  box.append(fold)
}
