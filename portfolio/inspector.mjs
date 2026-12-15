import { blockTypes, kinds, layerKey, safeDestination, styles, validStyle } from './layers.mjs'
import { checkImages } from './model.mjs'
import { imageData } from './files.mjs'
import { pairSlider } from './sliders.mjs'

const $ = (id) => document.getElementById(id)
const titles = {
  group: 'Group',
  section: 'Section',
  text: 'Text',
  link: 'Link',
  image: 'Image',
  video: 'Video',
  embed: 'Embed',
  canvas: 'Canvas',
}
const flags = ['controls', 'muted', 'loop', 'autoplay']
const isLayout = (node) => ['section', 'group'].includes(node.kind)
const isMedia = (node) => node.tag === 'svg' || ['image', 'video', 'embed', 'canvas'].includes(node.kind)
const labelFor = (node) =>
  node.kind === 'image' || node.tag === 'svg'
    ? node.tag === 'svg'
      ? 'Illustration'
      : node.tag === 'img'
        ? 'Image'
        : 'Background'
    : titles[node.kind]
const paths = {
  section: 'M3 4H21V20H3ZM3 10H21M10 10V20',
  group: 'M3 4H21V20H3ZM9 4V20',
  text: 'M4 7V4H20V7M12 4V20M8 20H16',
  link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  image: 'M3 4H21V20H3ZM3 16L9 10L14 15L17 12L21 16M16 8H16.1',
  video: 'M3 5H16V19H3ZM16 10L21 7V17L16 14',
  embed: 'M8 6L2 12L8 18M16 6L22 12L16 18M14 4L10 20',
  canvas: 'M3 7L12 2L21 7V17L12 22L3 17ZM3 7L12 12L21 7M12 12V22',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  off: 'M3 3L21 21M2 12Q4 9 6 8M9 5Q17 3 22 12L19 16M2 12Q8 21 16 18M9 9Q7 16 15 15',
  down: 'M6 9L12 15L18 9',
  right: 'M9 6L15 12L9 18',
}
function icon(name) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  node.setAttribute('viewBox', '0 0 24 24')
  node.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(node.namespaceURI, 'path')
  path.setAttribute('d', paths[name])
  node.append(path)
  return node
}
function button(label, action) {
  const el = document.createElement('button')
  el.type = 'button'
  el.title = label
  el.setAttribute('aria-label', label)
  el.onclick = action
  return el
}
function updateInput(el, value) {
  if (el.value !== value && (document.activeElement !== el || el.type === 'color')) el.value = value
}
function put(map, id, item) {
  const copy = { ...item }
  for (const key of Object.keys(copy)) if (copy[key] === undefined) delete copy[key]
  if (copy.style && !Object.keys(copy.style).length) delete copy.style
  if (Object.keys(copy).length) map[id] = copy
  else delete map[id]
}
async function uploadVideo(file, generation) {
  if (!['video/mp4', 'video/webm'].includes(file.type) || !file.size || file.size > 20 * 1024 * 1024)
    throw Error('Choose an MP4 or WebM video up to 20 MB.')
  const test = document.createElement('video')
  const url = URL.createObjectURL(file)
  let timer
  try {
    await new Promise((resolve, reject) => {
      const fail = () => reject(Error('This browser could not play the video. Try an H.264 MP4 or a WebM.'))
      timer = setTimeout(fail, 10000)
      test.preload = 'metadata'
      test.onloadedmetadata = () => (test.videoWidth > 0 ? resolve() : fail())
      test.onerror = fail
      test.src = url
    })
  } finally {
    clearTimeout(timer)
    URL.revokeObjectURL(url)
  }
  const response = await fetch('/studio/api/video?generation=' + encodeURIComponent(generation), {
    method: 'POST',
    headers: { 'X-Studio': '1', 'Content-Type': file.type },
    body: file,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !/^[a-f0-9]{32}$/.test(data.id))
    throw Error(data.error || 'Video upload failed. Try a smaller MP4 or WebM.')
  return data.id
}

// The preview is untrusted. Take bounded descriptions only and build all
// controls in the Studio document, never from a captured selector or markup.
export function createInspector({
  controls,
  labels,
  getProject,
  record,
  changed,
  note,
  player,
  canEdit,
  open,
  pending,
  uploading,
}) {
  let slots = new Map(),
    nodes = new Map(),
    active = '',
    mode = 'layers',
    filter = 'all',
    pinned,
    clipboard,
    follow = '',
    treeFrame
  const collapsed = new Set()
  const layer = (id = active) => getProject().layers?.[id] || {}
  const changedLayer = (id) =>
    Object.keys(layer(id)).length ||
    Object.hasOwn(getProject().edits || {}, id) ||
    !!getProject().imageEdits?.[id]
  const hidden = (id) => layer(id).hidden === true
  const panel = $('layerInspector')
  const tree = $('layerTree')
  let localCopy = false,
    measurements = {}
  tree.onpointerover = (event) => {
    const row = event.target.closest('.layerRow')
    if (row && !row.contains(event.relatedTarget)) player()?.highlight(row.dataset.layer)
  }
  tree.onpointerleave = () => player()?.highlight('')
  const stylesUI = styleControls((key, value) => {
    const style = { ...layer().style }
    if (style[key] === value) return
    if (value === undefined) delete style[key]
    else style[key] = value
    patch({ style }, value === undefined ? undefined : 'style:' + active + ':' + key)
  })
  function commit(layers, field) {
    const project = getProject()
    checkImages(project.fields, project.imageEdits, layers)
    record(field)
    project.layers = layers
    changed()
  }
  function patch(changes, field, id = active) {
    if (!id || !canEdit()) return
    const next = { ...getProject().layers }
    put(next, id, { ...layer(id), ...changes })
    commit(next, field)
  }
  function restoreField() {
    if (pinned) {
      pinned.marker.replaceWith(pinned.label)
      pinned = null
    }
  }
  function pin(field) {
    const control = controls.get(field)
    if (control?.type === 'file' || !control) return
    const label = control.closest('label')
    const marker = document.createComment('profile field')
    label.replaceWith(marker)
    $('linkedField').append(label)
    pinned = { marker, label }
    return control
  }
  function show(next) {
    mode = next
    $('layerBrowser').hidden = mode !== 'layers'
    panel.hidden = mode !== 'inspect'
    $('profile').hidden = mode !== 'profile'
    $('profileTab').setAttribute('aria-pressed', String(mode === 'profile'))
    $('allLayers').setAttribute('aria-pressed', String(mode !== 'profile'))
    if (mode !== 'inspect') {
      restoreField()
      active = follow = ''
      measurements = {}
      player()?.focus('', false)
    }
    document.querySelector('.scroll').scrollTop = 0
    if (mode === 'layers') scheduleTree()
  }
  function profile(field) {
    show('profile')
    const control = controls.get(field)
    if (!control) return
    const details = control.closest('details')
    if (details) details.open = true
    control.focus({ preventScroll: true })
    control.scrollIntoView({ block: 'center' })
  }
  $('profileTab').onclick = () => profile()
  $('allLayers').onclick = $('backLayers').onclick = () => show('layers')
  const siblings = (node) =>
    [...nodes.values()]
      .filter((item) => item.parent === node.parent && item.canMove)
      .sort((a, b) => (layer(a.id).order ?? a.index) - (layer(b.id).order ?? b.index))
  function reorder(list, from, to) {
    if (!list[from] || !list[to] || from === to || !canEdit()) return
    list.splice(to, 0, ...list.splice(from, 1))
    const next = { ...getProject().layers }
    list.forEach((node, index) => put(next, node.id, { ...layer(node.id), order: index }))
    commit(next)
  }
  function move(direction) {
    const list = siblings(nodes.get(active))
    const index = list.findIndex((node) => node.id === active)
    reorder(list, index, index + direction)
    player()?.focus(active)
  }
  let dragged, dropRow
  function endDrag() {
    dragged = null
    dropRow?.removeAttribute('data-drop')
    dropRow = null
  }
  tree.ondragstart = (event) => {
    const source = nodes.get(event.target.closest('[data-layer]')?.dataset.layer)
    if (!source?.canMove || !canEdit()) return event.preventDefault()
    dragged = source
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', name(source))
  }
  tree.ondragover = (event) => {
    if (!dragged) return
    const row = event.target.closest('[data-layer]')
    const target = nodes.get(row?.dataset.layer)
    if (dropRow !== row) dropRow?.removeAttribute('data-drop')
    dropRow = null
    if (!target?.canMove || target.parent !== dragged.parent || target.id === dragged.id) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const box = row.getBoundingClientRect()
    row.dataset.drop = event.clientY < box.top + box.height / 2 ? 'before' : 'after'
    dropRow = row
  }
  tree.ondrop = (event) => {
    if (!dragged || !dropRow) return
    event.preventDefault()
    const list = siblings(dragged)
    const from = list.findIndex((item) => item.id === dragged.id)
    const target = list.findIndex((item) => item.id === dropRow.dataset.layer)
    const to = target + Number(dropRow.dataset.drop === 'after') - Number(from < target)
    endDrag()
    if (target >= 0) reorder(list, from, to)
  }
  tree.ondragend = endDrag
  $('moveEarlier').onclick = () => move(-1)
  $('moveLater').onclick = () => move(1)
  function remove(id) {
    if (!id || !canEdit()) return
    patch({ hidden: hidden(id) ? undefined : true }, undefined, id)
  }
  $('removeLayer').onclick = () => remove(active)
  $('restoreAll').onclick = () => {
    const next = { ...getProject().layers }
    for (const [id, entry] of Object.entries(next))
      if (entry.hidden) put(next, id, { ...entry, hidden: undefined })
    commit(next)
  }
  function name(node) {
    const p = getProject(),
      slot = slots.get(node.id)
    const value =
      p.edits?.[node.id] ?? layer(node.id).text ?? p.fields[slot?.managed || node.field || slot?.field]
    if (typeof value === 'string' && value.trim() && !value.startsWith('data:'))
      return value.trim().slice(0, 90)
    return node.caption || node.label || slot?.text || labelFor(node)
  }
  function describe(node) {
    const label = name(node),
      title = labelFor(node)
    return (label.startsWith(title) ? label : title + ' · ' + label).slice(0, 92)
  }
  function scheduleTree() {
    if (treeFrame || mode !== 'layers') return
    treeFrame = requestAnimationFrame(() => {
      treeFrame = null
      if (mode === 'layers') drawTree()
    })
  }
  function drawTree() {
    const query = $('layerSearch').value.toLowerCase().trim()
    const flat = query || filter !== 'all'
    const fragment = document.createDocumentFragment()
    const grouped = new Map()
    for (const item of nodes.values()) {
      if (!grouped.has(item.parent)) grouped.set(item.parent, [])
      grouped.get(item.parent).push(item)
    }
    let count = 0
    const seen = new Set()
    function branch(parent, depth) {
      if (depth > 48) return
      const children = grouped.get(parent) || []
      children.sort((a, b) => (layer(a.id).order ?? a.index) - (layer(b.id).order ?? b.index))
      for (const node of children) {
        const { id, kind, tag } = node
        if (seen.has(id)) continue
        seen.add(id)
        const label = name(node)
        const matches =
          (!query || [label, labelFor(node), kind, tag].join(' ').toLowerCase().includes(query)) &&
          (filter === 'all' ||
            (filter === 'layout' && isLayout(node)) ||
            (filter === 'media' && isMedia(node)) ||
            (filter === 'edited' && changedLayer(id)) ||
            (filter === 'hidden' && hidden(id)))
        if (matches) {
          count++
          const row = document.createElement('div')
          row.className = 'layerRow'
          row.dataset.layer = id
          row.style.paddingInlineStart = (flat ? 0 : Math.min(depth, 6) * 9) + 'px'
          const folded = collapsed.has(id)
          if (!flat && grouped.has(id)) {
            const toggle = button((folded ? 'Expand ' : 'Collapse ') + label, () => {
              if (folded) collapsed.delete(id)
              else collapsed.add(id)
              scheduleTree()
            })
            toggle.setAttribute('aria-expanded', String(!folded))
            toggle.append(icon(folded ? 'right' : 'down'))
            row.append(toggle)
          } else row.append(document.createElement('span'))
          const pick = button(describe(node), () => select(id, true))
          const text = document.createElement('span')
          text.textContent = label
          pick.className = 'layerPick'
          pick.draggable = !!node.canMove
          pick.append(icon(kind), text)
          if (changedLayer(id)) {
            const mark = document.createElement('small')
            mark.textContent = hidden(id) ? 'Removed' : layer(id).add ? 'New' : 'Edited'
            pick.append(mark)
          }
          const toggle = button((hidden(id) ? 'Restore ' : 'Remove ') + label, () => remove(id))
          toggle.append(icon(hidden(id) ? 'off' : 'eye'))
          row.classList.toggle('isRemoved', hidden(id))
          row.append(pick, toggle)
          fragment.append(row)
        }
        if (flat || !collapsed.has(id)) branch(id, depth + 1)
      }
    }
    branch('', 0)
    const top = tree.scrollTop
    tree.replaceChildren(fragment)
    tree.scrollTop = top
    $('layerCount').textContent = flat ? count + ' of ' + nodes.size : String(nodes.size)
    $('restoreAll').hidden = !Object.values(getProject().layers || {}).some((item) => item.hidden)
    $('noLayers').hidden = !!count
    $('noLayers').textContent = !nodes.size
      ? 'Reading the page…'
      : filter === 'hidden' && !query
        ? 'No removed layers.'
        : 'No matches. Try a different filter or search.'
  }
  $('layerSearch').oninput = scheduleTree
  function setFilter(value) {
    filter = value
    for (const el of document.querySelectorAll('[data-filter]'))
      el.setAttribute('aria-pressed', String(el.dataset.filter === value))
    tree.scrollTop = 0
    scheduleTree()
  }
  for (const el of document.querySelectorAll('[data-filter]')) el.onclick = () => setFilter(el.dataset.filter)
  function clear() {
    endDrag()
    restoreField()
    slots = new Map()
    nodes = new Map()
    collapsed.clear()
    $('layerSearch').value = ''
    $('element').replaceChildren()
    setFilter('all')
    show('layers')
  }
  function start(list) {
    slots = new Map(list.map((slot) => [slot.id, slot]))
    receive([])
  }
  function receive(list) {
    const next = new Map()
    for (const item of list.slice(0, 790)) {
      if (
        !item ||
        typeof item.id !== 'string' ||
        !layerKey.test(item.id) ||
        !kinds.includes(item.kind) ||
        typeof item.tag !== 'string' ||
        !/^[a-z][a-z0-9-]{0,31}$/.test(item.tag)
      )
        continue
      const { id, tag, kind } = item
      if ((id.startsWith('e') && !slots.has(id)) || (id.startsWith('a') && !layer(id).add)) continue
      const row = {
        id,
        tag,
        kind,
        index: next.size,
        canMove: item.canMove === true,
        ownText: item.ownText === true,
        background: item.background === true,
        parent: next.has(item.parent) ? item.parent : '',
        label: typeof item.label === 'string' ? item.label.slice(0, 90) : '',
        field: controls.has(item.field) ? item.field : '',
        text: typeof item.text === 'string' ? item.text.slice(0, 2000) : '',
      }
      for (const key of flags) row[key] = item[key] === true
      next.set(id, row)
    }
    // A mapped element may be created later by an animation or a route change.
    for (const [id, slot] of slots)
      if (!next.has(id) && slot.selector && kinds.includes(slot.kind))
        next.set(id, { ...slot, parent: '', index: next.size, canMove: false })
    nodes = next
    // Distinguish unlabeled wrappers and repeated media without exposing
    // captured filenames, IDs or full asset URLs in the layer list.
    const counts = new Map()
    for (const node of nodes.values()) {
      const title = labelFor(node)
      if (!node.label || node.label === title) {
        const n = (counts.get(title) || 0) + 1
        counts.set(title, n)
        node.caption = title + ' ' + n
      }
    }
    const hints = new Map()
    for (const node of [...nodes.values()].reverse()) {
      const hint = layer(node.id).alt || hints.get(node.id) || name(node)
      if (node.caption && hint !== node.caption) node.caption += ' · ' + hint.slice(0, 40)
      if (node.parent) hints.set(node.parent, hint)
    }
    const groups = new Map()
    for (const node of nodes.values()) {
      const type = isLayout(node) ? 'Layout' : isMedia(node) ? 'Images, video and media' : 'Text and links'
      if (!groups.has(type)) {
        const group = document.createElement('optgroup')
        group.label = type
        groups.set(type, group)
      }
      groups.get(type).append(new Option(describe(node), node.id))
    }
    $('element').replaceChildren(...groups.values())
    $('element').value = active
    if (follow && nodes.has(follow)) select(follow, true)
    else if (active && !nodes.has(active)) show('layers')
    else refresh()
  }
  function select(id, scroll = false, managed = '') {
    const node = nodes.get(id)
    if (!node || !canEdit()) return false
    open()
    restoreField()
    if (id !== active) measurements = {}
    if (id !== active) $('originalCopy').open = false
    active = id
    localCopy = false
    player()?.highlight('')
    follow = ''
    const slot = slots.get(id)
    if (controls.has(managed)) node.field = managed
    const field = slot?.managed || node.field || slot?.field
    $('element').value = id
    show('inspect')
    toggleAdd(false)
    const linked = !isMedia(node) && !isLayout(node) ? pin(field) : null
    refresh()
    player()?.focus(id, scroll)
    if (!scroll && !hidden(id) && !matchMedia('(pointer:coarse)').matches) {
      if (linked && !Object.hasOwn(getProject().edits, id)) linked.focus({ preventScroll: true })
      else if (!$('customCopy').hidden) {
        $('replacement').focus({ preventScroll: true })
        $('replacement').select()
      }
    }
    return true
  }
  $('element').onchange = () => select($('element').value, true)
  $('parentLayer').onclick = () => select(nodes.get(active)?.parent, true)
  function toggleAdd(on) {
    $('insertBlock').hidden = !on
    $('toggleAdd').setAttribute('aria-expanded', String(on))
  }
  $('toggleAdd').onclick = () => toggleAdd($('insertBlock').hidden)
  for (const [tag, title] of Object.entries(blockTypes)) $('addKind').add(new Option(title, tag))
  $('addLayer').onclick = () => {
    if (!active) return
    const tag = $('addKind').value
    const layers = { ...getProject().layers }
    if (Object.values(layers).filter((item) => item.add).length >= 40)
      return note('You can add up to 40 blocks to a page.', true)
    const id = 'a' + crypto.randomUUID().replaceAll('-', '').slice(0, 12)
    const item = { add: { after: active, tag } }
    if (tag === 'img' || tag === 'video') {
      item.style = { width: '100%', maxWidth: '720px' }
      if (tag === 'video') item.controls = true
    } else {
      item.text = {
        h2: 'New heading',
        p: 'Write about your work',
        a: 'View project',
        section: 'New section',
      }[tag]
      if (tag === 'section') item.style = { paddingTop: '32px', paddingBottom: '32px' }
    }
    layers[id] = item
    const peers = siblings(nodes.get(active))
    if (peers.some((peer) => layer(peer.id).order !== undefined)) {
      peers.splice(peers.findIndex((peer) => peer.id === active) + 1, 0, { id })
      peers.forEach((peer, order) => put(layers, peer.id, { ...layers[peer.id], order }))
    }
    follow = id
    toggleAdd(false)
    commit(layers)
  }
  function setImage(id, value) {
    const p = getProject()
    if (slots.get(id)?.kind === 'image') {
      const next = { ...p.imageEdits }
      if (value) next[id] = value
      else delete next[id]
      checkImages(p.fields, next, p.layers)
      record()
      p.imageEdits = next
      changed()
    } else patch({ image: value || undefined, ...(value ? { video: undefined } : {}) }, undefined, id)
  }
  $('imageField').onchange = () => {
    try {
      setImage(active, $('imageField').value)
    } catch (err) {
      note(err.message, true)
      refresh()
    }
  }
  $('resetImage').onclick = () => setImage(active, '')
  $('layerAlt').oninput = () => patch({ alt: $('layerAlt').value || undefined }, 'alt:' + active)
  $('resetVideo').onclick = () =>
    patch({
      controls: undefined,
      autoplay: undefined,
      loop: undefined,
      muted: undefined,
      video: undefined,
      image: undefined,
    })
  for (const el of document.querySelectorAll('[data-video]'))
    el.onchange = () => {
      const flag = el.dataset.video
      const changes = { [flag]: el.checked }
      if (flag === 'autoplay' && el.checked) changes.muted = true
      if (flag === 'muted' && !el.checked) changes.autoplay = false
      patch(changes)
    }
  for (const type of ['video', 'image']) {
    const el = $(type + 'Upload')
    el.onchange = async () => {
      const file = el.files[0],
        id = active,
        p = getProject()
      el.value = ''
      if (!file || !id || pending()) return
      el.disabled = true
      uploading(true)
      $(type + 'Label').textContent = type === 'video' ? 'Uploading video…' : 'Preparing image…'
      try {
        const value = type === 'video' ? await uploadVideo(file, p.generation) : await imageData(file)
        if (getProject() !== p || !nodes.has(id)) return
        if (type === 'video')
          patch({ video: value, image: undefined, controls: true, muted: true }, undefined, id)
        else setImage(id, value)
        note()
      } catch (err) {
        note(err.message, true)
      } finally {
        el.disabled = false
        uploading(false)
        refresh()
      }
    }
  }
  const usesSlots = (id) => ['link', 'text'].includes(slots.get(id)?.kind)
  function changeCopy(value) {
    const field = value === undefined ? undefined : 'copy:' + active
    if (!usesSlots(active)) return patch({ text: value }, field)
    const p = getProject()
    record(field)
    if (value === undefined) delete p.edits[active]
    else p.edits[active] = value
    changed()
  }
  $('replacement').oninput = () => changeCopy($('replacement').value)
  $('localCopy').onclick = () => {
    localCopy = true
    refresh()
    $('replacement').focus()
    $('replacement').select()
  }
  $('revertCopy').onclick = () => {
    localCopy = false
    changeCopy(undefined)
  }
  $('destination').oninput = () => {
    const value = $('destination').value.trim()
    const invalid = value && !safeDestination(value)
    $('linkInfo').textContent = invalid
      ? 'Enter a full URL starting with https:// or http://.'
      : 'Visitors open this link from the profile panel.'
    $('destination').setAttribute('aria-invalid', String(!!invalid))
    if (!invalid) patch({ href: value || undefined }, 'link:' + active)
  }
  $('destination').onblur = () => {
    if ($('destination').getAttribute('aria-invalid') === 'true') {
      $('destination').value = layer().href || ''
      $('linkInfo').textContent = 'Invalid link discarded. Use a full web address.'
      $('destination').removeAttribute('aria-invalid')
    }
  }
  $('copyStyle').onclick = () => {
    clipboard = { ...layer().style }
    $('pasteStyle').disabled = false
    $('copyStyle').textContent = 'Copied'
  }
  $('pasteStyle').onclick = () => {
    if (clipboard) patch({ style: { ...layer().style, ...clipboard } })
  }
  $('resetLayer').onclick = () => {
    if (!active) return
    const p = getProject(),
      next = { ...p.layers },
      entry = layer()
    record()
    delete p.edits[active]
    delete p.imageEdits[active]
    delete next[active]
    if (entry.add) {
      for (const [id, other] of Object.entries(next))
        if (other.add?.after === active)
          next[id] = { ...other, add: { ...other.add, after: entry.add.after } }
    }
    if (entry.order !== undefined)
      siblings(nodes.get(active))
        .filter((node) => node.id !== active)
        .forEach((node, i) => {
          if (next[node.id]) put(next, node.id, { ...next[node.id], order: entry.add ? i : undefined })
        })
    localCopy = false
    p.layers = next
    if (entry.add) show('layers')
    changed()
  }
  function refresh() {
    if (mode === 'layers') scheduleTree()
    const node = nodes.get(active)
    if (!node || mode !== 'inspect') return
    const p = getProject(),
      entry = layer(),
      slot = slots.get(active)
    const field = slot?.managed || node.field || slot?.field
    const isVideo = ['video', 'canvas', 'embed'].includes(node.kind)
    const image = isMedia(node) || isLayout(node) || node.background
    const canType =
      (['text', 'link'].includes(node.kind) && node.tag !== 'svg') ||
      entry.add?.tag === 'section' ||
      node.ownText
    const list = node.canMove ? siblings(node) : []
    const index = list.findIndex((item) => item.id === active)
    $('parentLayer').disabled = !node.parent
    $('moveEarlier').disabled = index <= 0
    $('moveLater').disabled = index < 0 || index >= list.length - 1
    $('layerName').textContent = labelFor(node)
    $('layerTag').textContent = '<' + node.tag + '>'
    const option = $('element').selectedOptions[0]
    if (option) option.textContent = describe(node)
    $('removeLayer').textContent = entry.hidden ? 'Restore' : 'Remove'
    $('removeLayer').title = entry.hidden ? 'Restore this layer' : 'Remove this layer (Delete)'
    $('removeLayer').classList.toggle('restore', !!entry.hidden)
    $('removedInfo').hidden = !entry.hidden
    $('removedInfo').textContent = 'Removed from the page. Restore it here or in Layers.'
    $('layerContent').hidden = !!entry.hidden
    $('toggleAdd').disabled = !node.canMove
    $('resetLayer').disabled = !changedLayer(active)
    $('resetLayer').textContent = entry.add
      ? 'Delete added block'
      : entry.order !== undefined
        ? 'Reset layer and sibling order'
        : 'Reset this layer'
    $('imageChoice').hidden = !image
    $('videoChoice').hidden = !isVideo
    const linked = !!pinned && canType && !['profile', 'link1', 'link2', 'email'].includes(field)
    const overridden = Object.hasOwn(p.edits, active)
    $('linkedField').hidden = linked && (localCopy || overridden)
    $('localCopy').hidden = !linked || localCopy || overridden
    $('customCopy').hidden = !canType || !$('localCopy').hidden
    $('customLink').hidden = node.kind !== 'link'
    const original = node.ownText ? node.text : slot?.text || node.text
    $('originalCopy').hidden =
      !canType || !original || !!entry.add || !(field || overridden || slot?.omit || entry.text !== undefined)
    if (!$('originalCopy').hidden) $('originalCopy').querySelector('p').textContent = original
    $('copyStyle').disabled = !entry.style
    $('copyStyle').textContent = 'Copy style'
    $('pasteStyle').disabled = !clipboard
    stylesUI(node, entry, measurements)
    let hint = field ? 'Linked to ' + (labels[field] || 'your profile') + '.' : ''
    if (node.kind === 'link' && document.activeElement !== $('destination')) {
      $('destination').value = entry.href || ''
      $('linkInfo').textContent = 'Visitors open this link from the profile panel.'
    }
    if (canType) {
      const override = p.edits[active] ?? entry.text
      const value =
        override ??
        (node.ownText ? node.text : undefined) ??
        (field && !['profile', 'link1', 'link2'].includes(field) ? p.fields[field] : undefined) ??
        node.text ??
        slot?.text ??
        ''
      updateInput($('replacement'), value)
      $('revertCopy').disabled = override === undefined && !localCopy
      $('revertCopy').textContent = linked
        ? 'Use linked ' + (labels[field] || 'field').toLowerCase()
        : 'Reset this text'
      $('revertCopy').hidden = !!entry.add
      if ((override !== undefined || localCopy) && !entry.add) hint = 'Only this layer uses the custom text.'
    }
    if (isVideo) {
      if (!$('videoUpload').disabled)
        $('videoLabel').textContent = entry.video
          ? 'Change uploaded video'
          : node.kind === 'video' && !entry.add
            ? 'Replace video'
            : 'Upload video'
      for (const input of document.querySelectorAll('[data-video]')) {
        const key = input.dataset.video
        input.checked = entry[key] ?? !!node[key]
        input.disabled = !!entry.image || (!entry.video && node.kind !== 'video')
      }
      $('resetVideo').disabled = !(entry.video || entry.image || flags.some((k) => k in entry))
      hint = entry.video
        ? 'Video uploaded. Publish to keep it. Unpublished uploads expire after 7 days of inactivity.'
        : entry.image
          ? 'The image replaces this media. Reset to restore it.'
          : 'Choose an image or a video to replace this layer.'
    }
    if (image) {
      const choice = (slot?.kind === 'image' ? p.imageEdits[active] : entry.image) || ''
      const upload = choice.startsWith('data:image/jpeg;base64,')
      const key = choice || slot?.field
      const value = upload ? choice : p.fields[key]
      const thumb = $('imageThumb')
      thumb.hidden = !value?.startsWith('data:image/jpeg;base64,')
      if (thumb.hidden) thumb.removeAttribute('src')
      else if (thumb.getAttribute('src') !== value) thumb.src = value
      $('imageField').querySelector('[value=uploaded]').hidden = !upload
      $('imageField').querySelector('[value=original]').hidden = !slot?.field
      $('imageField').value = upload ? 'uploaded' : choice
      $('resetImage').disabled = !choice
      $('altLabel').hidden = node.tag !== 'img' && !(['canvas', 'embed'].includes(node.kind) && entry.image)
      updateInput($('layerAlt'), entry.alt || '')
      if (!$('imageUpload').disabled)
        $('imageLabel').textContent = isVideo
          ? 'Use a still image'
          : isLayout(node)
            ? 'Set background image'
            : entry.add && !choice
              ? 'Upload image'
              : 'Replace this image'
      if (!isVideo) {
        if (choice === 'hide') hint = 'Image hidden. The space stays in the layout.'
        else if (controls.has(key))
          hint = thumb.hidden
            ? 'Add the linked photo in Profile or upload here.'
            : 'Using your ' + (key === 'portrait' ? 'portrait.' : 'project photo.')
        else if (upload) hint = 'Only this image has changed.'
      }
    }
    $('binding').textContent = hint
    $('binding').hidden = !hint
  }
  function shortcut(key) {
    if (!canEdit() || pending() || $('content').hidden || document.querySelector('dialog[open]')) return false
    if (key === 'undo' || key === 'redo') $(key).click()
    else if (key === 'escape' && active) show('layers')
    else if (key === 'delete' && active && !hidden(active)) remove(active)
    else if (key === 'parent' && active) $('parentLayer').click()
    else return false
    return true
  }
  document.addEventListener('keydown', (e) => {
    if (
      e.defaultPrevented ||
      e.target.closest?.('input:not([type=range]),textarea,select,[contenteditable=true]')
    )
      return
    const cmd = e.ctrlKey || e.metaKey,
      k = e.key.toLowerCase()
    if (e.target.type === 'range' && !(cmd && (k === 'z' || k === 'y'))) return
    const key =
      cmd && k === 'z'
        ? e.shiftKey
          ? 'redo'
          : 'undo'
        : cmd && k === 'y'
          ? 'redo'
          : e.altKey && k === 'arrowup'
            ? 'parent'
            : k
    if (!getProject().clone && !['undo', 'redo'].includes(key)) return
    if (shortcut(key)) e.preventDefault()
  })
  return {
    clear,
    start,
    refresh,
    profile,
    hooks: {
      layers: receive,
      measure: (id, values) => {
        const node = nodes.get(id)
        if (!node || id !== active || !values || typeof values !== 'object') return
        measurements = {}
        for (const key of [...Object.keys(styles), 'renderedWidth', 'renderedHeight']) {
          const value = values[key]
          if (Number.isFinite(value) && Math.abs(value) <= 100000) measurements[key] = value
          else if (styles[key]?.[1] === 'color' && typeof value === 'string' && validStyle(key, value))
            measurements[key] = value
        }
        stylesUI(node, layer(), measurements)
      },
      shortcut,
      inspect: (id, field) => select(id, false, field),
      select: (slot, field) => {
        if (!canEdit()) return
        open()
        if (!select(slot?.id, false, field)) profile(field)
      },
    },
  }
}

// Keep the controls mounted during continuous typing, colour and number changes.
function styleControls(change) {
  const size = document.createElement('span')
  size.className = 'layerSize'
  size.title = 'Current layout size in pixels, before scaling and rotation'
  const groups = [
    [
      'Typography',
      'fontFamily fontWeight fontSize lineHeight letterSpacing textAlign fontStyle textTransform',
    ],
    ['Colour and effects', 'color backgroundColor opacity animationPlayState boxShadow'],
    ['Media fit', 'objectFit objectPosition'],
    [
      'Size and layout',
      'width height aspectRatio overflow minWidth maxWidth minHeight maxHeight display flexDirection flexWrap alignSelf justifyContent alignItems gridTemplateColumns gap',
    ],
    ['Scale and rotation', 'scale rotate'],
    ['Padding (px)', 'paddingTop paddingRight paddingBottom paddingLeft'],
    ['Margin (px)', 'marginTop marginRight marginBottom marginLeft'],
    ['Border and corners', 'borderRadius borderWidth borderColor borderStyle'],
  ]
  const sections = []
  for (const [name, keys] of groups) {
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    const grid = document.createElement('div')
    grid.className = 'styleGrid'
    summary.textContent = name
    if (name === 'Size and layout') summary.append(size)
    details.append(summary, grid)
    const inputs = []
    for (const key of keys.split(' ')) {
      const columns = key === 'gridTemplateColumns' ? Object.keys(styles[key][1]) : null
      const [caption, type, max, unit, step] = columns
        ? ['Columns', 1, columns.length, '', 1]
        : key === 'fontWeight'
          ? ['Weight', 100, 900, '', 100]
          : styles[key]
      const label = document.createElement('label')
      const title = document.createElement('span')
      title.textContent = caption
      label.append(title)
      const choice = typeof type === 'object'
      const input = document.createElement(choice ? 'select' : 'input')
      input.dataset.style = key
      if (choice) {
        input.add(new Option('Original', ''))
        const entries = Array.isArray(type)
          ? type.map((v) => [v, v[0].toUpperCase() + v.slice(1)])
          : Object.entries(type)
        for (const [value, title] of entries) input.add(new Option(title, value))
      } else if (type === 'color') input.type = 'color'
      else {
        input.type = 'number'
        input.min = type
        input.max = max
        input.step = step || 1
        input.placeholder = 'Auto'
      }
      input.oninput = () => {
        if (input.validity.badInput) return
        const value = input.value && (columns ? columns[input.valueAsNumber - 1] : input.value + (unit || ''))
        if (input.value && !value) return
        if (!value || validStyle(key, value)) change(key, value || undefined)
      }
      const accessible =
        key.startsWith('padding') || key.startsWith('margin')
          ? name.replace(' (px)', '') + ' ' + caption.toLowerCase() + ' (px)'
          : caption
      const clear = button('Reset ' + accessible.toLowerCase(), () => change(key, undefined))
      clear.textContent = '×'
      const field = document.createElement('div')
      field.className = 'styleField'
      label.append(input)
      field.append(label, clear)
      const slider =
        input.type === 'number' ? pairSlider(input, { label: accessible, key, host: field }) : null
      if (slider) field.classList.add('numericStyle')
      grid.append(field)
      inputs.push({ key, input, clear, type, unit, field, slider, columns })
    }
    $('styleControls').append(details)
    sections.push({ details, inputs, name })
  }
  return (node, entry, metrics) => {
    size.textContent =
      metrics.renderedWidth != null && metrics.renderedHeight != null
        ? Math.round(metrics.renderedWidth) + ' × ' + Math.round(metrics.renderedHeight) + ' px'
        : ''
    for (const { details, inputs, name } of sections) {
      details.hidden =
        name === 'Media fit'
          ? !(isMedia(node) || entry.image || node.background)
          : name === 'Typography' && isMedia(node) && !node.ownText
      for (const { key, input, clear, type, unit, field, slider, columns } of inputs) {
        const value = entry.style?.[key]
        clear.hidden = value === undefined
        field.classList.toggle('hasValue', value !== undefined)
        const display =
          value === undefined
            ? type === 'color'
              ? metrics[key] || (key === 'backgroundColor' ? '#ffffff' : '#142b3b')
              : ''
            : columns
              ? String(columns.indexOf(value) + 1)
              : unit
                ? value.slice(0, -unit.length)
                : value
        updateInput(input, display)
        slider?.(display, metrics[key])
        input.onblur = () => {
          input.value = display
        }
      }
    }
  }
}
