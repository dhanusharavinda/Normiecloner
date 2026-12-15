// Serialized into the isolated, offline page before its original scripts.
// No Studio session, raw résumé, API key or editor document enters this realm.
export function installClone(parentOrigin, visuals, assets, installInspector) {
  const updateVisuals = visuals?.(assets)
  const notify = (kind, id, field) => parent.postMessage({ normie: kind, id, field }, parentOrigin)
  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  let contents,
    editing = false,
    pending,
    announced = false,
    hydrated = false
  const nodes = new Map()
  const inspector = installInspector?.({ parentOrigin, nodes, schedule, write, restore, showImage })
  const observer = new MutationObserver((records) => {
    inspector?.changed(records)
    schedule()
  })
  const observe = () =>
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  const originals = new WeakMap()
  const images = new WeakMap()
  // Only watch replaced sources. A lazy loader can swap src or srcset after
  // first paint without adding any nodes to the document.
  const imageObserver = new MutationObserver((records) => {
    for (const { target, attributeName } of records) {
      if (attributeName !== 'style' || target.style.getPropertyPriority('background-image') !== 'important') {
        schedule()
        break
      }
    }
  })
  const lazyAttrs = [
    'srcset',
    'data-src',
    'data-srcset',
    'data-lazy-src',
    'data-lazy-srcset',
    'data-original',
  ]
  const customized = new WeakSet()
  function restore(node) {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (originals.has(text)) text.data = originals.get(text)
    }
    customized.delete(node)
  }

  // Measure the layout widths, ignoring animated transforms and the last
  // fit. Only shrink overflowing rows of letter boxes, never the heading.
  const letterRows = new Set()
  const fitted = new Set()
  function fitLetters() {
    const sizes = new Map()
    for (const row of letterRows) {
      if (!row.isConnected || !row.firstElementChild || (row.style.zoom && !fitted.has(row))) continue
      const available = row.parentElement.clientWidth
      if (!available || getComputedStyle(row.firstElementChild).display !== 'inline-block') continue
      const width = Array.from(row.children).reduce((sum, el) => sum + el.offsetWidth, 0)
      if (width > available) sizes.set(row, Math.max(0.5, (available * 0.97) / width).toFixed(3))
    }
    for (const row of fitted) {
      if (sizes.has(row)) continue
      row.style.removeProperty('zoom')
      fitted.delete(row)
    }
    for (const [row, scale] of sizes) {
      if (Number(row.style.zoom) !== Number(scale)) row.style.zoom = scale
      fitted.add(row)
    }
  }
  const refit = () => {
    if (letterRows.size) schedule()
  }
  window.addEventListener('resize', refit)
  document.fonts?.addEventListener('loadingdone', refit)

  // Some headings animate a separate row of character wrappers for every
  // line. Refill those rows at word boundaries, keeping each wrapper alive.
  function writeLines(node, text, value) {
    if (!node.matches('h1,h2,h3,h4,h5,h6,[role=heading]') || text.length < 4 || !value.trim()) return false
    const lines = []
    for (const t of text) {
      if (Array.from(originals.get(t).trim()).length > 2) return false
      const row = t.parentElement.parentElement
      if (!row || row === node || !node.contains(row)) return false
      if (lines.at(-1)?.row !== row) lines.push({ row, cells: [] })
      lines.at(-1).cells.push(t)
    }
    if (
      lines.length < 2 ||
      lines.length > 16 ||
      lines.some(
        ({ row, cells }) =>
          cells.length < 2 || !['block', 'flex', 'grid'].includes(getComputedStyle(row).display),
      )
    )
      return false
    const words = value.match(/\S+\s*/gu)
    if (!words) return false
    words[0] = value.slice(0, value.length - value.trimStart().length) + words[0]
    let remaining = text.length,
      index = 0
    for (const [i, { row, cells }] of lines.entries()) {
      letterRows.add(row)
      const final = i === lines.length - 1
      const target = (words.slice(index).join('').length * cells.length) / remaining
      let copy = words[index++] || ''
      while (
        index < words.length &&
        (final ||
          (words.length - index > lines.length - i - 1 &&
            Math.abs(target - copy.length - words[index].length) < Math.abs(target - copy.length)))
      )
        copy += words[index++]
      remaining -= cells.length
      const chars = Array.from(copy)
      let offset = 0
      cells.forEach((t, j) => {
        const end = Math.ceil(((j + 1) * chars.length) / cells.length)
        const next = chars.slice(offset, end).join('')
        if (t.data !== next) t.data = next
        offset = end
      })
    }
    return true
  }
  // Retain nested animation spans, icon nodes, listeners, and media. Split
  // the new line across existing glyph runs instead of replacing their parent.
  function write(node, value) {
    if (!node || typeof value !== 'string' || node.matches('canvas,img,video,svg')) return
    if (node.querySelector('h1,h2,h3,h4,h5,h6,article,form,canvas,video')) return
    const text = [],
      separators = []
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    for (let t = walker.nextNode(); t && text.length < 500; t = walker.nextNode()) {
      if (t.parentElement.closest('script,style,svg,noscript,template')) continue
      if (!originals.has(t)) originals.set(t, t.data)
      if (!originals.get(t).trim()) {
        if (text.length) separators.push(t)
        continue
      }
      // The new copy contains its own spaces. Keep separator nodes for
      // restore, but avoid adding spaces inside redistributed words.
      for (const previous of separators) if (previous.data) previous.data = ''
      separators.length = 0
      text.push(t)
    }
    if (!text.length) return
    const first = originals.get(text[0])
    const repeat =
      text.length > 1 &&
      normalized(first).length > 1 &&
      text.every((t) => normalized(originals.get(t)) === normalized(first))
    if (!repeat && writeLines(node, text, value)) return
    const glyphs = Array.from(value)
    let offset = 0
    text.forEach((t, index) => {
      const original = originals.get(t)
      const end = index === text.length - 1 ? glyphs.length : offset + Array.from(original).length
      const next = repeat ? value : glyphs.slice(offset, end).join('')
      offset = end
      if (t.data !== next) t.data = next
    })
  }
  function mark(node, field, value) {
    if (!node) return
    node.dataset.normieField = field
    write(node, value)
  }

  // This scene has no text hero. Its native news ticker is the page's
  // editable list, with separate nodes for each label and caption.
  function updateTicker(f) {
    const links = [...document.querySelectorAll('a.News__newsLink')]
    if (!links.length || !document.querySelector('#gl-canvas')) return
    // Keep the sound controls functional while replacing the original
    // agency pitch with the applicant's introduction on the loading screen.
    const intro = document.querySelector('#sound-intro')
    if (intro) {
      const buttons = intro.querySelectorAll('button')
      write(buttons[0], 'Enable sound')
      write(buttons[1], 'Continue muted')
      write(intro.querySelector('.SoundIntro__text'), 'Play with sound?')
    }
    mark(document.getElementById('loading-text'), 'headline', f.headline)
    const dates = document.querySelectorAll('.News__newsDate')
    // The full page also has project cards and service sections. Reserve
    // longer details for their own section instead of repeating them in the ticker.
    const hasWork = !!document.querySelector('.Works__list .Works__item')
    const hasServices = !!document.querySelector('.Service__list .Service__item')
    const hasIntro = !!document.querySelector('.MissionVision__inner')
    const rows = [
      ['Role', f.role ? 'role' : 'headline'],
      ...(!hasIntro ? [['About', 'bio']] : []),
      ...(!hasWork
        ? [
            ['Project', 'title1'],
            ['Project', 'title2'],
          ]
        : []),
      ...(!hasServices
        ? [
            ['Skills', 'skills'],
            ['Experience', 'experience'],
            ['Education', 'education'],
          ]
        : []),
      ['Contact', 'email'],
    ].filter(([, key]) => f[key])
    for (const node of document.querySelectorAll('.News__newsTitle')) mark(node, 'name', f.name)
    links.forEach((node, i) => {
      const row = rows[i]
      const date = dates[i]
      const box = date?.parentElement === node.parentElement ? node.parentElement : node
      if (box && box !== document.body && box.querySelectorAll('a.News__newsLink').length < 2)
        box.style.setProperty('display', row ? '' : 'none', 'important')
      if (!row) {
        write(node, '')
        write(date, '')
        return
      }
      const [caption, key] = row
      mark(date, key, caption)
      mark(node, key, f[key])
    })
    for (const el of document.querySelectorAll(
      '.Header__nav_item a,.SideMenu__menu_item a,.Header__contact,.Footer__pageLink',
    )) {
      const label = normalized(el.innerText)
      if (/^news\b/.test(label)) mark(el, 'headline', 'Profile')
      if (/^stellla/.test(label)) mark(el, 'skills', 'Skills')
      if (/^contact\s*\/\s*recruit/.test(label)) mark(el, 'email', 'Contact')
    }
    // Empty cards are deliberately left out. A third card must never
    // restart the project list or present a person's biography as a project.
    const cards = (selector, entries, draw) => {
      const available = entries.filter(([field]) => f[field])
      document.querySelectorAll(selector).forEach((el, i) => {
        const entry = available[i]
        el.toggleAttribute('data-normie-empty', !entry)
        if (entry) draw(el, ...entry)
      })
    }
    cards(
      '.Works__list .Works__item',
      [
        ['title1', 'body1'],
        ['title2', 'body2'],
      ],
      (el, title, body) => {
        mark(el.querySelector('.Works__item_date'), title, f.section || 'Project')
        mark(el.querySelector('.Works__item_title_link'), title, f[title])
        mark(el.querySelector('.Works__item_title_ja'), body, f[body] || '')
        for (const node of el.querySelectorAll('.Works__item_categoryList,.Works__item_impression'))
          node.hidden = true
      },
    )
    cards('.MissionVision__inner', [['headline', 'bio']], (el, main, desc) => {
      const lines = [...el.querySelectorAll('.MissionVision__marker')]
      const words = f[main].trim().split(/\s+/)
      const stride = Math.ceil(words.length / Math.max(1, lines.length))
      lines.forEach((node, j) => mark(node, main, words.slice(j * stride, (j + 1) * stride).join(' ')))
      mark(el.querySelector('.MissionVision__text_en'), desc, f[desc] || '')
    })
    cards(
      '.Service__list .Service__item',
      [
        ['skills', 'Skills'],
        ['experience', 'Experience'],
        ['education', 'Education'],
      ],
      (el, field, label) => {
        mark(el.querySelector('.Service__item_title'), field, label)
        mark(el.querySelector('.Service__item_description'), field, f[field])
        mark(el.querySelector('.Service__item_description_en'), field, '')
      },
    )
    mark(document.querySelector('.Footer__copyright'), 'name', '© ' + (f.name || ''))
    for (const node of document.querySelectorAll(
      '.SideMenu__social_link,.Footer__link,.Footer__privacyLicense',
    ))
      node.hidden = true
  }

  function locate(slots) {
    let labels
    for (const slot of slots) {
      const { id, tag, selector, text } = slot
      if (nodes.get(id)?.isConnected || !selector) continue
      let el = document.querySelector(selector)
      const key = normalized(text)
      if (
        key &&
        slot.kind !== 'image' &&
        tag !== 'svg' &&
        (!el || !normalized(el.textContent).replace(/\s/g, '').startsWith(key.replace(/\s/g, '')))
      ) {
        if (!labels) {
          labels = new Map()
          const tags = new Set(slots.map((s) => s.tag))
          for (const node of [...document.body.querySelectorAll('*')].slice(0, 5000)) {
            if (!tags.has(node.localName)) continue
            const label = normalized(node.textContent).slice(0, 160)
            if (label) labels.set(node.localName + ':' + label, node)
          }
        }
        el = labels.get(tag + ':' + key)
      }
      if (!el || el.localName !== tag) continue
      nodes.set(id, el)
      el.dataset.normieId = id
    }
  }
  function showImage(el, field, f, override) {
    const direct = override?.startsWith('data:image/jpeg;base64,')
    const key = direct ? '' : override || field
    const value = direct ? override : f[key]
    const replace = value?.startsWith('data:image/jpeg;base64,')
    const hide = !!override && override !== 'original' && !replace
    el.toggleAttribute('data-normie-hidden', hide && ['img', 'svg'].includes(el.localName))
    el.toggleAttribute('data-normie-image', true)
    if (el.localName === 'svg') {
      // Reuse the SVG viewport and its own scroll transforms. Keep original
      // vector children and event listeners intact for reset and undo.
      let photo = images.get(el)
      el.toggleAttribute('data-normie-vector', !!replace)
      if (!replace) {
        photo?.remove()
        images.delete(el)
        return
      }
      if (!photo?.isConnected) {
        photo = document.createElementNS('http://www.w3.org/2000/svg', 'image')
        photo.setAttribute('data-normie-layer', '')
        const box = el.viewBox.baseVal
        photo.setAttribute('x', box.x)
        photo.setAttribute('y', box.y)
        photo.setAttribute('width', box.width || '100%')
        photo.setAttribute('height', box.height || '100%')
        photo.setAttribute('preserveAspectRatio', 'xMidYMid slice')
        el.append(photo)
        images.set(el, photo)
      }
      if (photo.getAttribute('href') !== value) photo.setAttribute('href', value)
      return
    }
    if (el.localName !== 'img') {
      // Background elements may also contain text, links and animations.
      // Override one CSS property only. Preserve its original priority.
      const prop = 'background-image'
      const saved = images.get(el)
      if (replace || hide) {
        if (!saved) images.set(el, [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)])
        const next = hide ? 'none' : 'url("' + value + '")'
        if (el.style.backgroundImage !== next || el.style.getPropertyPriority(prop) !== 'important')
          el.style.setProperty(prop, next, 'important')
        imageObserver.observe(el, { attributeFilter: ['style'] })
      } else if (saved) {
        el.style.setProperty(prop, ...saved)
        images.delete(el)
      }
      return
    }
    if (!replace) {
      if (images.has(el)) {
        for (const [node, attr, original] of images.get(el)) {
          if (original === null) node.removeAttribute(attr)
          else node.setAttribute(attr, original)
        }
        images.delete(el)
      }
      return
    }
    // Save responsive sources as well as src so reset and undo restore
    // the same choices the browser had on the captured page.
    const sources = [...(el.closest('picture')?.querySelectorAll('source') || []), el]
    if (!images.has(el)) images.set(el, [])
    const originals = images.get(el).filter(([node]) => sources.includes(node))
    images.set(el, originals)
    for (const node of sources) {
      if (!originals.some(([saved]) => saved === node)) {
        const attrs = node === el ? [...lazyAttrs, 'src', 'alt', 'loading'] : lazyAttrs
        for (const attr of attrs) originals.push([node, attr, node.getAttribute(attr)])
      }
      for (const attr of lazyAttrs) node.removeAttribute(attr)
    }
    if (el.loading !== 'eager') el.loading = 'eager'
    if (el.getAttribute('src') !== value) el.src = value
    const alt = key === 'portrait' ? f.name : key && f['alt' + key.slice(-1)]
    if (el.alt !== (alt || '')) el.alt = alt || ''
    for (const node of sources) imageObserver.observe(node, { attributeFilter: ['src', ...lazyAttrs] })
  }
  function refresh() {
    clearTimeout(pending)
    pending = undefined
    if (!contents || !document.body || !hydrated) return
    observer.disconnect()
    imageObserver.disconnect()
    try {
      applyFields()
    } finally {
      observe()
    }
  }
  function applyFields() {
    const { fields: f, slots, edits } = contents
    letterRows.clear()
    inspector?.before(contents)
    const previous = nodes.size
    locate(slots)
    if (nodes.size !== previous) inspector?.changed()
    try {
      updateVisuals?.(f)
    } catch {}
    if (!contents.designOnly) updateTicker(f)
    for (const slot of slots) {
      const el = nodes.get(slot.id)
      if (!el || !el.isConnected) continue
      if (slot.kind === 'image') {
        showImage(el, slot.field, f, contents.layers?.[slot.id]?.image || contents.imageEdits?.[slot.id])
        continue
      }
      const custom = Object.hasOwn(edits, slot.id)
      const fixed = el.closest('[data-normie-field]')
      const key = fixed?.dataset.normieField || slot.field
      const destination = slot.kind === 'link' && ['profile', 'link1', 'link2', 'email'].includes(key)
      if (destination && !contents.designOnly && el.localName === 'a' && el.getAttribute('href') !== '#')
        el.setAttribute('href', '#')
      if (fixed && slot.managed !== key) {
        slot.managed = key
        notify('managed', slot.id, key)
      }
      if (custom && !el.querySelector('[data-normie-field]')) {
        customized.add(el)
        write(el, edits[slot.id])
        continue
      }
      if (customized.has(el)) {
        if (fixed) customized.delete(el)
        else restore(el)
      }
      if (fixed || el.querySelector('[data-normie-field]')) continue
      if (contents.designOnly) continue
      if (slot.omit) {
        write(el, '')
        continue
      }
      const value = f[key]
      if (slot.kind === 'canvas' || slot.tag === 'svg') continue
      if (destination) {
        if (/[@:]|www\./.test(slot.text)) write(el, value || '')
        continue
      }
      if (key && !['link1', 'link2', 'email', 'profile'].includes(key)) write(el, value || '')
      else if (key === 'email' && slot.text.includes('@')) write(el, value || '')
      else if (/^©/.test(slot.text)) write(el, '© ' + f.name)
      else if (/\S+@\S+\.\S+/.test(slot.text)) mark(el, 'email', f.email || '')
    }
    const inspected = inspector?.paint()
    fitLetters()
    if (!announced && (inspected || nodes.size || document.querySelector('[data-normie-field]'))) {
      announced = true
      notify('ready')
    }
  }
  function schedule() {
    if (pending || !contents) return
    // Animated text can change on every frame. Batch page-driven updates
    // separately from the editor, whose messages always paint immediately.
    pending = setTimeout(refresh, 150)
  }
  // Only measure the selected layer, and only during editing. Read after
  // applying styles so sizing includes the clone's own responsive rules.
  let measureFrame, lastMetrics
  function measureSelection() {
    if (!contents?.editing || !contents.selected) {
      lastMetrics = ''
      return
    }
    if (measureFrame) return
    measureFrame = requestAnimationFrame(() => {
      measureFrame = null
      const id = contents.selected
      if (!id || !contents.editing) return
      const node = inspector?.element(id) || nodes.get(id)
      if (!node?.isConnected || !node.getClientRects().length) return
      const css = getComputedStyle(node)
      const parent = node.parentElement
      const parentStyle = parent && getComputedStyle(parent)
      const available =
        parent &&
        parent.clientWidth - parseFloat(parentStyle.paddingLeft) - parseFloat(parentStyle.paddingRight)
      const pixels = (value) => (value?.endsWith('px') ? parseFloat(value) : undefined)
      const width = pixels(css.width) ?? node.offsetWidth
      const metrics = {
        renderedWidth: node.offsetWidth ?? width,
        renderedHeight: node.offsetHeight ?? pixels(css.height),
        width: available > 0 ? (100 * width) / available : undefined,
        height: pixels(css.height) ?? node.offsetHeight,
        fontWeight: Number(css.fontWeight),
        lineHeight: pixels(css.lineHeight) / parseFloat(css.fontSize),
        opacity: Number(css.opacity) * 100,
        scale: css.scale === 'none' ? 100 : parseFloat(css.scale) * 100,
        rotate: css.rotate === 'none' ? 0 : parseFloat(css.rotate),
        borderWidth: pixels(css.borderTopWidth),
        borderRadius: pixels(css.borderTopLeftRadius),
        gap: pixels(css.rowGap) ?? 0,
        gridTemplateColumns:
          css.gridTemplateColumns === 'none' ? 1 : css.gridTemplateColumns.split(' ').length,
      }
      for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'fontSize', 'letterSpacing'])
        metrics[key] = pixels(css[key])
      for (const edge of ['Top', 'Right', 'Bottom', 'Left']) {
        metrics['margin' + edge] = pixels(css['margin' + edge])
        metrics['padding' + edge] = pixels(css['padding' + edge])
      }
      for (const key of ['color', 'backgroundColor', 'borderColor']) {
        const rgb = css[key]?.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
        if (rgb)
          metrics[key] =
            '#' +
            rgb
              .slice(1)
              .map((n) => Number(n).toString(16).padStart(2, '0'))
              .join('')
      }
      const signature = id + JSON.stringify(metrics)
      if (lastMetrics !== signature) {
        lastMetrics = signature
        window.parent.postMessage({ normie: 'measure', id, metrics }, parentOrigin)
      }
    })
  }
  window.addEventListener('resize', measureSelection)
  document.fonts?.addEventListener('loadingdone', measureSelection)
  window.addEventListener(
    'message',
    (e) => {
      if (e.source !== parent || e.origin !== parentOrigin) return
      if (e.data?.normie === 'highlight') {
        e.stopImmediatePropagation()
        inspector?.highlight(e.data.id)
        return
      }
      if (e.data?.normie !== 'paint') return
      e.stopImmediatePropagation()
      // Only a curator can change the sample's assignments. Restore the
      // original inline runs before unbinding a field without reloading the scene.
      if (contents?.editing && !contents.inspect) {
        const previous = new Map(contents.slots.map((slot) => [slot.id, slot]))
        for (const slot of e.data.slots) {
          const before = previous.get(slot.id)
          const node = nodes.get(slot.id)
          if (node && before && (before.field !== slot.field || before.omit !== slot.omit)) restore(node)
        }
      }
      contents = e.data
      editing = contents.editing
      document.documentElement.toggleAttribute('data-normie-editing', editing)
      document.documentElement.toggleAttribute('data-normie-mapping', editing && !contents.inspect)
      refresh()
      measureSelection()
      if (contents.focus) {
        const el = inspector?.element(contents.focus) || nodes.get(contents.focus)
        if (el) {
          // Keep the first line of a tall layer visible on a short preview.
          const box = el.getBoundingClientRect()
          const tall = box.height > innerHeight * 0.7
          if (!tall || box.top < 0 || box.top > innerHeight * 0.4) {
            el.scrollIntoView({ block: tall ? 'start' : 'center', behavior: 'smooth' })
          }
        }
      }
    },
    true,
  )
  window.addEventListener(
    'submit',
    (e) => {
      e.preventDefault()
      e.stopImmediatePropagation()
    },
    true,
  )
  window.addEventListener(
    'click',
    (e) => {
      if (inspector?.click(e)) return
      const nearest = e.target.closest?.('[data-normie-id]')
      const target = nearest?.hasAttribute('data-normie-image')
        ? nearest
        : e.target.closest?.('[data-normie-field]') || nearest
      const anchor = e.target.closest?.('a')
      if (target && editing && target.localName !== 'canvas') {
        e.preventDefault()
        e.stopImmediatePropagation()
        notify('select', target.dataset.normieId, target.dataset.normieField)
      } else if (anchor) {
        const id = inspector?.id(anchor) || anchor.dataset.normieId
        const href = contents?.layers?.[id]?.href ? '' : anchor.getAttribute('href') || ''
        if (/^#[\w-]+$/.test(href) && document.getElementById(href.slice(1))) return
        if (/^\/#/.test(href) && document.getElementById(href.slice(2))) {
          e.preventDefault()
          document.getElementById(href.slice(2)).scrollIntoView({ behavior: 'smooth' })
          return
        }
        e.preventDefault()
        e.stopImmediatePropagation()
        notify('profile', id, anchor.dataset.normieField)
      }
    },
    true,
  )
  window.addEventListener(
    'auxclick',
    (e) => {
      if (e.target.closest?.('a')) e.preventDefault()
    },
    true,
  )
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      const style = document.createElement('style')
      style.textContent =
        'html[data-normie-mapping] [data-normie-id]:hover{outline:2px solid #ff583c!important;outline-offset:-2px!important;cursor:pointer!important}' +
        'svg[data-normie-vector]>:not([data-normie-layer]){display:none!important}' +
        '[data-normie-hidden]{visibility:hidden!important}[data-normie-empty],form,input,textarea,select,[contenteditable=true]{display:none!important}' +
        'html[data-normie-editing] [data-normie-hover]{outline:2px dashed #ff583c!important;outline-offset:-2px!important;cursor:pointer!important}' +
        'html[data-normie-editing] [data-normie-selected]{outline:2px solid #ff583c!important;outline-offset:-2px!important;scroll-margin-top:min(72px,22vh)!important}'
      document.head.append(style)
      observe()
      // Keep lazy assets available while the editor or portfolio is open.
      setInterval(() => fetch('/__normie-ping', { credentials: 'omit' }).catch(() => {}), 60000)
      notify('load')
      // Delay DOM edits until server-rendered trees have attached their
      // listeners. The scene adapter itself was installed before any bundles.
      const start = () => {
        hydrated = true
        schedule()
      }
      if (document.querySelector('script[src*="/_next/"],#__NEXT_DATA__,#___gatsby,#__nuxt')) {
        window.addEventListener('load', () => setTimeout(start, 650), { once: true })
        setTimeout(start, 3200)
      } else start()
    },
    { once: true },
  )
  window.addEventListener('load', schedule)
  notify('load')
}
