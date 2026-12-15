// Serialized into the isolated, offline page before its original scripts.
// No Studio session, raw résumé, API key or editor document enters this realm.
export function installClone(parentOrigin, visuals, assets, installInspector, standalone) {
  const updateVisuals = visuals?.(assets)
  const notify = (kind, id, field) => {
    if (!standalone) parent.postMessage({ normie: kind, id, field }, parentOrigin)
  }
  const normalized = (value) =>
    String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  let contents = standalone,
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
  const destinations = new WeakMap()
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
    if (letterRows.size || contents?.slots?.some((s) => s.textOnly)) {
      measurements = new WeakMap()
      schedule()
    }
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
        !slot.textOnly &&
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
      if (!standalone) el.dataset.normieId = id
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
  // A curated capture keeps the site's own animation controllers and wrappers.
  // Change their text nodes only, including the hidden copies that reappear
  // on hover, viewport changes and project transitions.
  function fillGlyphs(cells, value) {
    const glyphs = Array.from(value)
    let offset = 0
    cells.forEach((cell, i) => {
      const end = Math.ceil(((i + 1) * glyphs.length) / cells.length)
      const next = glyphs.slice(offset, end).join('').replaceAll(' ', '\u00a0')
      if (cell.firstChild?.nodeType === Node.TEXT_NODE) {
        const t = cell.firstChild
        if (!originals.has(t)) originals.set(t, t.data)
        if (t.data !== next) t.data = next
      } else if (next && !cell.firstChild) cell.append(document.createTextNode(next))
      offset = end
    })
  }
  function distribute(value, count) {
    const words = value.trim().split(/\s+/)
    const parts = []
    for (let i = 0; i < count; i++) {
      const left = count - i
      const length = Math.max(1, Math.ceil(words.length / left))
      // Keep the italic ampersand attached to the following words.
      let take = length
      if (left > 1 && take > 1 && words[take - 1] === '&') take--
      parts.push(words.splice(0, take).join(' '))
    }
    return parts
  }
  let measurements = new WeakMap()
  function fitText(rows, selector, value) {
    const first = rows[0]
    if (!first || measurements.get(first) === value) return
    for (const row of rows) row.style.removeProperty('font-size')
    let scale = 1
    const sizes = []
    for (const row of rows) {
      const box = row.getBoundingClientRect()
      if (!box.width) return
      const center = box.x + box.width / 2
      const limit =
        selector === '.magnetic-letter'
          ? Math.min(box.width, 2 * Math.min(center, innerWidth - center))
          : Math.min(box.width, innerWidth - 2 * Math.max(0, box.x))
      const width = Array.from(row.querySelectorAll(selector)).reduce(
        (sum, cell) => sum + Math.max(cell.offsetWidth, cell.scrollWidth),
        0,
      )
      if (width > limit && limit > 0) scale = Math.min(scale, (limit * 0.945) / width)
      sizes.push(parseFloat(getComputedStyle(row).fontSize))
    }
    if (scale < 1)
      rows.forEach((row, i) => {
        row.style.fontSize = sizes[i] * scale + 'px'
      })
    measurements.set(first, value)
  }
  function fillLines(rows, selector, value) {
    const parts = distribute(value, rows.length)
    rows.forEach((row, i) => {
      const cells = row.querySelectorAll(selector)
      if (cells.length) fillGlyphs(cells, parts[i])
      else write(row, parts[i])
    })
    if (selector === '.magnetic-letter' || selector === '.rl') fitText(rows, selector, value)
  }
  function roll(row, value) {
    const glyphs = row.querySelectorAll('.roll .ch')
    if (!glyphs.length) return write(row, value)
    write(row.querySelector('.sr-only'), value)
    fillGlyphs(glyphs, value)
  }

  function paintText(node, value) {
    if (node.hasAttribute('aria-label')) node.setAttribute('aria-label', value)
    if (node.hasAttribute('data-work-title')) node.setAttribute('data-work-title', value)
    if (node.matches('.name-stack')) {
      const rows = node.querySelectorAll('[data-roll]')
      const words = value.split(/\s+/)
      rows.forEach((row, i) => roll(row, i ? words.slice(1).join(' ') : words[0]))
    } else if (node.matches('[data-roll]')) roll(node, value)
    else if (node.matches('#role') && node.querySelector('.role-layer')) {
      for (const layer of node.querySelectorAll('.role-layer'))
        fillLines(layer.querySelectorAll('.ln'), '.rl', value)
    } else if (node.matches('#wTitle') && node.querySelector('.wd')) {
      fillLines(node.querySelectorAll('.wd'), '.ch', value)
    } else if (node.matches('#wMeta') && node.firstElementChild) {
      write(node.firstElementChild, value)
    } else if (node.matches('#aboutTitle') && node.querySelector('.l2')) {
      const last = value.lastIndexOf(' ')
      write(node.querySelector('.l1'), value.slice(0, Math.max(0, last)))
      write(node.querySelector('.l2'), value.slice(last + 1))
    } else if (node.matches('.magnetic-line') || node.querySelector(':scope > .magnetic-line')) {
      const rows = node.matches('.magnetic-line') ? [node] : node.querySelectorAll(':scope > .magnetic-line')
      fillLines(rows, '.magnetic-letter', value)
    } else if (node.querySelector(':scope > .b-header__email-char')) {
      fillGlyphs(node.querySelectorAll('.b-header__email-char'), value)
    } else if (node.matches('.c-hero__title,.c-hero__subtitle') && node.querySelector('.c-hero__char')) {
      fillLines(node.querySelectorAll(':scope > div'), '.c-hero__char', value)
    } else if (node.matches('.c-story__line') && node.querySelector('.c-story__old')) {
      // The old spaces occupy full character cells with fixed widths.
      fillGlyphs(node.querySelectorAll('.c-story__old,.c-story__space'), value)
      fillGlyphs(node.querySelectorAll('.c-story__char-inner,.c-story__space'), value)
    } else if (node.matches('.b-footer__wrapper-label') && node.querySelector('.b-footer__char')) {
      const parts = value.match(/^([^@]+)(@.+)(\.[^.]+)$/)
      if (!parts) return write(node, value)
      node.querySelectorAll('.b-footer__label').forEach((row, i) => {
        const part = parts[i + 1] || ''
        row.setAttribute('aria-label', part)
        fillGlyphs(row.querySelectorAll('.b-footer__char'), part)
      })
    } else if (node.matches('.statement') && node.querySelector('.w')) {
      fillLines(node.querySelectorAll('.w'), '.ch', value)
    } else if (node.querySelector(':scope > .sr-only') && node.firstChild?.nodeType === Node.TEXT_NODE) {
      const text = node.firstChild
      if (!originals.has(text)) originals.set(text, text.data)
      if (text.data !== value) text.data = value
    } else if (node.querySelector('br') && value.includes('\n')) {
      const parts = value.split(/\n+/)
      const runs = [...node.childNodes].filter((t) => t.nodeType === Node.TEXT_NODE)
      runs.forEach((text, i) => {
        if (!originals.has(text)) originals.set(text, text.data)
        const part = parts[i] || ''
        if (text.data !== part) text.data = part
      })
    } else write(node, value)
  }

  // The glass letters are a mesh built once from two hidden text nodes.
  // Subscribe to the captured scene module as it loads, so the same renderer
  // can rebuild its own lettering when the visitor edits either name.
  let glass,
    glassTimer,
    glassText,
    glassModule,
    threeLoaded = false
  document.addEventListener(
    'load',
    (event) => {
      const chunks = window.webpackChunkanimaticss
      if (!Array.isArray(chunks) || event.target?.localName !== 'script' || glass) return
      if (/\/b-webgl\.[a-z0-9]+\.js(?:\?|$)/i.test(event.target.src)) {
        const modules = Object.keys(chunks.at(-1)?.[1] || {})
        if (modules.length === 1) glassModule = modules[0]
      } else if (/\/three\.[a-z0-9]+\.js(?:\?|$)/i.test(event.target.src)) threeLoaded = true
      else return
      if (!threeLoaded || !glassModule) return
      chunks.push([
        ['normie-text'],
        {},
        (load) => {
          let proto
          try {
            proto = load(glassModule)?.default?.prototype
          } catch {
            return
          }
          if (typeof proto?.createWords !== 'function' || typeof proto.rebuildWords !== 'function') return
          const create = proto.createWords
          proto.createWords = function (...args) {
            proto.createWords = create
            glass = this
            schedule()
            this.createWords = function (...params) {
              const words = glassWords()
              if (!words) return create.apply(this, params)
              // Limit the mesh to glyphs supported by this particular font. Keep
              // the complete Unicode name in the page for layout and accessibility.
              const current = words.map(([el]) => el.firstChild?.data)
              try {
                words.forEach(([el, text], i) => {
                  if (current[i] != null) el.firstChild.data = text
                })
                return create.apply(this, params)
              } finally {
                words.forEach(([el], i) => {
                  if (current[i] != null) el.firstChild.data = current[i]
                })
              }
            }
            return this.createWords(...args)
          }
        },
      ])
    },
    true,
  )
  function glassWords() {
    const glyphs = glass?.wordFont?.data?.glyphs
    if (!glyphs || !glass.scene || !contents?.slots.some((slot) => slot.textOnly)) return
    const nodes = [...document.querySelectorAll('.c-hero__text-1,.c-hero__text-2')]
    if (!nodes.length) return
    return nodes.map((el) => [
      el,
      [...el.textContent.toUpperCase().normalize('NFKD')]
        .filter((c) => glyphs[c]?.o && !/\s/u.test(c))
        .slice(0, 20)
        .join(''),
    ])
  }
  function refreshGlass() {
    const words = glassWords()
    if (!words) return
    const text = JSON.stringify(words.map(([, text]) => text))
    if (text === glassText) return
    glassText = text
    clearTimeout(glassTimer)
    glassTimer = setTimeout(() => {
      if (glass.scene && glass.wordFont) glass.rebuildWords()
    }, 160)
  }

  function applyTextSlots(slots, fields, edits) {
    const name = fields.name || ''
    const [first, ...rest] = name.split(/\s+/)
    const last = rest.join(' ')
    const formats = {
      firstName: first,
      lastName: last,
      copyright: '© ' + name,
      greeting: 'Hi, I’m ' + first + '.',
      logo: '</' + name.toLowerCase().replace(/\s/g, '') + '>',
      profileName: name.toLowerCase() + '.',
      intro: 'Hi, I’m ' + first + '!\n\n' + (fields.bio || ''),
      displayURL: (fields.profile || '').replace(/^https?:\/\//i, ''),
    }
    if (standalone && name) {
      const title = [name, fields.headline].filter(Boolean).join(' | ')
      if (document.title !== title) document.title = title
    }
    const active = Number(document.getElementById('wNum')?.textContent) || 1
    const deferred = []
    function apply(slot, el) {
      let key = slot.field
      let value = Object.hasOwn(edits, slot.id)
        ? edits[slot.id]
        : slot.omit
          ? ''
          : fields[key] && Object.hasOwn(formats, slot.format)
            ? formats[slot.format]
            : fields[key]
      if (active > 1 && el.matches('#wTitle,#wMeta,#wLine,#wLive,#wFrame,#wCta')) {
        const card = document.querySelectorAll('.w-card')[active - 1]
        const title = document.querySelectorAll('#wIndex li button span')[active - 1]
        if (el.matches('#wTitle,#wLive')) value = title?.textContent
        if (el.id === 'wMeta') value = card?.querySelector('.w-role')?.textContent
        if (el.id === 'wLine') value = card?.querySelector('.w-desc')?.textContent
        if (key === 'link1') key = 'link' + active
        if (active === 2 && el.matches('#wTitle,#wLive')) value = fields.title2
        if (active === 2 && el.id === 'wLine') value = fields.body2
      }
      if (!key && (el.matches('a[href^="tel:"],a[href^="mailto:"]') || destinations.has(el))) key = 'email'
      const contact = ['profile', 'email'].includes(key) || /^link\d+$/.test(key)
      if (el.localName === 'a' && contact) {
        const destination = fields[key]
        const href = !destination
          ? ''
          : key === 'email'
            ? 'mailto:' + encodeURIComponent(destination).replace('%40', '@')
            : /^https?:\/\//i.test(destination)
              ? destination
              : ''
        if (href && standalone) {
          if (el.getAttribute('href') !== href) el.setAttribute('href', href)
          if (el.getAttribute('rel') !== 'noopener noreferrer') el.setAttribute('rel', 'noopener noreferrer')
          destinations.set(el, href)
        } else {
          if (el.getAttribute('href') !== '#') el.setAttribute('href', '#')
          if (href) destinations.set(el, key)
          else destinations.delete(el)
        }
        // Keep icons and original button labels unless an explicit edit or
        // a printed address requires changing the visible text as well.
        if (
          !slot.omit &&
          !Object.hasOwn(edits, slot.id) &&
          slot.format !== 'displayURL' &&
          !/[@:]|www\./.test(slot.text)
        )
          return
      }
      if (value == null && !key) return
      paintText(el, value || '')
    }
    for (const slot of slots) {
      const node = nodes.get(slot.id)
      if (!node?.isConnected || !slot.textOnly || !['text', 'link'].includes(slot.kind)) continue
      // Render the captions used as slide data before their animated copies.
      if (node.id === 'wTitle' || node.id === 'wLine' || node.id === 'wMeta' || node.id === 'wLive')
        deferred.push([slot, node])
      else apply(slot, node)
    }
    for (const [slot, node] of deferred) apply(slot, node)
    if (glass) refreshGlass()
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
    const textOnly = slots.some((slot) => slot.textOnly)
    if (textOnly) applyTextSlots(slots, f, edits)
    else {
      try {
        updateVisuals?.(f)
      } catch {}
      if (!contents.designOnly) updateTicker(f)
    }
    for (const slot of textOnly ? [] : slots) {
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
      if (standalone || e.source !== parent || e.origin !== parentOrigin) return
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
      if (
        !editing &&
        e.isTrusted &&
        e.target.closest?.('#copyMail') &&
        contents?.slots.some((s) => s.textOnly)
      ) {
        e.preventDefault()
        e.stopImmediatePropagation()
        const address = contents.fields.email
        if (!address) return
        const status = document.getElementById('copyStatus')
        const done = (ok) => {
          if (status) status.textContent = ok ? 'Email copied.' : address
        }
        if (navigator.clipboard?.writeText)
          navigator.clipboard.writeText(address).then(
            () => done(true),
            () => done(false),
          )
        else done(false)
        return
      }
      if (target && editing && target.localName !== 'canvas') {
        e.preventDefault()
        e.stopImmediatePropagation()
        notify('select', target.dataset.normieId, target.dataset.normieField)
      } else if (anchor) {
        if (standalone && destinations.get(anchor) === anchor.getAttribute('href')) return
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
        notify('profile', id, destinations.get(anchor) || anchor.dataset.normieField)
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
      if (!standalone)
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
