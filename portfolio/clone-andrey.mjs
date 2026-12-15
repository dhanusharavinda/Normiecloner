// Standalone adapter for the captured Andrey scene. The scene itself owns
// the camera, lighting, animation, physics, materials and scroll transitions.
export function andreyVisuals() {
  const events = (window.__THREE_DEVTOOLS__ ||= new EventTarget())
  let scene,
    timer,
    deadline,
    name = '',
    email = '',
    photo = '',
    image,
    ready = false
  const titles = new WeakMap()
  const original = new WeakMap()
  const generated = new WeakSet()
  const contacts = new WeakSet()
  let paintedTexture, paintedSource

  function title(group, value) {
    if (titles.get(group) === value) return
    const meshes = group.children
    const first = meshes[0].geometry
    const options = first.parameters?.options
    const font = options?.font?.data
    if (!font?.glyphs || !font.resolution) return
    // Reuse the captured font and each interactive letter's existing anchor.
    // Longer names may use more than one glyph on the same anchor.
    const normalized = value.toUpperCase().normalize('NFKD').replace(/\p{M}/gu, '')
    const supported = [...normalized]
      .filter((c) => Object.hasOwn(font.glyphs, c))
      .join('')
      .trim()
    // Never display a different email address if the font lacks a character.
    const text =
      contacts.has(group) && (supported !== normalized || supported.length > 64)
        ? 'CONTACT'
        : supported || 'HELLO'
    const glyphs = []
    let width = 0
    for (const [index, c] of [...text.slice(0, 64)].entries()) {
      const advance = font.glyphs[c].ha / font.resolution
      if (c !== ' ') glyphs.push({ index, start: width, end: width + advance })
      width += advance + 0.055
    }
    const scale = Math.min(1.1, (meshes.length * 0.83) / width)
    const count = Math.min(meshes.length, glyphs.length)
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i]
      if (!original.has(mesh)) original.set(mesh, mesh.layers.mask)
      if (i >= count) {
        mesh.layers.mask = 0
        continue
      }
      const part = glyphs.slice(
        Math.floor((i * glyphs.length) / count),
        Math.floor(((i + 1) * glyphs.length) / count),
      )
      const old = mesh.geometry
      const geometry = new first.constructor(text.slice(part[0].index, part.at(-1).index + 1), { ...options })
      geometry.computeBoundingBox()
      const { min, max } = geometry.boundingBox
      const center = (min.x + max.x) / 2
      geometry.translate(-center, 0, -(min.z + max.z) / 2)
      geometry.scale(scale, Math.min(1, scale * 1.35), Math.min(1, scale * 1.4))
      geometry.computeBoundingBox()
      // Supply collision bounds for the scene's existing drag interaction.
      const { min: lo, max: hi } = geometry.boundingBox
      geometry.userData.shape = {
        hull: [
          [lo.x, 0],
          [hi.x, 0],
          [hi.x, hi.y],
          [lo.x, hi.y],
        ],
        com: [0, hi.y / 2],
      }
      mesh.userData.letter.at = ((part[0].start + part.at(-1).end - width) / 2) * scale
      mesh.geometry = geometry
      mesh.layers.mask = original.get(mesh)
      if (generated.has(old)) old.dispose()
      generated.add(geometry)
    }
    titles.set(group, value)
  }

  function portrait(points) {
    const uniform = points.material.uniforms
    const texture = uniform.uPos.value
    const { width, height, data } = texture.image
    const lum = points.geometry.attributes.aLum
    const rows = Math.ceil(lum.count / width)
    const source =
      image ||
      name
        .split(/\s+/)
        .slice(0, 2)
        .map((s) => [...s][0])
        .join('')
        .toUpperCase() ||
      'HI'
    if (paintedTexture === texture && paintedSource === source) return
    if (!(data instanceof Float32Array) || height % rows || height < rows * 2 || lum.count > 250000) return
    const size = 384
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (image) {
      const side = Math.min(image.naturalWidth, image.naturalHeight)
      ctx.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      )
    } else {
      ctx.font = '900 260px Arial, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#fff'
      ctx.fillText(source, size / 2, size / 2, size * 0.9)
    }
    const pixels = ctx.getImageData(0, 0, size, size).data
    const weights = new Float32Array(size * size)
    const light = new Float32Array(size * size)
    let total = 0
    for (let i = 0; i < light.length; i++) {
      const x = ((i % size) + 0.5) / size - 0.5
      const y = (Math.floor(i / size) + 0.5) / size - 0.5
      const value = (pixels[4 * i] * 0.21 + pixels[4 * i + 1] * 0.72 + pixels[4 * i + 2] * 0.07) / 255
      const mask = image ? Math.max(0, Math.min(1, (0.25 - x * x - y * y) * 20)) : 1
      light[i] = value
      total += ((0.025 + value ** 2) * mask * pixels[4 * i + 3]) / 255
      weights[i] = total
    }
    if (!total) return
    // Only the opening and closing shapes contain portraits. Leave all of
    // the intermediate objects and the animator's motion texture intact.
    const last = (height - rows) * width * 4
    for (let i = 0; i < lum.count; i++) {
      let lo = 0,
        hi = weights.length - 1
      const pick = Math.random() * total
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (weights[mid] < pick) lo = mid + 1
        else hi = mid
      }
      const x = (((lo % size) + Math.random()) / size - 0.5) * 1.12
      const y = (0.5 - (Math.floor(lo / size) + Math.random()) / size) * 1.05
      const z = image
        ? 0.22 - 0.95 * (x * x + y * y) + 0.115 * light[lo] + Math.random() * 0.025
        : 0.1 - x * x + Math.random() * 0.18
      data[4 * i] = data[last + 4 * i] = x
      data[4 * i + 1] = data[last + 4 * i + 1] = y + 0.028
      data[4 * i + 2] = data[last + 4 * i + 2] = z
      lum.array[i] = 0.06 + light[lo] * 0.82
    }
    lum.needsUpdate = true
    texture.needsUpdate = true
    paintedTexture = texture
    paintedSource = source
  }

  // Chapter order mirrors the captured timeline and its original case buttons.
  const chapters = [
    ['Intro', 'name', 'headline'],
    ['About', 'role', 'bio'],
    ['Project 1', 'title1', 'body1'],
    ['Skills', 'skills', 'skills'],
    ['Project 2', 'title2', 'body2'],
    ['Experience', 'experience', 'experience'],
    ['Education', 'education', 'education'],
    ['Profile', 'profile', 'profile'],
    ['Contact', 'name', 'email'],
  ]
  const select = (root, key) => root?.querySelector('[class$="__' + key + '"]')
  let profile, lastOutline, lastPanel, lastCase, lastIndex, renderedProfile
  function mark(el, key, text) {
    if (!el) return
    if (el.dataset.normieField !== key) el.dataset.normieField = key
    if (el.textContent !== text) el.textContent = text
  }
  function show(el, visible) {
    if (!el) return
    if (visible && el.style.display === 'none') el.style.removeProperty('display')
    if (!visible && el.style.display !== 'none') el.style.setProperty('display', 'none', 'important')
  }
  function paintText() {
    if (!profile || !scene) return
    const f = profile
    const value = (key) => (typeof f[key] === 'string' ? f[key].trim() : '')
    const panel = select(document, 'panel')
    const outline = document.querySelector('[data-outline]')
    const dialog = document.querySelector('[data-case-scroll]')
    const stops = [...document.querySelectorAll('button[class$="__stop"]')]
    const index = Math.max(
      0,
      stops.findIndex((b) => b.dataset.on === 'true'),
    )
    const [label, key, detail] = chapters[index] || chapters[0]
    const main = value(key)
    const body = value(detail)
    const project = index === 4 ? 2 : 1
    const currentPanel = panel?.firstElementChild
    const currentCase = dialog?.firstElementChild
    const changed = f !== renderedProfile
    const moving = index !== lastIndex || currentPanel !== lastPanel || currentCase !== lastCase
    if (changed || outline !== lastOutline) {
      if (outline) {
        // Keep the original accessible fallback styles and its container.
        const items = [...outline.querySelectorAll(':scope>noscript,:scope>style')]
        const add = (tag, field, text) => {
          if (!text) return
          const el = document.createElement(tag)
          mark(el, field, text)
          items.push(el)
        }
        add('h2', 'name', name)
        add('p', 'headline', value('headline'))
        add('p', 'bio', value('bio'))
        for (const [section, field, copy] of chapters.slice(2, 7)) {
          if (!value(copy) && !(field.startsWith('title') && value(field))) continue
          add('h3', field, field.startsWith('title') ? value(field) || section : section)
          add('p', copy, value(copy))
        }
        add('p', 'email', email)
        outline.replaceChildren(...items)
        outline.setAttribute('aria-label', 'Portfolio in text')
      }
      lastOutline = outline
      document.title = [name, value('role')].filter(Boolean).join(' | ') || 'Portfolio'
      const nav = select(document, 'contacts')
      const links = [
        ['profile', 'Profile'],
        ['email', 'Email'],
        ['link1', 'Project 1'],
        ['link2', 'Project 2'],
      ]
      ;[...(nav?.querySelectorAll('a') || [])].forEach((a, i) => {
        const [field, caption] = links[i] || ['profile', '']
        const url = value(field)
        const valid = caption && (field === 'email' ? !!email : /^https?:\/\//i.test(url))
        mark(a, field, valid ? caption : '')
        show(a, valid)
        if (valid) a.setAttribute('href', field === 'email' ? 'mailto:' + encodeURIComponent(email) : url)
        else a.removeAttribute('href')
      })
    }
    // Preserve native buttons, arrows, key handlers and the slider.
    const action = (button, field, caption) => {
      if (!button) return
      if (button.dataset.normieField !== field) button.dataset.normieField = field
      const text = [...button.childNodes].filter((n) => n.nodeType === 3)
      text.forEach((node, i) => {
        const next = i ? '' : caption + ' '
        if (node.data !== next) node.data = next
      })
    }
    if (changed || moving) {
      for (const node of document.querySelectorAll('header button[class$="__home"],h1[class$="__sr"]'))
        mark(node, 'name', name)
      stops.forEach((stop, i) => {
        const [section, field] = chapters[i] || chapters[0]
        mark(select(stop, 'stopYear'), field, i === 0 ? 'Hi' : i === 8 ? 'Now' : String(i).padStart(2, '0'))
        mark(select(stop, 'stopName'), field, section)
      })
      action(select(panel, 'start'), 'bio', 'Explore')
      action(
        select(document, 'nextButton'),
        key,
        index === 8 ? 'Back to start' : 'Next · ' + (chapters[index + 1]?.[0] || 'Contact'),
      )
      // The scene reuses the panel between chapters. Keep each chapter's
      // content local, including when a transition retains the previous nodes.
      const lead = select(panel, 'lead'),
        note = select(panel, 'note'),
        about = select(panel, 'about')
      mark(lead, 'headline', index === 0 ? value('headline') || value('role') : '')
      const did = select(panel, 'did')
      const listSkills = detail === 'skills' && did?.children.length
      mark(note, detail, !about && index !== 0 && !listSkills ? body : '')
      mark(panel?.querySelector('h2'), key, key === detail ? label : main || label)
      mark(about, detail, (index === 0 && lead) || listSkills ? '' : body)
      mark(select(panel, 'work'), detail, '')
      mark(select(panel, 'team'), detail, '')
      for (const sr of panel?.querySelectorAll('p[class$="__sr"]') || [])
        mark(sr, index === 8 ? 'email' : 'skills', index === 8 ? email : '')
      const points = (listSkills ? value('skills') : '')
        .split(/[,;\n•]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      ;[...(did?.children || [])].forEach((li, i) => {
        mark(li, 'skills', i === did.children.length - 1 ? points.slice(i).join(', ') : points[i] || '')
        show(li, !!points[i])
      })
      const projects = select(panel, 'projects')
      ;[...(projects?.children || [])].forEach((li, i) => {
        const field = 'title' + project
        const title = i === 0 && (index === 2 || index === 4) ? value(field) : ''
        const button = li.querySelector('button,a')
        if (button) {
          action(button, field, title)
          if (button.localName === 'a') button.removeAttribute('href')
        } else mark(li, field, '')
        mark(select(li, 'projectNote'), field, '')
        show(li, !!title && !!button)
      })
      if (currentCase) {
        const title = 'title' + project,
          copy = 'body' + project
        mark(select(dialog, 'caseTitle'), title, value(title))
        const media = select(dialog, 'caseMedia')
        const image = media?.querySelector('img')
        const photo = value('photo' + project)
        if (image) {
          image.alt = value(title)
          if (photo.startsWith('data:image/jpeg;base64,')) image.src = photo
          else image.removeAttribute('src')
        }
        show(media, !!image && !!photo)
        show(select(media, 'casePlay'), false)
        mark(select(dialog, 'caseFacts'), copy, '')
        mark(select(dialog, 'caseStory'), copy, value(copy))
        for (const el of dialog.querySelectorAll('a,button')) {
          el.removeAttribute('href')
          mark(el, copy, '')
          show(el, false)
        }
      }
      renderedProfile = f
      lastPanel = currentPanel
      lastCase = currentCase
      lastIndex = index
    }
    // The source scramble animation retains references to its own spans.
    // Detach those leaves once so animation ticks cannot rewrite user text.
    function caption(el, field, text) {
      if (!el) return
      mark(el, field, text)
      show(el, !!text)
    }
    if (!changed && !moving) return
    caption(select(panel, 'years'), key, label)
    caption(select(panel, 'role'), key, detail === key || panel?.querySelector('h2') ? '' : main)
    const labels = panel?.querySelectorAll('[class$="__label"]')
    caption(labels?.[0], 'skills', detail === 'skills' && value('skills') ? 'Skills' : '')
    caption(
      labels?.[1],
      'title' + project,
      (index === 2 || index === 4) && value('title' + project) ? 'Project' : '',
    )
  }

  function apply() {
    if (!scene || !ready) return
    // The header is server-rendered. Wait until React has mounted the scene
    // before editing it, so hydration sees the server's original text.
    paintText()
    const groups = []
    let points
    scene.traverse((node) => {
      if (node.isGroup && node.children[0]?.userData.letter) groups.push(node)
      if (node.isPoints && node.geometry.attributes.aLum && node.material.uniforms?.uLoaded?.value === 1)
        points = node
    })
    if (groups.length) title(groups[0], name || 'HELLO')
    if (groups.length === chapters.length)
      for (let i = 1; i < groups.length - 1; i++) title(groups[i], chapters[i][0])
    const last = groups.at(-1)
    if (last?.children[0]?.userData.letter.mail) {
      contacts.add(last)
      // The captured click handler copies a hardcoded address. Disable only
      // that action, without changing dragging or granting clipboard access.
      for (const mesh of last.children) mesh.userData.letter.mail = false
    }
    if (contacts.has(last)) title(last, email || 'CONTACT')
    if (points) portrait(points)
    if ((!points || !contacts.has(last)) && performance.now() < deadline) timer = setTimeout(apply, 80)
  }
  function schedule(delay = 0) {
    clearTimeout(timer)
    deadline = performance.now() + 15000
    timer = setTimeout(apply, delay)
  }
  events.addEventListener('observe', ({ detail }) => {
    if (detail?.isScene) {
      scene = detail
      schedule()
    }
  })
  return function update(fields) {
    const next = typeof fields?.name === 'string' ? fields.name.trim().slice(0, 120) : ''
    const address = typeof fields?.email === 'string' ? fields.email.trim().slice(0, 254) : ''
    const picture =
      typeof fields?.portrait === 'string' &&
      fields.portrait.length <= 450000 &&
      fields.portrait.startsWith('data:image/jpeg;base64,')
        ? fields.portrait
        : ''
    profile = fields
    if (ready && name === next && email === address && photo === picture) {
      paintText()
      return
    }
    const delay = ready ? 100 : 0
    ready = true
    name = next
    email = address
    if (photo !== picture) {
      photo = picture
      image = null
      if (picture) {
        const img = new Image()
        img.onload = () => {
          if (photo !== picture) return
          image = img
          schedule()
        }
        img.src = picture
      }
    }
    schedule(delay)
  }
}
