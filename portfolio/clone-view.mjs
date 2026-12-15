// Trusted parent component shared between the live editor and the visitor page.
// The captured site receives display fields only. It cannot provide HTML,
// links, credentials, or field values back to the editor.
export function mountClone(host, descriptor, hooks = {}) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' })
  root.innerHTML = `<style>
    :host {display:block;position:relative;width:100%;height:100%;overflow:hidden;background:var(--paper,#15161a);color:var(--ink,#fff);font:15px/1.45 system-ui,sans-serif}
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    iframe{height:calc(100% - 42px);width:100%;border:0;display:block}
    .status{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;background:var(--paper,#15161a);padding:20px;text-align:center}
    button{color:inherit;background:none;border:0;cursor:pointer;font:inherit}
    .profile{height:42px;width:100%;padding:0 16px;justify-content:space-between;border-top:1px solid #8885;
      display:flex;align-items:center;gap:12px;background:var(--paper,#111);color:var(--ink,#fff);font-size:13px;font-weight:650;white-space:nowrap}
    .profile span{overflow:hidden;text-overflow:ellipsis}
    .profile::after{content:"Profile ↗";text-decoration:underline;text-underline-offset:3px}
    .veil{position:absolute;inset:0;background:#0006;display:flex;justify-content:flex-end}
    aside{height:100%;width:min(490px,100%);overflow:auto;background:var(--paper);color:var(--ink);padding:24px 28px 64px;overflow-wrap:anywhere}
    .close{float:right;border:1px solid currentColor;width:35px;height:35px;border-radius:50%;font-size:20px}
    h1{font-size:clamp(28px,4vw,48px);letter-spacing:-.05em;line-height:1.04;margin:44px 0 15px}
    h2{font-size:19px;margin:12px 0}
    h3{margin:28px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.08em}
    p{margin:6px 0 12px;white-space:pre-line}
    a{color:inherit;display:block;margin:10px 0;text-underline-offset:3px}
    img{max-height:300px;max-width:100%;margin:12px 0;object-fit:contain}
    [data-edit]{cursor:pointer}
    [data-edit]:hover{outline:2px solid #ff583c;outline-offset:3px}
  </style>
  <div class="status" role="status">Loading the interactive portfolio…</div>
  <button class="profile" aria-expanded="false"><span></span></button>
  <div class="veil" hidden><aside aria-label="Portfolio details"><button class="close" aria-label="Close details">×</button><a class="destination" target="_blank" rel="noopener noreferrer" hidden></a><div class="details"></div></aside></div>`
  const get = (selector) => root.querySelector(selector)
  // Hero colours can come from different backgrounds. Keep the profile
  // readable even when its sampled ink and paper are nearly equal.
  function luminance(hex) {
    const linear = [1, 3, 5].map((start) => {
      const channel = parseInt(hex.slice(start, start + 2), 16) / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  }
  const status = get('.status'),
    profile = get('.profile'),
    panel = get('.veil')
  let keys, frame, narrow, resizeTimer
  const origin = new URL(descriptor.url).origin
  if (origin === location.origin) throw Error('A separate playback origin is required.')
  let project,
    editing = false,
    selected = '',
    timer,
    ready = false,
    loaded = false
  const toggle = (open, field, id) => {
    panel.hidden = !open
    profile.setAttribute('aria-expanded', String(open))
    if (open) {
      details()
      get('.close').focus()
      // A captured script may request this panel, but only a real click on
      // the trusted parent's validated destination can leave the portfolio.
      const link = get('.destination')
      const destination = project.layers?.[id]?.href
      link.hidden = true
      link.removeAttribute('href')
      if (typeof destination === 'string' && /^https?:\/\//i.test(destination)) {
        link.href = destination
        link.textContent = 'Open ' + link.hostname + ' ↗'
        link.hidden = false
        link.focus()
      } else if (['link1', 'link2', 'profile', 'email'].includes(field)) {
        const link = get('[data-link="' + field + '"]')
        link?.scrollIntoView({ block: 'center' })
        link?.focus({ preventScroll: true })
      }
    } else profile.focus()
  }
  profile.onclick = () => toggle(true)
  get('.close').onclick = () => toggle(false)
  panel.onclick = (e) => {
    if (e.target === panel) toggle(false)
  }
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toggle(false)
  })
  function details() {
    const parent = get('.details')
    parent.replaceChildren()
    const f = project.fields
    function add(tag, field, label) {
      const value = f[field]
      if (!value) return
      const el = document.createElement(tag)
      if (tag === 'a') {
        if (field === 'email') el.href = 'mailto:' + encodeURIComponent(value).replaceAll('%40', '@')
        else {
          if (!/^https?:\/\//i.test(value)) return
          el.href = value
        }
        el.target = '_blank'
        el.dataset.link = field
        el.rel = 'noopener noreferrer'
        el.textContent = label || value
      } else if (tag === 'img') {
        if (!value.startsWith('data:image/jpeg;base64,')) return
        el.src = value
        el.alt = label || ''
      } else el.textContent = value
      if (hooks.select && editing) {
        el.dataset.edit = field
        el.onclick = (e) => {
          e.preventDefault()
          hooks.select(null, field)
        }
      }
      parent.append(el)
    }
    function heading(text) {
      const title = document.createElement('h3')
      title.textContent = text
      parent.append(title)
    }
    add('h1', 'name')
    add('h2', 'headline')
    if (f.role !== f.headline) add('p', 'role')
    add('img', 'portrait', f.name)
    add('p', 'bio')
    for (const key of project.theme.order) {
      if (key === 'projects') {
        if (f.title1 || f.title2) heading(f.section || 'Selected work')
        for (const n of [1, 2]) {
          add('h2', 'title' + n)
          add('img', 'photo' + n, f['alt' + n])
          add('p', 'body' + n)
          add('a', 'link' + n, 'View project ↗')
        }
      } else if (key === 'contact' && (f.email || f.profile)) {
        heading('Contact')
        add('a', 'email')
        add('a', 'profile', 'Professional profile ↗')
      } else if (['experience', 'education', 'skills'].includes(key) && f[key]) {
        heading(key)
        add('p', key)
      }
    }
  }
  function send(focus) {
    if (!project || !frame.contentWindow || !loaded) return
    const layers = {}
    for (const [id, layer] of Object.entries(project.layers || {})) {
      layers[id] = layer.href ? { ...layer, href: true } : layer
    }
    frame.contentWindow.postMessage(
      {
        normie: 'paint',
        fields: project.fields,
        slots: descriptor.slots,
        edits: project.edits || {},
        imageEdits: project.imageEdits || {},
        layers,
        designOnly: !!descriptor.designOnly,
        inspect: !!hooks.layers,
        selected,
        editing,
        focus,
      },
      origin,
    )
  }
  function receive(event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return
    const { normie, id, field } = event.data || {}
    if (normie === 'layers' && Array.isArray(event.data.layers)) hooks.layers?.(event.data.layers)
    if (normie === 'measure' && editing && id === selected) hooks.measure?.(id, event.data.metrics)
    if (normie === 'keys' && !keys && event.ports[0] && hooks.shortcut) {
      keys = event.ports[0]
      keys.onmessage = ({ data }) => {
        if (editing && root.activeElement === frame && document.activeElement === host) hooks.shortcut(data)
      }
    }
    if (normie === 'load' && !loaded) {
      loaded = true
      send()
    }
    if (normie === 'managed' && typeof field === 'string' && Object.hasOwn(project.fields, field)) {
      const slot = descriptor.slots.find((s) => s.id === id)
      if (slot) slot.managed = field
    }
    if (normie === 'ready' && !ready) {
      ready = true
      status.hidden = true
      hooks.ready?.()
    }
    if (normie === 'profile') {
      const link = descriptor.slots.find((s) => s.id === id)
      toggle(true, link?.field || field, typeof id === 'string' ? id : undefined)
    }
    if (normie === 'select' && editing) {
      if (hooks.inspect && hooks.inspect(id, field)) return
      const slot = descriptor.slots.find((s) => s.id === id)
      if (
        slot ||
        [
          'name',
          'headline',
          'bio',
          'skills',
          'email',
          'portrait',
          'title1',
          'title2',
          'role',
          'education',
          'experience',
        ].includes(field)
      )
        hooks.select?.(slot, field)
    }
  }
  window.addEventListener('message', receive)
  // Some captured scroll engines choose their timeline only at startup.
  // Reopen the local frame on a desktop/phone transition in the editor.
  // The trusted parent retains all edits, selection and undo history.
  function openFrame() {
    keys?.close()
    keys = undefined
    clearTimeout(timer)
    frame?.remove()
    ready = loaded = false
    status.hidden = false
    frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
    frame.referrerPolicy = 'no-referrer'
    frame.title = 'Personalized website'
    if (descriptor.designOnly || descriptor.textOnly) {
      profile.hidden = true
      frame.style.height = '100%'
    }
    frame.onload = (event) => {
      if (event.target !== frame) return
      loaded = true
      send()
    }
    frame.src = descriptor.url
    root.insertBefore(frame, status)
    narrow = host.clientWidth <= 768
    timer = setTimeout(() => {
      if (ready) return
      status.hidden = true
      hooks.warn?.(
        'This scene has not confirmed any editable elements yet. Check the preview before publishing.',
      )
    }, 15000)
  }
  openFrame()
  const previewSize =
    (hooks.layers || (descriptor.textOnly && hooks.select)) &&
    new ResizeObserver(() => {
      clearTimeout(resizeTimer)
      if (host.clientWidth && host.clientWidth <= 768 !== narrow) {
        resizeTimer = setTimeout(() => {
          if (host.isConnected && host.clientWidth && host.clientWidth <= 768 !== narrow) openFrame()
        }, 200)
      }
    })
  previewSize?.observe(host)
  return {
    paint(next, mode) {
      project = next
      editing = !!mode
      const bg = luminance(next.theme.background),
        fg = luminance(next.theme.ink)
      const contrast = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05)
      host.style.setProperty('--ink', contrast >= 4.5 ? next.theme.ink : bg > 0.179 ? '#000000' : '#ffffff')
      host.style.setProperty('--paper', next.theme.background)
      get('.profile span').textContent =
        (next.fields.name || 'Portfolio') + '  ·  ' + (next.fields.headline || 'View profile')
      if (!panel.hidden) details()
      send()
    },
    focus(id, scroll = true) {
      selected = id || ''
      send(scroll ? selected : undefined)
    },
    highlight(id) {
      if (editing && loaded) frame.contentWindow?.postMessage({ normie: 'highlight', id }, origin)
    },
    destroy() {
      previewSize?.disconnect()
      clearTimeout(resizeTimer)
      keys?.close()
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      root.replaceChildren()
    },
  }
}
