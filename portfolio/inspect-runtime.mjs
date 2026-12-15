// Serialized alongside installClone. All selectors and nodes are created in the
// sandbox. Only bounded descriptions and the user's selection leave the frame.
export function installInspector({ parentOrigin, nodes, schedule, write, restore, showImage }) {
  const post = (normie, data) => parent.postMessage({ normie, ...data }, parentOrigin)
  // Transfer before captured bundles load. A page script cannot simulate a
  // destructive editor shortcut by sending an ordinary window message.
  const keyboard = new MessageChannel()
  const sendKey = keyboard.port1.postMessage.bind(keyboard.port1)
  parent.postMessage({ normie: 'keys' }, parentOrigin, [keyboard.port2])
  const ids = new WeakMap()
  const originals = new WeakMap()
  const section = /^(main|section|article|header|footer|aside|nav)$/
  const skip =
    'script,style,link,meta,noscript,template,form,input,textarea,select,source,track,br,wbr,[contenteditable=true]'
  const clean = (s, max = 90) =>
    String(s || '')
      .slice(0, max * 2)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max)
  const added = new Map()
  const extra = new WeakSet()
  const proxies = new WeakMap()
  // A section can have a label outside any child element. Keep that label
  // separate so editing it never overwrites a card, link or animation.
  const owned = new WeakMap()
  function direct(el) {
    const text = []
    let count = 0
    for (let node = el.firstChild; node && count++ < 500; node = node.nextSibling) {
      if (node.nodeType === 3 && /\S/.test(node.data)) text.push(node)
    }
    return text
  }
  function writeOwn(el, value) {
    let runs = owned.get(el)
    if (!runs || runs.some(({ node }) => node.parentElement !== el)) {
      runs = direct(el).map((node) => {
        const text = node.data
        return {
          node,
          text,
          prefix: text.slice(0, text.length - text.trimStart().length),
          suffix: text.slice(text.trimEnd().length),
        }
      })
      if (!runs.length) {
        const node = document.createTextNode('')
        el.append(node)
        runs.push({ node, text: null, prefix: '', suffix: '' })
      }
      owned.set(el, runs)
    }
    for (const [i, { node, prefix, suffix }] of runs.entries()) {
      const next = i === 0 ? prefix + value + suffix : ''
      if (node.data !== next) node.data = next
    }
  }
  function restoreOwn(el) {
    if (!owned.has(el)) return restore(el)
    for (const { node, text } of owned.get(el)) {
      if (node.parentElement !== el) continue
      if (text == null) node.remove()
      else node.data = text
    }
    owned.delete(el)
  }
  // Keep the text displayed in the navigator separate from script contents,
  // form input and large serialized framework payloads in the captured HTML.
  function copy(el, limit = 2000) {
    if (!el) return ''
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let value = '',
      count = 0
    for (let n = walker.nextNode(); n && value.length < limit && count++ < 500; n = walker.nextNode()) {
      if (!n.parentElement.closest(skip + ',svg')) value += n.data.slice(0, limit - value.length)
    }
    return clean(value, limit)
  }
  let rows = new Map(),
    reverse = new WeakMap(),
    dirty = true,
    last = '',
    current,
    selected,
    hover,
    priority
  // Preserve the address across live reorder and subsequent edits. Ignore
  // injected siblings so the same address also resolves when published.
  function hash(path) {
    let a = 2166136261,
      b = 5381
    for (let i = 0; i < path.length; i++) {
      a = Math.imul(a ^ path.charCodeAt(i), 16777619)
      b = Math.imul(b, 33) ^ path.charCodeAt(i)
    }
    return 'n' + (a >>> 0).toString(36) + (b >>> 0).toString(36)
  }
  function describe(el, slot) {
    const tag = el.localName
    let kind = slot?.kind
    const heading = el.matches('h1,h2,h3,h4,h5,h6,[role=heading]')
    const directText =
      !added.has(ids.get(el)) &&
      (!slot || kind === 'image') &&
      !heading &&
      !el.matches('svg,video,img,object,iframe,canvas,embed,[data-normie-field]')
        ? direct(el)
        : []
    const mixed = directText.length && !!el.firstElementChild
    if (!kind) {
      if (tag === 'video') kind = 'video'
      else if (tag === 'canvas') kind = 'canvas'
      else if (/^(iframe|object|embed)$/.test(tag)) kind = 'embed'
      else if (tag === 'img' || tag === 'svg') kind = 'image'
      else if (tag === 'a' || el.getAttribute('role') === 'link') kind = 'link'
      else if (section.test(tag) || el.matches('[role=region],[role=banner],[role=contentinfo]'))
        kind = 'section'
      else if (
        el.matches('h1,h2,h3,h4,h5,h6,button,p,label,blockquote,figcaption,[role=heading]') ||
        (directText.length && !mixed) ||
        el.hasAttribute('data-normie-field')
      )
        kind = 'text'
      else kind = /url\(/i.test(getComputedStyle(el).backgroundImage) ? 'image' : 'group'
    }
    const label = clean(
      el.getAttribute('aria-label') ||
        el.getAttribute('alt') ||
        el.getAttribute('data-framer-name') ||
        el.title,
    )
    const detail = { kind, tag, label }
    if (
      !el.matches('img,svg,video,canvas,object,embed,iframe') &&
      (kind === 'image' || (kind !== 'group' && /url\(/i.test(getComputedStyle(el).backgroundImage)))
    )
      detail.background = true
    if (kind === 'video')
      Object.assign(detail, { controls: el.controls, autoplay: el.autoplay, muted: el.muted, loop: el.loop })
    if (directText.length && (mixed || kind === 'section' || kind === 'image')) {
      detail.ownText = true
      detail.text = clean(directText.map((node) => node.data.slice(0, 2000)).join(' '), 2000)
      detail.label ||= clean(detail.text)
    } else if (
      kind === 'text' ||
      kind === 'link' ||
      (kind === 'section' && el.hasAttribute('data-normie-added'))
    ) {
      detail.text = slot?.text ? clean(slot.text, 2000) : copy(el)
      detail.label ||= clean(detail.text)
      if (
        !slot &&
        !el.hasAttribute('data-normie-field') &&
        (!detail.text || el.querySelector('h1,h2,h3,h4,h5,h6,article,form,canvas,video'))
      ) {
        detail.ownText = true
        detail.text = ''
      }
    }
    if (kind === 'group' || kind === 'section') {
      const name = (el.id + ' ' + el.getAttribute('class')).match(
        /\b(hero|navigation|nav|menu|header|work|project|contact|about|services|team|carousel|gallery|card|footer|intro|portfolio|skills|social|ticker|marquee|slider|list|grid|container|column)s?\b/i,
      )?.[0]
      if (kind === 'section') detail.label ||= copy(el.querySelector('h1,h2,h3,h4'), 90)
      if (name) detail.label ||= name[0].toUpperCase() + name.slice(1)
      if (!detail.label && tag === 'picture') detail.label = 'Picture'
    }
    if (!detail.label)
      detail.label = {
        video: 'Video',
        canvas: 'Canvas',
        embed: 'Embedded media',
        image: tag === 'svg' ? 'Illustration' : tag === 'img' ? 'Image' : 'Background',
        section: tag === 'section' ? 'Section' : tag[0].toUpperCase() + tag.slice(1),
        text: 'Text',
        link: 'Link',
        group: 'Group',
      }[kind]
    return detail
  }
  function scan() {
    dirty = false
    const old = rows
    rows = new Map()
    reverse = new WeakMap()
    const slots = new Map(current.slots.map((s) => [nodes.get(s.id), s]))
    let count = 0
    function visit(parent, parentId, prefix, depth, inline) {
      if (depth > 48) return
      const ordinals = new Map()
      for (let el = parent.firstElementChild; el && ++count <= 7500; el = el.nextElementSibling) {
        const tag = el.localName
        if (extra.has(el) || el.matches(skip)) continue
        const ordinal = (ordinals.get(tag) || 0) + 1
        if (!added.has(ids.get(el))) ordinals.set(tag, ordinal)
        const path = prefix + '/' + tag + ':' + ordinal
        const slot = slots.get(el)
        // A heading split into animated glyphs is one target. Retain its
        // nested links, images and explicitly mapped children.
        if (
          inline &&
          !slot &&
          !el.hasAttribute('data-normie-field') &&
          !el.hasAttribute('role') &&
          el.matches('span,b,i,em,strong,div,u,small') &&
          !/url\(/i.test(el.firstChild ? el.style.backgroundImage : getComputedStyle(el).backgroundImage)
        ) {
          visit(el, parentId, path, depth + 1, true)
          continue
        }
        let id = slot?.id || ids.get(el) || hash(path)
        if (!slot && (rows.has(id) || (old.get(id)?.el?.isConnected && old.get(id).el !== el))) {
          let n = 1
          while (rows.has(id) || old.get(id)?.el?.isConnected) id = hash(path + ':' + n++)
        }
        ids.set(el, id)
        const detail = originals.get(el) || describe(el, slot)
        originals.set(el, detail)
        const field = clean(el.dataset.normieField || slot?.managed || slot?.field, 32)
        const info = {
          id,
          parent: parentId,
          ...detail,
          canMove:
            (!parentId || rows.get(parentId)?.el === parent) &&
            !parent.matches('picture,svg,video,audio,table,thead,tbody,tr,select'),
        }
        if (field) info.field = field
        rows.set(id, { el, info })
        reverse.set(el, id)
        if (!el.matches('canvas,iframe,object,embed,img,svg,video'))
          visit(
            el,
            id,
            path,
            depth + 1,
            !info.ownText &&
              (info.kind === 'text' || (info.kind === 'link' && !el.querySelector('h1,h2,h3,h4,p,article'))),
          )
      }
    }
    visit(document.body, '', 'body', 0, false)
  }
  function announce() {
    if (!current.inspect) return
    const keep = new Set()
    const include = (id) => {
      if (!id || !rows.has(id) || keep.has(id) || keep.size >= 750) return
      include(rows.get(id).info.parent)
      if (keep.size < 750) keep.add(id)
    }
    include(priority)
    include(current.selected)
    for (const id of Object.keys(current.layers || {})) include(id)
    for (const slot of current.slots) include(slot.id)
    for (const { info } of rows.values())
      if (['video', 'embed', 'canvas', 'section'].includes(info.kind)) include(info.id)
    for (const { info } of rows.values()) if (info.kind !== 'group') include(info.id)
    for (const { info } of rows.values()) include(info.id)
    const layers = []
    for (const [id, row] of rows) if (keep.has(id)) layers.push(row.info)
    const next = JSON.stringify(layers)
    if (last !== next) {
      last = next
      post('layers', { layers })
    }
  }

  function addNodes(layers) {
    let changed = false
    const additions = Object.entries(layers)
      .filter(([id, o]) => /^a[a-f0-9]{12}$/.test(id) && o?.add)
      .slice(0, 40)
    for (const [id, el] of added) {
      if (!el.isConnected || !layers[id]?.add || layers[id].add.tag !== el.localName) {
        el.remove()
        added.delete(id)
        changed = true
      }
    }
    const unresolved = new Map(additions)
    // An inserted block may in turn anchor another one. Skip invalid and
    // cyclic chains instead of repeatedly rebuilding them on every paint.
    for (let pass = 0; pass < additions.length && unresolved.size; pass++) {
      let progress = false
      for (const [id, { add, text }] of unresolved) {
        if (added.has(id)) {
          unresolved.delete(id)
          continue
        }
        const target = added.get(add.after) || rows.get(add.after)?.el
        if (!target?.isConnected || !/^(p|h2|a|img|video|section)$/.test(add.tag)) continue
        const el = document.createElement(add.tag)
        el.dataset.normieAdded = id
        if (add.tag === 'a') el.setAttribute('href', '#')
        if (add.tag === 'video' || add.tag === 'img') {
          el.style.cssText = 'max-width:100%;height:auto;display:block'
        } else el.textContent = String(text || '')
        ids.set(el, id)
        added.set(id, el)
        target.after(el)
        unresolved.delete(id)
        progress = changed = true
      }
      if (!progress) break
    }
    return changed
  }
  const natural = new Map()
  function order(layers) {
    const parents = new Map()
    for (const [id, { el, info }] of rows) {
      if (!info.canMove) continue
      const parent = el.parentElement
      if (!parents.has(parent)) parents.set(parent, [])
      parents.get(parent).push(id)
    }
    let changed = false
    for (const parent of natural.keys()) if (!parents.has(parent)) natural.delete(parent)
    for (const [parent, children] of parents) {
      const explicit = children.some((id) => Number.isInteger(layers[id]?.order))
      if (!explicit && !natural.has(parent)) continue
      if (!natural.has(parent)) natural.set(parent, children)
      const base = new Map(natural.get(parent).map((id, i) => [id, i]))
      const rank = (id) => layers[id]?.order ?? base.get(id) ?? children.length
      const sorted = children.slice().sort((a, b) => rank(a) - rank(b))
      if (!explicit) natural.delete(parent)
      // Only move the affected children. Comments hold their places around
      // scripts and unrelated nodes. moveBefore preserves running media.
      const moving = []
      for (let i = 0; i < children.length; i++)
        if (children[i] !== sorted[i]) {
          const anchor = document.createComment('')
          rows.get(children[i]).el.before(anchor)
          moving.push([rows.get(sorted[i]).el, anchor])
        }
      for (const [el, anchor] of moving) {
        if (parent.moveBefore) parent.moveBefore(el, anchor)
        else parent.insertBefore(el, anchor)
        anchor.remove()
        changed = true
      }
    }
    return changed
  }

  const allowed = new Set(
    'color backgroundColor fontSize fontWeight fontFamily fontStyle textAlign textTransform lineHeight letterSpacing width height maxWidth minWidth minHeight maxHeight marginTop marginBottom marginLeft marginRight paddingTop paddingBottom paddingLeft paddingRight borderRadius borderWidth borderStyle borderColor objectFit objectPosition opacity gap display flexDirection flexWrap justifyContent alignItems alignSelf gridTemplateColumns boxShadow animationPlayState scale rotate overflow aspectRatio'.split(
      ' ',
    ),
  )
  const styles = new WeakMap()
  const sides = ['top', 'right', 'bottom', 'left']
  const needsBox = [
    'width',
    'height',
    'min-width',
    'min-height',
    'max-width',
    'max-height',
    'aspect-ratio',
    'scale',
    'rotate',
    'margin-top',
    'margin-bottom',
  ]
  const replaced = 'img,video,audio,svg,canvas,iframe,object,embed'
  // A page may rewrite inline styles every animation frame. Wake up only if
  // one of the properties the user actually edited has changed.
  const watch = new MutationObserver((records) => {
    for (const { target, attributeName } of records) {
      if (attributeName !== 'style') return schedule()
      for (const [prop, saved] of styles.get(target) || []) {
        if (
          target.style.getPropertyValue(prop) !== saved.rendered ||
          target.style.getPropertyPriority(prop) !== 'important'
        )
          return schedule()
      }
    }
  })
  function style(el, values, hidden) {
    const saved = styles.get(el) || new Map()
    const active = new Set()
    function set(prop, value) {
      active.add(prop)
      const css = el.style
      if (!saved.has(prop))
        saved.set(prop, {
          original: css.getPropertyValue(prop),
          priority: css.getPropertyPriority(prop),
          computed:
            prop === 'display' || /^border-.+-style$/.test(prop)
              ? getComputedStyle(el).getPropertyValue(prop)
              : undefined,
        })
      const state = saved.get(prop)
      if (
        state.value !== value ||
        state.rendered !== css.getPropertyValue(prop) ||
        css.getPropertyPriority(prop) !== 'important'
      ) {
        css.setProperty(prop, value, 'important')
        state.value = value
        state.rendered = css.getPropertyValue(prop)
      }
    }
    for (const [key, value] of Object.entries(values || {})) {
      if (
        !allowed.has(key) ||
        typeof value !== 'string' ||
        value.length > 180 ||
        /[;<>{}\\]|(?:url|var|attr|src|expression)\s*\(/i.test(value) ||
        (hidden && key === 'display')
      )
        continue
      const prop = key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
      // Saving longhands separately preserves mixed source values and !important
      // priorities when a slider or a whole layer is reset.
      if (['border-width', 'border-style', 'border-color'].includes(prop)) {
        for (const side of sides) set('border-' + side + prop.slice(6), value)
      } else if (prop === 'border-radius') {
        for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right'])
          set('border-' + corner + '-radius', value)
      } else if (prop === 'gap') {
        set('row-gap', value)
        set('column-gap', value)
      } else if (prop === 'overflow') {
        set('overflow-x', value)
        set('overflow-y', value)
      } else if (prop === 'object-fit' && !el.matches(replaced)) {
        const fit = {
          cover: 'cover',
          contain: 'contain',
          fill: '100% 100%',
          none: 'auto',
          'scale-down': 'contain',
        }
        if (Object.hasOwn(fit, value)) {
          set('background-size', fit[value])
          set('background-repeat', 'no-repeat')
        }
      } else if (prop === 'object-position' && !el.matches(replaced)) {
        set('background-position-x', ['left', 'right'].includes(value) ? value : 'center')
        set('background-position-y', ['top', 'bottom'].includes(value) ? value : 'center')
      } else set(prop, value)
    }
    const original = (prop) => saved.get(prop)?.computed ?? getComputedStyle(el).getPropertyValue(prop)
    if (!hidden && !active.has('display')) {
      if (active.has('grid-template-columns')) set('display', 'grid')
      else if (active.has('flex-direction') || active.has('flex-wrap')) set('display', 'flex')
      else if (needsBox.some((p) => active.has(p)) && !el.matches(replaced)) {
        const display = original('display')
        if (display === 'inline') set('display', 'inline-block')
        if (display === 'contents') set('display', 'block')
      }
    }
    if (
      active.has('border-top-width') &&
      !active.has('border-top-style') &&
      parseFloat(values.borderWidth) > 0
    ) {
      for (const side of sides) {
        const prop = 'border-' + side + '-style'
        if (['none', 'hidden'].includes(original(prop))) set(prop, 'solid')
      }
    }
    if (hidden) set('display', 'none')
    for (const [prop, s] of saved) {
      if (active.has(prop)) continue
      el.style.setProperty(prop, s.original, s.priority)
      saved.delete(prop)
    }
    if (saved.size) styles.set(el, saved)
    else styles.delete(el)
  }
  const paused = new WeakSet()
  function stop(el) {
    if (!el.paused) {
      paused.add(el)
      el.pause()
    }
  }
  window.addEventListener(
    'play',
    (e) => {
      if (
        e.target instanceof HTMLMediaElement &&
        e.target.closest('[data-normie-removed],[data-normie-still]')
      )
        stop(e.target)
    },
    true,
  )
  function hide(el, hidden) {
    const removed = el.hasAttribute('data-normie-removed')
    if (!hidden && !removed) return
    el.toggleAttribute('data-normie-removed', !!hidden)
    const media = el.matches('video,audio') ? [el] : el.querySelectorAll('video,audio')
    for (const item of media) {
      if (hidden) stop(item)
      else if (paused.has(item) && !item.closest('[data-normie-removed],[data-normie-still]')) {
        paused.delete(item)
        item.play().catch(() => {})
      }
    }
  }
  const videoState = new WeakMap()
  function setAttr(el, name, value) {
    if (value == null) {
      if (el.hasAttribute(name)) el.removeAttribute(name)
    } else if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }
  function video(el, opts, poster) {
    const src = /^[a-f0-9]{32}$/.test(opts.video || '') ? '/__normie-video/' + opts.video : ''
    const still = !!poster && !src
    const keys = ['controls', 'autoplay', 'loop', 'muted']
    const reset = !src && !still && !keys.some((key) => typeof opts[key] === 'boolean')
    let saved = videoState.get(el)
    if (!saved && reset) return
    if (!saved) {
      const original = {}
      for (const key of ['src', 'poster', 'data-src', 'preload', 'playsinline', ...keys])
        original[key] = el.getAttribute(key)
      saved = { original, muted: el.muted, playing: !el.paused, sources: new Map() }
      videoState.set(el, saved)
    }
    const original = saved.original
    const changed = saved.src !== src || saved.still !== still
    el.toggleAttribute('data-normie-still', still)
    if (still) stop(el)
    if (src || still) {
      setAttr(el, 'data-src', null)
      setAttr(el, 'poster', still ? poster : null)
      setAttr(el, 'preload', still ? 'none' : 'metadata')
      setAttr(el, 'playsinline', '')
    } else for (const key of ['poster', 'data-src', 'preload', 'playsinline']) setAttr(el, key, original[key])
    if (still) {
      for (const source of el.querySelectorAll('source')) {
        if (!saved.sources.has(source)) saved.sources.set(source, source.getAttribute('src'))
        setAttr(source, 'src', null)
      }
    } else {
      for (const [source, url] of saved.sources) setAttr(source, 'src', url)
      saved.sources.clear()
    }
    for (const key of keys) {
      const fallback = src && (key === 'muted' || key === 'controls') ? true : original[key] !== null
      const enabled = still ? false : (opts[key] ?? fallback)
      setAttr(el, key, enabled ? (original[key] ?? '') : null)
    }
    const muted = still || (opts.muted ?? (!!src || saved.muted))
    if (el.muted !== muted && (changed || saved.choice !== opts.muted || reset)) el.muted = muted
    if (!el.autoplay && saved.autoplay) el.pause()
    const url = src || (still ? null : original.src)
    if (el.getAttribute('src') !== url || (changed && (still || saved.still))) {
      setAttr(el, 'src', url)
      el.load()
    }
    if (
      ((el.autoplay && (changed || !saved.autoplay)) || (reset && saved.playing)) &&
      !el.closest('[data-normie-removed],[data-normie-still]')
    )
      el.play().catch(() => {})
    if (reset) videoState.delete(el)
    else Object.assign(saved, { src, still, autoplay: el.autoplay, choice: opts.muted })
  }
  // An embedded document cannot be written into. Keep its original node
  // intact, place a local media sibling next to it and undo both together.
  const substitutes = new Map()
  function substitute(el, opts, image) {
    let proxy = substitutes.get(el)
    const tag = opts.video ? 'video' : image ? 'img' : ''
    if (proxy && (!tag || proxy.localName !== tag || !el.isConnected)) {
      proxy.remove()
      substitutes.delete(el)
      proxy = null
    }
    if (!tag || !el.isConnected) return
    if (!proxy) {
      proxy = document.createElement(tag)
      extra.add(proxy)
      proxies.set(proxy, el)
      substitutes.set(el, proxy)
      proxy.style.cssText = 'display:block;max-width:100%;object-fit:cover'
      proxy.width = el.offsetWidth || 640
      proxy.height = el.offsetHeight || 360
    }
    if (el.nextElementSibling !== proxy) el.after(proxy)
    return proxy
  }
  const altText = new WeakMap()
  const typography = [
    'fontSize',
    'fontFamily',
    'fontStyle',
    'fontWeight',
    'lineHeight',
    'color',
    'letterSpacing',
    'textTransform',
    'textAlign',
  ]
  let previous = new Map()
  function before(data) {
    watch.disconnect()
    for (const [id, { el, changes }] of previous) {
      if (typeof changes.text === 'string' && typeof data.layers?.[id]?.text !== 'string') restoreOwn(el)
      if (
        altText.has(el) &&
        (typeof data.layers?.[id]?.alt !== 'string' ||
          changes.image !== data.layers?.[id]?.image ||
          current.imageEdits?.[id] !== data.imageEdits?.[id])
      ) {
        setAttr(el, 'alt', altText.get(el))
        altText.delete(el)
      }
    }
    current = data
  }
  function apply(el, info, opts) {
    const { id, kind } = info
    const f = current.fields
    const image = opts.image?.startsWith('data:image/jpeg;base64,')
      ? opts.image
      : ['portrait', 'photo1', 'photo2'].includes(opts.image)
        ? f[opts.image]
        : ''
    const proxy = kind === 'canvas' || kind === 'embed' ? substitute(el, opts, image) : null
    const target = proxy || el
    const hidden = !!opts.hidden || (opts.image === 'hide' && ['video', 'embed', 'canvas'].includes(kind))
    if (proxy) {
      style(el, null, true)
      hide(el, true)
    }
    hide(target, hidden)
    style(target, opts.style, hidden)
    // Animated headings and buttons often set their own type on each word
    // or letter. Stop at independently selectable descendants.
    if (
      (kind === 'text' || kind === 'link') &&
      typography.some((key) => opts.style?.[key] || previous.get(id)?.changes.style?.[key])
    ) {
      const inherit = Object.fromEntries(typography.filter((k) => opts.style?.[k]).map((k) => [k, 'inherit']))
      const wrappers = new Set([el])
      for (const child of Array.from(el.querySelectorAll('div,span,b,strong,i,em,small,u')).slice(0, 500)) {
        if (reverse.has(child) || !wrappers.has(child.parentElement)) continue
        wrappers.add(child)
        style(child, inherit, false)
      }
    }
    if (target.localName === 'video') video(target, opts, image)
    else if (proxy) {
      setAttr(proxy, 'src', image)
      setAttr(proxy, 'alt', opts.alt || '')
    } else if (!id.startsWith('e') || kind !== 'image') {
      if (opts.image || previous.get(id)?.changes.image) showImage(el, '', f, opts.image)
    }
    if (el.localName === 'svg' && el.hasAttribute('data-normie-vector')) {
      const photo = el.querySelector(':scope > image[data-normie-layer]')
      const pos = opts.style?.objectPosition
      const fit = opts.style?.objectFit
      const x = pos === 'left' ? 'Min' : pos === 'right' ? 'Max' : 'Mid'
      const y = pos === 'top' ? 'Min' : pos === 'bottom' ? 'Max' : 'Mid'
      const mode = fit === 'contain' || fit === 'scale-down' ? 'meet' : 'slice'
      if (photo)
        setAttr(photo, 'preserveAspectRatio', fit === 'fill' ? 'none' : 'x' + x + 'Y' + y + ' ' + mode)
    }
    if (el.localName === 'img' && typeof opts.alt === 'string') {
      if (!altText.has(el)) altText.set(el, el.getAttribute('alt'))
      setAttr(el, 'alt', opts.alt)
    }
    if (typeof opts.text === 'string') {
      if (added.has(id)) {
        if (el.textContent !== opts.text) el.textContent = opts.text
      } else if (info.ownText) writeOwn(el, opts.text)
      else if (kind === 'text' || kind === 'link') write(el, opts.text)
    }
    const attrs = []
    if (styles.has(target)) attrs.push('style')
    if (target.localName === 'video' && (opts.video || opts.image)) attrs.push('src', 'poster', 'data-src')
    if (typeof opts.alt === 'string') attrs.push('alt')
    if (attrs.length) watch.observe(target, { attributeFilter: attrs })
    if (proxy) watch.observe(el, { attributeFilter: ['style'] })
  }
  function paint() {
    const layers = current.layers || {}
    if (!current.inspect && !Object.keys(layers).length && !previous.size && !added.size && !natural.size)
      return false
    const scanNeeded = dirty || !rows.size
    if (scanNeeded) scan()
    const inserted = addNodes(layers)
    if (inserted) scan()
    const moved =
      (natural.size || Object.values(layers).some((o) => Number.isInteger(o.order))) && order(layers)
    if (moved) scan()
    for (const [el, sub] of substitutes)
      if (!el.isConnected) {
        sub.remove()
        substitutes.delete(el)
      }
    const next = new Map()
    for (const id of new Set([...Object.keys(layers), ...previous.keys()])) {
      const row = rows.get(id)
      if (!row) continue
      const { el, info } = row
      apply(el, info, layers[id] || {})
      if (layers[id]) next.set(id, { el, changes: layers[id] })
    }
    previous = next
    if (scanNeeded || inserted || moved || !last) announce()
    select(current.editing ? current.selected : '')
    if (!current.editing) highlight(null)
    return !!rows.size
  }

  function element(id) {
    const el = rows.get(id)?.el
    return substitutes.get(el) || el
  }
  function select(id) {
    const el = element(id)
    if (selected === el) return
    selected?.removeAttribute('data-normie-selected')
    selected = el
    selected?.setAttribute('data-normie-selected', '')
  }
  function highlight(el) {
    if (hover === el) return
    hover?.removeAttribute('data-normie-hover')
    hover = el
    hover?.setAttribute('data-normie-hover', '')
  }
  function pick(e) {
    if (!current?.editing || !current.inspect) return
    let node = e.target
    for (; node && node !== document.body; node = node.parentElement) {
      const id = reverse.get(proxies.get(node) || node)
      if (id) return id
    }
  }
  function choose(id) {
    priority = id
    announce()
    select(id)
    post('select', { id, field: rows.get(id).info.field })
  }
  // An embedded document consumes its own click. Focus still identifies
  // which embed was selected, without reading that document.
  window.addEventListener('blur', () => {
    if (!current?.editing || !current.inspect) return
    requestAnimationFrame(() => {
      const el = document.activeElement
      const id = reverse.get(el)
      if (current?.editing && id && el.localName === 'iframe') choose(id)
    })
  })
  for (const name of ['pointerdown', 'mousedown', 'touchstart']) {
    window.addEventListener(
      name,
      (e) => {
        if (pick(e)) e.stopImmediatePropagation()
      },
      true,
    )
  }
  window.addEventListener(
    'pointerover',
    (e) => {
      if (current?.editing) highlight(element(pick(e)))
    },
    true,
  )
  window.addEventListener(
    'pointerout',
    (e) => {
      if (!e.relatedTarget) highlight(null)
    },
    true,
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted || !current?.editing || !current.inspect || e.isComposing) return
      const code = e.key.toLowerCase(),
        mod = e.ctrlKey || e.metaKey
      const key =
        mod && code === 'z'
          ? e.shiftKey
            ? 'redo'
            : 'undo'
          : mod && code === 'y'
            ? 'redo'
            : e.altKey && code === 'arrowup'
              ? 'parent'
              : !mod && !e.altKey && (code === 'delete' || code === 'escape')
                ? code
                : ''
      if (!key) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!e.repeat) sendKey(key)
    },
    true,
  )
  return {
    before,
    paint,
    changed(records) {
      if (dirty || !records) {
        dirty = true
        return
      }
      for (const record of records) {
        if (
          record.type === 'childList' &&
          [record.addedNodes, record.removedNodes].some((list) =>
            Array.prototype.some.call(list, (node) => node.nodeType === 1),
          )
        ) {
          dirty = true
          break
        }
        // A lazy component sometimes mounts empty and supplies its first
        // text later. Keep the first meaningful label through animation.
        const el = record.target.nodeType === 1 ? record.target : record.target.parentElement
        const info = originals.get(el)
        if (
          info &&
          !info.text &&
          !owned.has(el) &&
          (['group', 'text', 'link'].includes(info.kind) || info.kind === 'section' || info.background) &&
          direct(el).length
        ) {
          originals.delete(el)
          dirty = true
        }
      }
    },
    element,
    highlight(id) {
      if (current?.editing && current.inspect) highlight(element(id))
    },
    click(e) {
      if (dirty && current?.editing && current.inspect) {
        scan()
        announce()
      }
      const id = pick(e)
      if (!id) return false
      e.preventDefault()
      e.stopImmediatePropagation()
      choose(id)
      return true
    },
    id(el) {
      return reverse.get(el)
    },
  }
}
