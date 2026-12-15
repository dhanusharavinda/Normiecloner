import { parse } from 'parse5'

// Installed only in isolated, older previews whose external Elementor
// bootstrap is blocked by the playback CSP. All code below is static.
function restoreMotion() {
  const effects = []
  for (const el of document.querySelectorAll('[data-settings*="motion_fx_translateY_effect"]')) {
    if (!el.parentElement || el.classList.contains('elementor-motion-effects-element')) continue
    let s
    try {
      s = JSON.parse(el.dataset.settings)
    } catch {
      continue
    }
    if (s?.motion_fx_translateY_effect !== 'yes' || s.motion_fx_motion_fx_scrolling === 'no') continue
    const range = s.motion_fx_translateY_affectedRange?.sizes
    const number = (n, fallback, max) => (Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : fallback)
    const speed = number(s.motion_fx_translateY_speed?.size, 4, 20)
    const start = number(range?.start, 0, 100)
    const end = number(range?.end, 100, 100)
    const devices = Array.isArray(s.motion_fx_devices) ? s.motion_fx_devices : null
    const direction = s.motion_fx_translateY_direction === 'negative' ? -1 : 1
    // Keep an existing CSS transform or keyframe animation independent.
    const style = getComputedStyle(el)
    if (style.transform !== 'none' || style.animationName !== 'none') {
      if (style.translate !== 'none') continue
      el.style.translate = '0 var(--translateY)'
    } else el.style.transform = 'translateY(var(--translateY))'
    effects.push({ el, start, end, devices, speed: speed * direction, delay: s.rotate_iteration_delay })
  }
  if (!effects.length) return
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  for (const { el, delay } of effects) {
    el.style.setProperty('--e-transform-transition-duration', '100ms')
    const words = [...el.querySelectorAll('.elementor-headline-dynamic-text')].filter((word) =>
      word.textContent.trim(),
    )
    if (!words.length) continue
    let active = Math.max(
      0,
      words.findIndex((word) => word.classList.contains('elementor-headline-text-active')),
    )
    const reveal = () => {
      words.forEach((word, index) => {
        word.classList.toggle('elementor-headline-text-active', index === active)
        word.style.opacity = index === active ? '1' : '0'
      })
    }
    reveal()
    if (words.length > 1 && Number.isFinite(delay))
      setInterval(
        () => {
          if (document.hidden || reduce.matches || !el.offsetHeight) return
          active = (active + 1) % words.length
          reveal()
        },
        Math.min(60000, Math.max(1000, delay)),
      )
  }
  let pending = false
  function move() {
    pending = false
    const device = innerWidth > 1024 ? 'desktop' : innerWidth > 767 ? 'tablet' : 'mobile'
    const progress = new Map()
    for (const { el } of effects) {
      const parent = el.parentElement
      if (!parent || progress.has(parent)) continue
      const { top, height } = parent.getBoundingClientRect()
      progress.set(parent, (100 * (innerHeight - top)) / Math.max(1, innerHeight + height))
    }
    for (const { el, start, end, devices, speed } of effects) {
      const pct = Math.max(start, Math.min(end, progress.get(el.parentElement) ?? 50))
      const y = reduce.matches || (devices && !devices.includes(device)) ? 0 : (50 - pct) * speed
      const value = Math.round(y * 100) / 100 + 'px'
      if (el.style.getPropertyValue('--translateY') !== value) el.style.setProperty('--translateY', value)
    }
  }
  function schedule() {
    if (!pending) requestAnimationFrame(move)
    pending = true
  }
  addEventListener('scroll', schedule, { passive: true })
  addEventListener('resize', schedule)
  addEventListener('load', schedule)
  reduce.addEventListener('change', schedule)
  for (const el of document.querySelectorAll('.elementor-invisible'))
    el.classList.remove('elementor-invisible')
  // Only restore local archive images behind empty lazy-loader placeholders.
  for (const img of document.querySelectorAll('img[data-lazy-src]')) {
    if (img.getAttribute('src') && !img.getAttribute('src').startsWith('data:')) continue
    const path = img.dataset.lazySrc
    if (!/^\/(?!\/)[^\\?#]+\.(?:avif|gif|jpe?g|png|svg|webp)(?:[?#].*)?$/i.test(path)) continue
    if (!URL.canParse(path, location.href)) continue
    const url = new URL(path, location.href)
    if (url.origin !== location.origin) continue
    if (!img.loading) img.loading = 'lazy'
    img.classList.add('lazyloaded')
    img.src = url.href
  }
  move()
}

export function repairElementorMotion(html) {
  const untouched = { html, repaired: false }
  if (!html.includes('motion_fx_translateY_effect') || html.includes('data-normie-elementor-motion'))
    return untouched
  const nodes = [parse(html, { sourceCodeLocationInfo: true })]
  const local = new Set(),
    external = new Set()
  const hooks = []
  let motion = false,
    offset = html.length
  while (nodes.length) {
    const node = nodes.pop()
    for (const child of node.childNodes || []) nodes.push(child)
    if (node.tagName === 'body') offset = node.sourceCodeLocation?.endTag?.startOffset ?? offset
    const settings = node.attrs?.find((attr) => attr.name === 'data-settings')?.value
    if (settings?.includes('motion_fx_translateY_effect')) {
      try {
        const fx = JSON.parse(settings)
        motion ||= fx?.motion_fx_translateY_effect === 'yes' && fx.motion_fx_motion_fx_scrolling !== 'no'
      } catch {}
    }
    if (node.tagName !== 'script') continue
    const src = node.attrs.find((attr) => attr.name === 'src')?.value.trim()
    const id = node.attrs.find((attr) => attr.name === 'id')?.value
    if (!src && (id === 'wp-i18n-js-after' || id === 'jquery-ui-core-js-before')) {
      // Only guard the two known WordPress initializers. Keep the rest of the
      // original inline script intact, including its deferred event timing.
      const location = node.childNodes[0]?.sourceCodeLocation
      if (!location) continue
      const text = html.slice(location.startOffset, location.endOffset)
      const i18n = id === 'wp-i18n-js-after'
      const match = text.match(
        i18n
          ? /^(\s*)wp\.i18n\.setLocaleData\s*\(/
          : /^(\s*window\.addEventListener\(\s*['"]DOMContentLoaded['"]\s*,\s*function\s*\(\s*\)\s*\{\s*)jQuery\.uiBackCompat\s*=/,
      )
      if (match)
        hooks.push([
          location.startOffset + match[1].length,
          i18n ? 'if(window.wp?.i18n?.setLocaleData) ' : 'if(window.jQuery) ',
        ])
    }
    const module = src
      ?.split(/[?#]/, 1)[0]
      .match(/\/(elementor(?:-pro)?)\/assets\/js\/(frontend|elements-handlers)(?:\.min)?\.js$/i)
    if (module) (/^(?:https?:)?\/\//i.test(src) ? external : local).add(module[1] + '/' + module[2])
  }
  if (!motion || ![...external].some((key) => !local.has(key))) return untouched
  const script =
    '<script data-normie-elementor-motion>document.addEventListener("DOMContentLoaded",' +
    restoreMotion.toString() +
    ',{once:true})</script>'
  hooks.push([offset, script])
  for (const [index, insert] of hooks.sort((a, b) => b[0] - a[0]))
    html = html.slice(0, index) + insert + html.slice(index)
  return { html, repaired: true }
}
