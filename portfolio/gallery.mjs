import { templates, preset, editions } from './model.mjs'
import { renderPage } from './render.mjs'
import { animate, animateEdition } from './motion.mjs'
import { mountClone } from './clone-view.mjs'
import { templateCover, sampleFields } from './template-cover.mjs'

const $ = (id) => document.getElementById(id)
const builtins = templates.map(([name, description], index) => ({
  name,
  description,
  index,
  kind: 'builtin',
}))
const key = (item) => (item.id ? 'library-' + item.id : String(item.index))

function message(text = '', error = false) {
  const box = $('galleryMessage')
  box.hidden = !text
  box.classList.toggle('error', error)
  box.textContent = text
}

function presetPreview(index, host) {
  const frame = document.createElement('iframe')
  const project = { fields: sampleFields(index), theme: preset(index) }
  frame.title = 'Template preview'
  let stop
  frame.onload = () => {
    const doc = frame.contentDocument
    if (!doc?.body || !frame.isConnected) return
    doc.addEventListener('click', (event) => {
      const link = event.target.closest('a')
      if (link && !link.getAttribute('href')?.startsWith('#')) event.preventDefault()
    })
    stop = project.theme.edition ? animateEdition(doc) : animate(doc)
  }
  // Only built-in markup with fictional data goes into this frame. Mirror
  // the editor's CSP so trusted parent code can animate its WebGL canvas.
  frame.srcdoc = renderPage(project).replace(
    '<head>',
    `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`,
  )
  host.replaceChildren(frame)
  return () => {
    stop?.()
    frame.remove()
  }
}

function importedPreview(host, { view, theme, sample }, warn, select) {
  const container = document.createElement('div')
  host.replaceChildren(container)
  const player = mountClone(container, view, { warn, select })
  const project = { ...(sample || { fields: sampleFields(0) }), theme }
  const paint = () => player.paint(project, !!select)
  paint()
  return {
    paint,
    focus: player.focus,
    destroy() {
      player.destroy()
      container.remove()
    },
  }
}

