// A drag, including a pause on the thumb, is a single undoable edit.
// Keyboard repeats share one edit until the arrow key is released.
export let slideGesture = null
export function trackSliderGestures() {
  const start = (event) => {
    if (event.target.matches?.('input[type="range"]')) slideGesture = { control: event.target }
  }
  const end = () => {
    slideGesture = null
  }
  document.addEventListener('pointerdown', start, true)
  document.addEventListener(
    'keydown',
    (event) => {
      if (!event.repeat && /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(event.key))
        start(event)
    },
    true,
  )
  for (const type of ['pointerup', 'pointercancel', 'keyup', 'focusout']) {
    document.addEventListener(
      type,
      (event) => {
        if (type !== 'focusout' || event.target === slideGesture?.control) end()
      },
      true,
    )
  }
  window.addEventListener('blur', end)
}

// Keep the number field as the sole writer. Both controls use identical
// units/bounds, and measurements are hints only until the user edits them.
export function pairSlider(input, { label, key, host }) {
  const range = document.createElement('input')
  range.type = 'range'
  range.className = 'styleSlider'
  range.dataset.slider = key
  range.setAttribute('aria-label', label + ' slider')
  range.min = input.min
  range.max = input.max
  range.step = input.step || '1'
  const min = Number(range.min),
    max = Number(range.max)
  const unit = label.match(/\((px|%|°)\)/)?.[1] || ''
  const initial = { opacity: 100, scale: 100, width: 100, lineHeight: 1.2, fontSize: 16, size: 16 }
  const draw = (automatic) => {
    const value = range.valueAsNumber
    const caption = value + unit + (automatic ? ' (automatic)' : '')
    range.style.setProperty('--fill', (((value - min) / (max - min)) * 100).toFixed(2) + '%')
    range.setAttribute('aria-valuetext', caption)
    range.title = caption
    range.classList.toggle('automatic', automatic)
  }
  range.oninput = () => {
    input.value = range.value
    draw(false)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  host.append(range)
  return (value, fallback) => {
    const automatic = value === '' || value == null
    const measured = Number.isFinite(fallback) ? fallback : null
    const target = automatic ? (measured ?? initial[key] ?? min) : Number(value)
    if (Number.isFinite(target) && range.valueAsNumber !== target) range.valueAsNumber = target
    input.placeholder = measured === null ? 'Auto' : String(Number(measured.toFixed(2)))
    draw(automatic)
  }
}
