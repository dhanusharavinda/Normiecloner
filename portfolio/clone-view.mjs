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
  <div class="veil" hidden><aside aria-label="Portfolio details"><button class="close" aria-label="Close details">×</button><div class="details"></div></aside></div>`
  const get = (selector) => root.querySelector(selector)
  const frame = document.createElement('iframe'),
    status = get('.status'),
    profile = get('.profile'),
    panel = get('.veil')
  const origin = new URL(descriptor.url).origin
  if (origin === location.origin) throw Error('A separate playback origin is required.')
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  frame.referrerPolicy = 'no-referrer'
  frame.title = 'Personalized website'
  let project,
    editing = false,
    timer,
    ready = false,
    loaded = false
  const toggle = (open, field) => {
    panel.hidden = !open
    profile.setAttribute('aria-expanded', String(open))
    if (open) {
      details()
      get('.close').focus()
      if (['link1', 'link2', 'profile', 'email'].includes(field)) {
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
    frame.contentWindow.postMessage(
      {
        normie: 'paint',
        fields: project.fields,
        slots: descriptor.slots,
        edits: project.edits || {},
        imageEdits: project.imageEdits || {},
        editing,
        focus,
      },
      origin,
    )
  }
  function receive(event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return
    const { normie, id, field } = event.data || {}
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
      toggle(true, link?.field || field)
    }
    if (normie === 'select' && editing) {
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
  frame.onload = () => {
    loaded = true
    send()
  }
  frame.src = descriptor.url
  root.insertBefore(frame, status)
  timer = setTimeout(() => {
    if (ready) return
    status.hidden = true
    hooks.warn?.(
      'This scene has not confirmed any editable elements yet. Check the preview before publishing.',
    )
  }, 15000)
  return {
    paint(next, mode) {
      project = next
      editing = !!mode
      host.style.setProperty('--ink', next.theme.ink)
      host.style.setProperty('--paper', next.theme.background)
      get('.profile span').textContent =
        (next.fields.name || 'Portfolio') + '  ·  ' + (next.fields.headline || 'View profile')
      if (!panel.hidden) details()
      send()
    },
    focus(id) {
      send(id)
    },
    destroy() {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      root.replaceChildren()
    },
  }
}