export function createGallery({ api, labels, choose, editBuild, importURL }) {
  const dialog = $('gallery')
  const panel = $('galleryPanel')
  const pick = $('template')
  const tabs = [...$('galleryTabs').children]
  const statuses = [...$('mappingStatus').children]
  const fieldLabels = {
    ...labels,
    portrait: 'Portrait',
    photo1: 'Project 1 image',
    photo2: 'Project 2 image',
  }
  for (const n of [1, 2]) {
    fieldLabels['title' + n] = 'Project ' + n + ' title'
    fieldLabels['body' + n] = 'Project ' + n + ' description'
    fieldLabels['link' + n] = 'Project ' + n + ' URL'
  }
  let user, current, detail, dispose, stopSample, sampleItem, lastButton, managing
  let items = [],
    builds = [],
    filter = 'all',
    assignment = 'all',
    dirty = false,
    saving = false,
    loading = 0,
    failed = false
  const covers = new Map()
  const selectors = new Map()
  function buildCard(build) {
    const card = document.createElement('article')
    const title = document.createElement('strong')
    title.textContent = build.host || build.file
    title.title = build.file
    const date = document.createElement('small')
    date.textContent = new Date(build.created || build.started).toLocaleString()
    const actions = document.createElement('div')
    const preview = document.createElement('a')
    preview.href = '/result?' + new URLSearchParams({ file: build.file, preview: '1' })
    preview.target = '_blank'
    preview.rel = 'noopener'
    preview.textContent = 'Preview'
    preview.setAttribute('aria-label', 'Preview ' + title.textContent + ' (new tab)')
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.textContent = 'Edit build'
    edit.disabled = $('browseTemplates').disabled
    edit.onclick = () => {
      if ($('browseTemplates').disabled || !close()) return
      editBuild(build.file)
    }
    actions.append(preview, edit)
    card.append(title, date, actions)
    return card
  }
  function render() {
    const query = $('gallerySearch').value.toLowerCase().trim()
    const available = user.capturedOnly
      ? []
      : builtins.filter((item) => editions.includes(item.index) === !!user.curatedOnly)
    const matches = [...items, ...available].filter(
      (item) =>
        (filter === 'all' ? item.kind !== 'draft' : filter === item.kind) &&
        (item.name + ' ' + item.description).toLowerCase().includes(query),
    )
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.filter === filter))
    const cards = matches.map((item) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('aria-label', 'Preview ' + item.name)
      const cover = document.createElement('span')
      cover.className = 'cover'
      cover.setAttribute('aria-hidden', 'true')
      if (item.id) {
        const image = document.createElement('img')
        image.loading = 'lazy'
        image.alt = ''
        image.src = '/studio/template-cover/' + item.id
        image.onerror = () => {
          cover.textContent = 'Preview unavailable'
        }
        cover.append(image)
      } else {
        if (!covers.has(item.index)) covers.set(item.index, templateCover(item.index))
        cover.append(covers.get(item.index))
      }
      const title = document.createElement('strong')
      title.textContent = item.name
      const info = document.createElement('small')
      info.textContent = item.kind === 'draft' ? 'Draft · ' + item.host : item.description
      button.append(cover, title, info)
      button.onclick = () => {
        lastButton = button
        openDetail(item)
      }
      return button
    })
    const showingBuilds = filter === 'saved'
    panel.classList.toggle('curated', !!user.curatedOnly && !showingBuilds)
    $('gallerySearch').hidden = !!user.curatedOnly && !showingBuilds && items.length <= 6 && !query
    $('gallerySearch').placeholder = showingBuilds ? 'Search saved builds' : 'Search templates'
    $('galleryTabs').querySelector('[data-filter=shared]').hidden =
      !!user.capturedOnly || (!!user.curatedOnly && !items.some((item) => item.published))
    const visible = showingBuilds
      ? builds
          .filter((build) => [build.host, build.file].some((value) => value?.toLowerCase().includes(query)))
          .map(buildCard)
      : cards
    const galleryFailed = failed && !showingBuilds
    $('galleryList').replaceChildren(...visible)
    $('galleryEmpty').hidden = !!visible.length && !galleryFailed
    $('galleryEmpty').classList.toggle('error', galleryFailed)
    $('galleryEmpty').textContent = galleryFailed
      ? 'Could not load imported templates.'
      : query
        ? showingBuilds
          ? 'No matching saved builds.'
          : 'No matching templates.'
        : showingBuilds
          ? 'No interactive builds saved on this computer.'
          : filter === 'draft'
            ? 'Your template drafts will appear here.'
            : user.capturedOnly
              ? 'No captured templates installed. Ask the curator to install or import a design.'
              : 'No imported designs yet.'
    $('galleryRetry').hidden = !galleryFailed
  }
  async function refresh() {
    const ticket = ++loading
    try {
      const data = await api('templates')
      if (ticket !== loading) return
      items = data.items
        .filter((item) => item.published || managing)
        .map((item) => ({
          ...item,
          description: item.host,
          kind: item.published ? 'shared' : 'draft',
        }))
      failed = false
      const selected = pick.value
      for (const option of [...pick.options]) if (option.value.startsWith('library-')) option.remove()
      for (const item of items)
        if (item.published) pick.add(new Option(item.name + ' · ' + item.host, key(item)))
      pick.value = selected
      if (selected !== pick.value) pick.dispatchEvent(new Event('input'))
    } catch {
      if (ticket !== loading) return
      failed = true
    }
    render()
  }
  for (const tab of tabs)
    tab.onclick = () => {
      filter = tab.dataset.filter
      $('gallerySearch').value = ''
      render()
    }
  $('gallerySearch').oninput = render
  $('galleryRetry').onclick = refresh
  function leave() {
    if (saving || (dirty && !confirm('Discard unsaved template changes?'))) return false
    dirty = false
    current = detail = null
    selectors.clear()
    dispose?.()
    dispose = null
    $('detailFrame').replaceChildren()
    $('mappingList').replaceChildren()
    message()
    return true
  }
  function show(mode, title) {
    if (!dialog.open) dialog.showModal()
    $('galleryTitle').textContent = title
    $('galleryBack').hidden = mode === 'list'
    $('useDesign').hidden = true
    $('templateDetail').hidden = mode !== 'detail'
    $('galleryImport').hidden = mode !== 'import'
    $('mappingTools').hidden = true
    if (mode === 'list') $('galleryContent').prepend(panel)
    panel.hidden = mode !== 'list' && panel.parentElement === $('galleryContent')
    message()
  }
  function browse() {
    if (!leave()) return
    show('list', 'Template library')
    if (lastButton?.isConnected) lastButton.focus()
    else if (!$('gallerySearch').hidden) $('gallerySearch').focus()
    else $('galleryList').querySelector('button')?.focus()
    refresh()
  }
  function close() {
    if (!leave()) return
    panel.hidden = false
    $('galleryDock').append(panel)
    dialog.close()
    return true
  }
  dialog.oncancel = (event) => {
    event.preventDefault()
    close()
  }
  $('galleryBack').onclick = browse
  $('closeGallery').onclick = close
  $('openTemplates').onclick = $('browseTemplates').onclick = () => {
    filter = 'all'
    $('gallerySearch').value = ''
    render()
    browse()
  }

  function openImport() {
    if (!leave()) return
    show('import', 'Template library')
    if ($('reference').value) $('galleryURL').value = $('reference').value.trim()
    $('galleryURL').focus()
  }
  $('galleryAdd').onclick = $('importTemplate').onclick = openImport
  $('galleryImport').onsubmit = (event) => {
    event.preventDefault()
    let url = $('galleryURL').value.trim()
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url
    if (!URL.canParse(url) || !new URL(url).hostname.includes('.'))
      return message('Enter a public portfolio URL.', true)
    const libraryName = $('galleryName').value.trim()
    if (!libraryName) return message('Enter a template name.', true)
    message('Starting capture…')
    importURL({ libraryName, url, provider: user.ai })
  }
  function previewMapping() {
    if (!detail.player) {
      detail.player = importedPreview(
        $('detailFrame'),
        detail,
        (text) => message(text, true),
        detail.options ? pickField : undefined,
      )
      dispose = detail.player.destroy
    } else detail.player.paint()
  }
  function filterFields(status = assignment) {
    assignment = status
    const query = $('mappingSearch').value.toLowerCase().trim()
    const counts = { all: 0, linked: 0, cleared: 0, original: 0 }
    for (const control of selectors.values()) {
      const row = control.parentElement
      const kind = !control.value ? 'original' : control.value === 'omit' ? 'cleared' : 'linked'
      const text = row.firstChild.textContent + ' ' + (control.selectedOptions[0]?.textContent || '')
      const match = text.toLowerCase().includes(query)
      if (match) {
        counts.all++
        counts[kind]++
      }
      row.hidden = !match || (assignment !== 'all' && assignment !== kind)
    }
    for (const button of statuses) {
      button.setAttribute('aria-pressed', String(button.dataset.status === assignment))
      button.firstElementChild.textContent = counts[button.dataset.status]
    }
    $('mappingEmpty').hidden = counts[assignment] > 0
  }
  function showFields(status) {
    filterFields(status)
    const list = $('mappingList')
    if (list.getBoundingClientRect().top < $('mappingSearch').getBoundingClientRect().bottom)
      list.scrollIntoView({ block: 'start' })
  }
  for (const button of statuses) button.onclick = () => showFields(button.dataset.status)
  $('mappingSearch').oninput = () => showFields('all')
  function pickField(slot) {
    const control = selectors.get(slot?.id)
    if (!control) return
    $('mappingSearch').value = ''
    filterFields('all')
    control.focus({ preventScroll: true })
    control.scrollIntoView({ block: 'nearest' })
  }
  function markDirty() {
    dirty = true
    $('useDesign').disabled = true
    message('Review your changes and save to apply them.')
  }
  $('curatedName').oninput = markDirty
  function configure() {
    $('mappingTools').hidden = false
    $('mappingTools').scrollTop = 0
    $('curatedName').value = current.name
    $('mappingSearch').value = ''
    $('saveTemplate').textContent = current.published ? 'Unlist' : 'Save draft'
    $('listTemplate').textContent = current.published ? 'Save changes' : 'List template'
    const rows = []
    for (const slot of detail.view.slots) {
      const fields = detail.options[slot.id]
      if (!fields?.length) continue
      const row = document.createElement('label')
      const original = document.createElement('span')
      original.title = original.textContent =
        slot.text || [slot.section, slot.kind, slot.id].filter(Boolean).join(' · ')
      const select = document.createElement('select')
      selectors.set(slot.id, select)
      select.onfocus = () => detail.player.focus(slot.id)
      select.add(new Option('Keep original', ''))
      if (slot.kind !== 'image') select.add(new Option('Clear text', 'omit'))
      for (const field of fields) select.add(new Option(fieldLabels[field] || field, field))
      select.value = slot.omit ? 'omit' : slot.field
      select.onchange = () => {
        slot.omit = select.value === 'omit'
        slot.field = slot.omit ? '' : select.value
        markDirty()
        previewMapping()
        filterFields()
      }
      row.append(original, select)
      rows.push(row)
    }
    $('mappingList').replaceChildren(...rows)
    filterFields('all')
  }
  async function openDetail(item) {
    if (!leave()) return
    current = item
    show('detail', item.name)
    $('galleryBack').focus()
    if (item.id) {
      message('Opening interactive preview…')
      try {
        const result = await api('template-preview', { id: item.id, version: item.version })
        if (current !== item) return
        detail = result
        if (user.capturedOnly && !managing) detail.options = undefined
        message(detail.review ? 'This capture has playback warnings. Check the animations and links.' : '')
        previewMapping()
        if (detail.options) configure()
      } catch (err) {
        if (current === item) {
          message(err.message, true)
          if (err.status === 404 && user.canManageTemplates) {
            const remove = document.createElement('button')
            remove.textContent = 'Delete unavailable template'
            remove.onclick = () => save(false, true)
            $('detailFrame').replaceChildren(remove)
          }
        }
        return
      }
    } else dispose = presetPreview(item.index, $('detailFrame'))
    $('useDesign').hidden = item.kind === 'draft'
    $('useDesign').textContent = item.textOnly ? 'Edit text · 1 credit' : 'Use template'
    $('useDesign').disabled = !user.remaining
    if (!user.remaining && item.kind !== 'draft')
      message('You can preview designs. All 10 credits have been used this month.')
  }
  $('useDesign').onclick = () => {
    if (!current || dirty || saving) return
    const item = current
    close()
    choose(key(item), item)
  }
  async function save(published, remove = false) {
    if (saving || !current?.id || !user.canManageTemplates || (!remove && !detail?.options)) return
    if (
      remove &&
      !confirm('Delete this library template? Portfolios already created from it will keep working.')
    )
      return
    const plan = { bindings: {}, omit: [] }
    for (const slot of detail?.view.slots || []) {
      if (slot.field) plan.bindings[slot.id] = slot.field
      if (slot.omit) plan.omit.push(slot.id)
    }
    const { id, version } = current
    const name = $('curatedName').value.trim()
    saving = true
    const controls = [...$('mappingTools').querySelectorAll('button,input,select')]
    for (const control of controls) control.disabled = true
    try {
      await api('template-edit', { id, version, name, published, plan, remove })
      dirty = false
      items = items.filter((item) => item.id !== id)
      filter = published ? (user.capturedOnly ? 'all' : 'shared') : remove ? 'all' : 'draft'
      $('gallerySearch').value = ''
      render()
    } catch (err) {
      message(err.message, true)
      return
    } finally {
      saving = false
      for (const control of controls) control.disabled = false
    }
    browse()
    message(
      remove
        ? 'Template deleted.'
        : published
          ? 'Template listed in the library.'
          : 'Draft saved. Only the curator can see it.',
    )
  }
  $('saveTemplate').onclick = () => save(false)
  $('listTemplate').onclick = () => save(true)
  $('deleteTemplate').onclick = () => save(false, true)
  function clearSample() {
    sampleItem = null
    stopSample?.()
    stopSample = null
    $('samplePlayback').hidden = true
  }
  async function sample(item) {
    clearSample()
    sampleItem = item
    const host = $('samplePlayback')
    host.hidden = false
    host.textContent = 'Opening template…'
    try {
      const response = await api('template-preview', { id: item.id, version: item.version })
      if (sampleItem !== item) return
      stopSample = importedPreview(host, response, (text) => {
        if (sampleItem === item) host.title = text
      }).destroy
    } catch (err) {
      if (sampleItem === item) host.textContent = err.message
    }
  }
  return {
    init(me) {
      user = me
      managing =
        user.canManageTemplates && (!user.curatedOnly || new URLSearchParams(location.search).has('manage'))
      $('galleryTabs').querySelector('[data-filter=builtin]').hidden = !!user.curatedOnly
      if (user.curatedOnly)
        $('galleryTabs').querySelector('[data-filter=all]').textContent = 'Portfolio templates'
      $('galleryDock').append(panel)
      $('galleryTabs').querySelector('[data-filter=draft]').hidden = !managing
      $('galleryTabs').querySelector('[data-filter=saved]').hidden = user.hosted
      $('galleryAdd').hidden = $('importTemplate').hidden = !managing
      $('galleryProvider').textContent = user.ai
        ? 'Page labels go to ' +
          (user.ai === 'openai' ? 'OpenAI' : 'your local model') +
          '. This creates a private draft and uses no portfolio credits.'
        : 'Connect an AI provider to import templates.'
      if (user.capturedOnly) {
        $('galleryImport').querySelector('p').textContent =
          'Normie captures the page and its assets. Choose which text becomes fillable, then review the preview.'
        $('buildTemplate').textContent = 'Capture with Normie'
        $('galleryProvider').textContent = 'Manual field assignment. No AI or portfolio credits needed.'
        $('mappingTools').querySelector('p').textContent =
          'Assign each label to a text field. The captured media stays in place.'
      }
      render()
      refresh()
    },
    setBuilds(records) {
      builds = records
      if (filter === 'saved') render()
    },
    selected: () => items.find((item) => item.published && key(item) === pick.value),
    sample,
    clearSample,
    progress(text) {
      if (dialog.open) message(text)
    },
    error(err) {
      if (dialog.open) message(err.message, true)
    },
    busy(value) {
      $('openTemplates').disabled = value
      $('browseTemplates').disabled = $('importTemplate').disabled = value
      for (const edit of $('galleryList').querySelectorAll('article button')) edit.disabled = value
      $('buildTemplate').disabled = value || (!user?.ai && !user?.capturedOnly)
      $('galleryURL').disabled = $('galleryName').disabled = value
      $('galleryAdd').disabled = value
      $('galleryBack').disabled = value
    },
    async created(id) {
      $('galleryImport').reset()
      filter = 'draft'
      $('gallerySearch').value = ''
      await refresh()
      const item = items.find((item) => item.id === id)
      if (item) await openDetail(item)
      else browse()
    },
  }
}
