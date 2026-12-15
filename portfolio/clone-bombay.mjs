// Older Framer exports still have the responsive artwork in the React snapshot.
// Read local image references only. The JSX from an archive is never evaluated.
export function bombayAssets(jsx = '') {
  const faces = [],
    images = []
  if (typeof jsx !== 'string' || jsx.length > 2_000_000) return { faces, images }
  const local = /^\/assets\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:png|jpe?g|webp|avif)$/i
  for (const match of jsx.matchAll(
    /className=\{"ffg-face"\}[^>]{0,1500}?backgroundImage:\s*'url\("([^"]{1,100})"/g,
  )) {
    if (local.test(match[1])) faces.push(match[1])
    if (faces.length === 24) break
  }
  for (const match of jsx.matchAll(/<img\b[^>]{0,3000}?\bsrc=\{\s*"([^"]{1,100})"/g)) {
    if (local.test(match[1])) images.push(match[1])
    if (images.length === 64) break
  }
  return { faces, images }
}

// Injected into the isolated playback frame. The parent owns update scheduling.
export function bombayVisuals(assets = {}) {
  const slots = new WeakMap()
  const { faces = [], images = [] } = assets
  const all = (selector, root = document) => root.querySelectorAll(selector)
  function attr(node, key, value) {
    if (node.getAttribute(key) !== value) node.setAttribute(key, value)
  }
  function field(node, key) {
    attr(node, 'data-normie-field', key)
  }
  function write(node, value) {
    if (node?.nodeType === 3 && node.data !== value) node.data = value
  }
  // Keep the Framer word and glyph nodes intact. They carry per-letter reveal
  // effects. An unusually long word can share its last available glyph.
  function paragraph(node, value) {
    field(node, 'bio')
    if (node.textContent.replace(/\s+/g, ' ').trim() === value) return
    const words = value.split(' ')
    // Paragraph separators in this capture are standalone nonbreaking spaces.
    const groups = [...node.children].filter((group) => {
      if (group.childElementCount) return true
      write(group.firstChild, '')
      return false
    })
    if (!groups.length) return write(node.firstChild, value)
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i]
      const word = i === groups.length - 1 ? words.slice(i).join(' ') : words[i] || ''
      const letters = Array.from(word)
      const glyphs = group.children
      for (let j = 0; j < glyphs.length; j++) {
        write(glyphs[j].firstChild, j === glyphs.length - 1 ? letters.slice(j).join('') : letters[j] || '')
      }
      write(group.lastChild, i + 1 < words.length && i + 1 < groups.length ? '\u00a0' : '')
    }
  }
  function identify(text) {
    switch (text.trim().toUpperCase()) {
      case 'BOMBAY':
        return 'first'
      case 'DREAMER':
        return 'last'
      case 'BOMBAYDREAMER':
      case 'ATHARV KHATRI':
        return 'name'
      case 'I LOVE GRAPHIC DESIGN':
        return 'headline'
      case 'CREATIVE DIRECTOR':
        return 'role'
      case 'VISUAL DESIGNER':
        return 'focus1'
      case 'VISUAL STORYTELLER':
        return 'focus2'
      case 'ARE YOU READY TO BE A BOMBAY DREAMER?':
        return 'contact'
      case 'WEBSITE MADE BY ATHARV KHATRI.':
        return 'credit'
    }
    if (/^workwithbombaydreamer(?:@\S+|\.com)$/i.test(text)) return 'email'
    if (/^✦\s*atharv khatri/i.test(text)) return 'circle'
    if (/^©\s*(?:\d{4}\s*)?bombay\s*dreamer\.?$/i.test(text)) return 'copyright'
  }
  function localImage(img, path) {
    if (!path || img.hasAttribute('data-normie-photo')) return
    if (img.hasAttribute('srcset')) img.removeAttribute('srcset')
    attr(img, 'src', path)
  }
  // Only for the saved SSR capture whose Framer runtime was not bundled.
  // Native playback with a local module keeps control of all animation.
  function recover(fields) {
    const external = document.querySelector('script[type="module"][src^="https://framerusercontent.com/"]')
    if (
      !external ||
      !document.querySelector('.framer-1i6only-container [data-framer-name="Start"]') ||
      !document.querySelector('.framer-nyf3f8')
    )
      return
    attr(document.documentElement, 'data-normie-static-framer', '')
    for (const list of all('.ffg-list')) {
      all('.ffg-item', list).forEach((item, index) => {
        if (!faces[index]) return
        const url = 'url("' + faces[index] + '")'
        for (const side of all('.ffg-face', item)) {
          if (side.style.backgroundImage !== url) side.style.backgroundImage = url
        }
      })
    }
    for (const icon of all('.framer-57yhhc img')) localImage(icon, images[1])
    // Mobile uses separate image holders instead of the desktop carousel.
    if (faces.length)
      for (const hero of all('.framer-qgci10')) {
        all('figure img', hero).forEach((img, i) => localImage(img, faces[i % faces.length]))
      }
    if (!fields) {
      for (const img of all('.framer-dmsw1k > [data-framer-background-image-wrapper] img'))
        localImage(img, images[0])
      return
    }
    attr(document.documentElement, 'data-normie-matched', '')
    // The static desktop list already contains the art for each row. Its
    // responsive duplicates depend on the missing Framer code, so expose the
    // same original rows at narrow widths instead of leaving empty sections.
    const rows = all('.framer-v0bq64 > div')
    const photo = (value) => (/^data:image\/jpeg;base64,\/9j\/[a-z0-9+/]+=*$/i.test(value || '') ? value : '')
    const portrait = photo(fields.portrait)
    document.documentElement.toggleAttribute('data-normie-portrait', !!portrait)
    for (const img of all('.framer-1trk8uz img')) {
      field(img, 'portrait')
      if (portrait) localImage(img, portrait)
      else if (img.getAttribute('src')?.startsWith('data:image/')) img.removeAttribute('src')
    }
    let active = 0
    rows.forEach((row, i) => {
      const n = i + 1
      const picture = photo(fields['photo' + n])
      const visible = n <= 2 && !!(fields['title' + n] || fields['body' + n] || picture)
      row.toggleAttribute('data-normie-item', visible)
      row.toggleAttribute('data-normie-picture', !!picture)
      if (!visible) {
        row.querySelector('img[data-normie-field][src^="data:image/"]')?.removeAttribute('src')
        return
      }
      active++
      for (const [selector, key] of [
        ['h2', 'title' + n],
        ['.framer-8yuatt p', 'body' + n],
      ]) {
        const node = row.querySelector(selector)
        if (!node) continue
        field(node, key)
        write(node.firstChild, fields[key] || '')
      }
      all('img', row).forEach((img, j) => {
        field(img, 'photo' + n)
        localImage(img, !j && picture ? picture : images[3 + 3 * i + j])
      })
    })
    document.documentElement.toggleAttribute('data-normie-projects', !!active)
    for (const section of all('.framer-1eu9cvv')) {
      const entries = ['experience', 'education'].filter((key) => fields[key])
      all('p:has(strong)', section).forEach((el, i) => {
        const key = entries[i]
        field(el, key || 'experience')
        el.hidden = !key
        write(el.firstChild, key ? fields[key] : '')
        write(el.querySelector('strong').firstChild, '')
        if (el.lastChild !== el.firstChild) write(el.lastChild, '')
      })
    }
    const skills = (fields.skills || '')
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    for (const list of all('.framer-1rn4kub')) {
      all('p', list).forEach((el, i) => {
        field(el, 'skills')
        write(el.firstChild, skills[i] || '')
      })
    }
  }
  // The hero wordmark is a single raster image. Keep the existing image
  // wrapper and give its two halves the same bold and italic treatment.
  function wordmark(first, last) {
    for (const holder of all(':is(.framer-dmsw1k,.framer-qgci10) > [data-framer-background-image-wrapper]')) {
      field(holder, 'name')
      attr(holder, 'data-first', first)
      attr(holder, 'data-last', last)
      attr(holder, 'aria-label', [first, last].filter(Boolean).join(' '))
      const size = Math.min(14, 146 / Math.max(1, first.length + last.length)).toFixed(2) + 'vw'
      if (holder.style.getPropertyValue('--normie-size') !== size)
        holder.style.setProperty('--normie-size', size)
    }
  }
  function styles() {
    if (!document.head || document.getElementById('normie-bombay')) return
    const style = document.createElement('style')
    style.id = 'normie-bombay'
    style.textContent = [
      '#main [data-first][data-last]{position:absolute!important;inset:auto 0 824px!important;display:flex;align-items:baseline;justify-content:center;gap:.12em;font-size:min(188px,var(--normie-size));line-height:.96;color:white;white-space:nowrap;pointer-events:auto}',
      '#main [data-first][data-last]>img{display:none!important}',
      '#main [data-first]::before{content:attr(data-first);font-family:Inter,Arial,sans-serif;font-weight:900;letter-spacing:-.065em}',
      '#main [data-last]::after{content:attr(data-last);font-style:italic;font-family:Georgia,serif;letter-spacing:-.07em}',
      '@media(max-width:1199px){#main [data-first][data-last]{bottom:415px!important}}',
      '#main .framer-qgci10>[data-first][data-last]{bottom:710px!important;z-index:5}',
      '[data-normie-matched] #main :is(.framer-1ulexzf,.framer-13bkuz5){display:none!important}',
      '[data-normie-static-framer] .framer-1i6only-container{animation:normie-intro .65s both}',
      '[data-normie-static-framer]:not([data-normie-matched]) .framer-1i6only-container{display:none!important}',
      '[data-normie-static-framer] :is(.framer-1yrfcql,.framer-1p2mdwq){top:0!important;bottom:auto!important}',
      '@keyframes normie-intro{0%,55%{opacity:1}100%{opacity:0;visibility:hidden}}',
      '[data-normie-static-framer] .framer-p0ih05-container p span span{opacity:1!important}',
      '[data-normie-static-framer] :is(.framer-d12i4g,.framer-1sva0g,.framer-p0ih05-container){height:auto!important;opacity:1!important}',
      '[data-normie-static-framer] .framer-p0ih05-container{position:relative!important;inset:auto!important;padding-block:32px}',
      '[data-normie-static-framer] .framer-p0ih05-container p>span{min-width:0;overflow-wrap:anywhere}',
      '[data-normie-static-framer] .framer-qgci10 figure{opacity:1!important;transform:none!important}',
      '[data-normie-static-framer] .framer-944huf-container nav p{color:white!important}',
      '[data-normie-static-framer] .framer-1sg0i0q{transform:none!important}',
      // These regions contain only unloaded animation tracks, blank spacers
      // and the alternate breakpoint copies of the original project list.
      '[data-normie-static-framer] #main :is(.framer-1qv15oi,.framer-w8a6oc,.framer-7klsex,.framer-z7budm,.framer-lr3pt0,.framer-rj2ywk,.framer-1rhvy0b,.framer-9vhjrk,.framer-13g80pf,.framer-1f9svi7,.framer-1elbduv,.framer-u5wzc1,.framer-19mrkgn-container,.framer-1m4ukyp){display:none!important}',
      '[data-normie-static-framer]:not([data-normie-portrait]) #main .framer-2b8izs{display:none!important}',
      '[data-normie-static-framer] #main .framer-1uo9vq1{opacity:1!important;transform:none!important}',
      '[data-normie-static-framer]:not([data-normie-projects]) #main :is(.framer-14gthlp,.framer-1m09uni){display:none!important}',
      '[data-normie-static-framer][data-normie-projects] #main .framer-14gthlp{display:block!important;order:5;height:74px;width:100%}',
      '[data-normie-static-framer][data-normie-projects] #main .framer-1m09uni{display:block!important;order:6;height:auto;width:100%}',
      '[data-normie-static-framer] #main :is(.framer-n14rjt,.framer-v0bq64){opacity:1!important;transform:none!important;position:relative;inset:auto;width:100%;height:auto}',
      '[data-normie-static-framer] .framer-v0bq64 > div:not([data-normie-item]){display:none!important}',
      '[data-normie-static-framer] #main [data-normie-item]{width:100%;height:auto}',
      '[data-normie-static-framer] #main [data-normie-item] > a{width:100%;height:auto!important;display:flex;flex-flow:row wrap;gap:20px;padding:32px 3vw}',
      '[data-normie-static-framer] #main [data-normie-item] :is(.framer-j7nklz,.framer-i1pfkj,.framer-1y5xiic,.framer-8yuatt){opacity:1!important;transform:none!important;width:100%;height:auto;max-width:100%;overflow:visible}',
      '[data-normie-static-framer] #main [data-normie-item] :is(h2,p){color:white!important;white-space:normal!important;text-wrap:wrap;overflow-wrap:anywhere}',
      '[data-normie-static-framer] #main [data-normie-item] h2{font-size:clamp(28px,5vw,88px)!important}',
      '[data-normie-static-framer] #main [data-normie-item] .framer-1l6m9aj-container{width:min(100%,404px)}',
      '[data-normie-static-framer] #main [data-normie-item] .framer-p81Fe{display:flex;gap:5px;width:100%;height:auto}',
      '[data-normie-static-framer] #main [data-normie-item] .framer-p81Fe>div{position:relative;inset:auto;flex:1;aspect-ratio:1;height:auto}',
      '[data-normie-static-framer] #main [data-normie-picture] .framer-p81Fe>div{aspect-ratio:16/9}',
      '[data-normie-static-framer] #main [data-normie-picture] .framer-p81Fe>div~div{display:none!important}',
      '[data-normie-static-framer] #main .framer-fs9t28-container{order:10}',
      '@media(max-width:809px){[data-normie-static-framer] .framer-ggldvi{background:radial-gradient(ellipse,#0015ff,#858efa)}}',
      '@media(max-width:1199px){',
      '[data-normie-static-framer][data-normie-portrait] #main :is(.framer-2b8izs,.framer-f0gv9p,.framer-1uo9vq1){width:100%;height:auto;position:relative;inset:auto;order:4;display:flex!important;flex-direction:column;gap:12px}',
      '[data-normie-static-framer] #main :is(.framer-1kgcoeo,.framer-fadmnq,.framer-1alplof){display:none!important}',
      '[data-normie-static-framer] #main .framer-dv2efe{width:100%;height:440px;min-height:0;max-height:440px}',
      '[data-normie-static-framer] #main .framer-1ouielz-container{width:300px;height:400px}',
      '[data-normie-static-framer] #main .framer-1trk8uz{inset:10% 12%;width:auto;height:auto}',
      '[data-normie-static-framer] #main .framer-ynpf6q{width:90%;height:auto;gap:16px}',
      '}',
      '@media(prefers-reduced-motion:no-preference){',
      '[data-normie-static-framer] .ffg-list{animation:normie-wheel 24s linear infinite}',
      '[data-normie-static-framer] [data-framer-name="Marquee Inner"]{animation:normie-flow 90s linear infinite}',
      '[data-normie-static-framer] .framer-1sg0i0q{animation:normie-float 5s ease-in-out infinite alternate}',
      '@keyframes normie-float{to{translate:0 -10px;rotate:2deg}}',
      '@keyframes normie-wheel{to{--global-rotation:360deg}}',
      '@keyframes normie-flow{to{translate:-100%}}',
      '}',
      '@property --global-rotation{syntax:"<angle>";inherits:true;initial-value:0deg}',
    ].join('\n')
    document.head.append(style)
  }
  return function update(fields) {
    styles()
    if (!fields) return recover(null)
    const name = (fields.name || '').trim().replace(/\s+/g, ' ')
    const [first, ...rest] = name.split(' ')
    const last = rest.join(' ')
    const focus = [...new Set((fields.skills || '').split(/[,;\n]+/).map((s) => s.trim()))].filter(
      (s) => s && s.length <= 30 && s !== fields.role && s !== fields.headline,
    )
    const values = {
      first,
      last,
      name,
      role: fields.role || '',
      focus1: focus[0] || '',
      focus2: focus[1] || '',
      headline: fields.headline || fields.role || '',
      contact: name ? 'Get in touch with ' + name : 'Get in touch',
      email: fields.email || '',
      credit: name ? 'Portfolio by ' + name : '',
      copyright: '© ' + name,
      circle: '✦ ' + name + '  ✦ ' + (fields.role || fields.headline || name),
    }
    wordmark(first, last)
    recover(fields)
    for (const el of all('#main :is(h1,h5,h6,p,textPath,span[style*="text-shadow"])')) {
      if (el.childElementCount || !el.firstChild) continue
      let slot = slots.get(el)
      if (!slot) {
        slot = identify(el.textContent)
        if (!slot) continue
        slots.set(el, slot)
      }
      field(
        el,
        slot.startsWith('focus') ? 'skills' : ['headline', 'role', 'email'].includes(slot) ? slot : 'name',
      )
      write(el.firstChild, slot === 'email' ? values.email : values[slot].toUpperCase())
    }
    const bio = (fields.bio || '').replace(/\s+/g, ' ').trim().toUpperCase()
    for (const el of all('.framer-p0ih05-container p')) paragraph(el, bio)
  }
}
