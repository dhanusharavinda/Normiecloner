function startStudio(item, fresh) {
  const studio = $('studio'),
    stage = $('stage'),
    viewport = $('viewport')
  const autoplay = params.get('preview') === '1'
  let session,
    opening,
    timer,
    frame,
    notice,
    loading,
    turn = 0,
    playing = false,
    closed = false
  let device = matchMedia('(max-width: 600px)').matches ? 390 : 1440
  const frames = item.quality?.frames || []
  const warnings = new Set(item.quality?.warnings)
  const referenceImage = $('referenceImage')
  const pageFrames = () => frames.filter((f) => f.group === Math.max(1, $('pagePicker').selectedIndex + 1))
  function blankPlayback() {
    const samples = pageFrames()
    if (!samples.length) return false
    const issue = 'Page ' + samples[0].group + ' playback appeared blank in every sampled view.'
    return (
      item.quality?.errors?.includes(issue) ||
      samples.every((f) => warnings.has('No visible content detected at ' + f.name))
    )
  }
  function referenceFrame() {
    const samples = pageFrames()
    // Motion captures are taken after the entrance animation on many WebGL sites.
    const preferred =
      device === 1440 ? ['entered', 'idle', '1440'] : [device === 390 ? '390' : '1024', 'idle']
    return (
      preferred.map((label) => samples.find((f) => f.name.endsWith('-' + label))).find(Boolean) || samples[0]
    )
  }
  if (item.mode === 'static')
    $('previewInfo').textContent = 'Open the saved React layout with scripts disabled.'
  const imageURL = (kind, name) =>
    '/local/frame?' + new URLSearchParams({ file: item.file, image: kind + '-' + name + '.png' })
  function say(text) {
    clearTimeout(notice)
    $('studioMessage').textContent = text
    notice = setTimeout(() => ($('studioMessage').textContent = ''), 3400)
  }
  async function api(action, params = {}, key = session?.key) {
    return json('/local/preview?' + new URLSearchParams({ action, key: key || '', ...params }), {
      method: 'POST',
      headers: { 'x-local': '1' },
      keepalive: action === 'close',
      signal: action === 'close' ? undefined : AbortSignal.timeout(20000),
    })
  }
  function discardFrame() {
    turn++
    playing = false
    clearTimeout(loading)
    frame?.remove()
    frame = null
  }
  function close() {
    closed = true
    clearInterval(timer)
    discardFrame()
    if (session) api('close').catch(() => {})
    session = null
  }
  window.addEventListener('pagehide', close)
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload()
  })
  const state = (text) => ($('previewState').textContent = text)
  function playbackNotice(showingOriginal) {
    const repaired = session?.repaired
    const still = session?.still
    $('playbackWarning').hidden = !blankPlayback() && !repaired && !still
    $('playbackTitle').textContent = still
      ? 'Saved still · Missing 3D model'
      : repaired
        ? session.elementorMotion || session.stiffScroll
          ? 'Restored scroll effects for this preview'
          : 'Saved scripts relinked for this preview'
        : 'Playback was blank during verification'
    $('referenceInfo').textContent = showingOriginal
      ? 'Showing a saved screenshot of the original site.'
      : still
        ? 'This ZIP is missing its avatar model. Showing the saved artwork without 3D motion.'
        : repaired
          ? 'Rebuild to update the ZIP and quality report.'
          : 'Trying the saved build. You can switch back to the original screenshot.'
    $('toggleReference').textContent = showingOriginal ? 'Try playback' : 'Show original'
    $('toggleReference').hidden = $('compareReference').hidden = !pageFrames().length
  }
  function showReference() {
    discardFrame()
    viewport.hidden = true
    $('curtain').hidden = true
    playbackNotice(true)
    state('Original site · Saved screenshot')
    referenceImage.hidden = false
    referenceImage.src = imageURL('reference', referenceFrame().name)
    fit()
  }
  referenceImage.onload = fit
  referenceImage.onerror = () => {
    if (referenceImage.hidden) return
    referenceImage.hidden = true
    $('playbackWarning').hidden = true
    problem(Error('The saved screenshot is missing. Try opening the project directly.'))
  }
  $('toggleReference').onclick = () => (referenceImage.hidden ? showReference() : launch())
  $('compareReference').onclick = () => {
    $('comparisonPicker').value = referenceFrame().name
    select('compare')
    $('comparisonPicker').focus()
  }
  if (
    /^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/i.test(item.host) &&
    !/\.(local|internal|localhost)$/i.test(item.host)
  ) {
    $('rebuild').href = '/start?' + new URLSearchParams({ url: 'https://' + item.host + '/' })
    $('rebuild').textContent = 'Rebuild from homepage'
    $('rebuild').hidden = false
  }
  function curtain(title, info, button) {
    clearTimeout(loading)
    viewport.hidden = true
    $('curtain').hidden = false
    $('previewTitle').textContent = title
    $('previewInfo').textContent = info
    $('launch').hidden = !button
    if (button) $('launch').firstChild.textContent = button + ' '
  }
  function problem(err) {
    discardFrame()
    state('Preview unavailable')
    curtain('Could not show this build', err.message, 'Retry')
  }
  async function connect() {
    if (session) return session
    if (opening) return opening
    opening = api('open', { file: item.file })
      .then((data) => {
        if (closed) {
          api('close', {}, data.key).catch(() => {})
          throw Error('Closed')
        }
        session = data
        const pages = $('pagePicker'),
          page = pages.value
        pages.replaceChildren(...data.pages.map((route, index) => new Option('Page ' + (index + 1), route)))
        if (data.pages.includes(page)) pages.value = page
        pages.hidden = data.pages.length < 2
        const code = $('sourcePicker'),
          source = code.value
        code.replaceChildren(...data.code.map((path) => new Option(path, path)))
        const main = ['pages/index.jsx', 'pages/snapshot.jsx', 'public/__capture/page-1.html'].find((name) =>
          data.code.includes(name),
        )
        if (data.code.includes(source)) code.value = source
        else if (main) code.value = main
        clearInterval(timer)
        timer = setInterval(ping, 45000)
        return data
      })
      .finally(() => (opening = null))
    return opening
  }
  function expire(data) {
    if (session !== data) return
    clearInterval(timer)
    session = null
  }
  // Browsers fire iframe load even when the expired listener refused the
  // connection. Check the key on both sides of navigation before claiming
  // success. An older response cannot replace a newer page or screenshot.
  async function validate(data, request, retry) {
    try {
      await api('keep', {}, data.key)
      return !closed && turn === request && session === data
    } catch (e) {
      if (closed || turn !== request || session !== data) return false
      if (e.status === 410) {
        expire(data)
        if (retry) {
          launch(false)
          return false
        }
      }
      problem(e)
      return false
    }
  }
  function ping() {
    if (session && frame && !document.hidden && !closed) validate(session, turn, true)
  }
  document.addEventListener('visibilitychange', ping)
  function fit() {
    if (stage.clientWidth === 0) return
    if (!referenceImage.hidden) {
      $('frameWidth').textContent = referenceImage.naturalWidth
        ? referenceImage.naturalWidth + ' × ' + referenceImage.naturalHeight
        : ''
      return
    }
    const scale = Math.min(1, stage.clientWidth / device)
    const height = Math.round(stage.clientHeight / scale)
    $('frameWidth').textContent = device + ' × ' + height
    viewport.style.width = device + 'px'
    viewport.style.height = height + 'px'
    viewport.style.transform = 'translateX(-50%) scale(' + scale + ')'
  }
  new ResizeObserver(fit).observe(stage)
  function resize(width) {
    device = width
    for (const button of $('devices').children)
      button.setAttribute('aria-pressed', Number(button.dataset.width) === width)
    if (referenceImage.hidden) fit()
    else showReference()
  }
  for (const button of $('devices').children) button.onclick = () => resize(Number(button.dataset.width))
  resize(device)
  async function launch(retry = true) {
    discardFrame()
    playing = true
    const request = turn
    try {
      referenceImage.hidden = true
      state('Opening preview…')
      curtain('Preparing your preview', 'Reading the saved project on this device.')
      const previous = session
      const data = await connect()
      if (closed || turn !== request) return
      if (data === previous && !(await validate(data, request, retry))) return
      playbackNotice(false)
      if (!data.pages.length) {
        playing = false
        state('Older export')
        curtain(
          'This build has no saved preview',
          'Create a new build to preview this site. You can still browse its code or download the ZIP.',
        )
        $('refresh').disabled = true
        $('devices').hidden = true
        $('frameWidth').hidden = true
        return
      }
      const path = $('pagePicker').value || '/'
      frame = document.createElement('iframe')
      frame.title = 'Generated website preview'
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
      frame.setAttribute('credentialless', '')
      frame.referrerPolicy = 'no-referrer'
      const current = frame
      frame.onload = async () => {
        if (frame !== current) return
        clearTimeout(loading)
        if (!(await validate(data, request, retry))) return
        if (data.still) state('Saved still · Missing 3D model')
        else if (data.repaired)
          state(
            data.elementorMotion || data.stiffScroll
              ? 'Local preview · Scroll effects restored'
              : 'Local preview · Saved scripts relinked',
          )
        else if (blankPlayback()) state('Saved build · Verification found no visible content')
        else
          state(
            data.interactive ? 'Interactive preview · Local files' : 'Rendered React layout · Scripts off',
          )
      }
      frame.src = data.base + path + '?preview=' + encodeURIComponent(data.key)
      viewport.hidden = false
      $('curtain').hidden = true
      fit()
      viewport.replaceChildren(frame)
      loading = setTimeout(() => state('Still loading · Try restarting the preview'), 18000)
    } catch (e) {
      if (!closed && turn === request) problem(e)
    }
  }
  $('launch').onclick = $('refresh').onclick = $('pagePicker').onchange = () => launch()
  let readId = 0
  async function readCode(retry = true) {
    const request = ++readId
    const pre = $('sourceText')
    $('copySource').disabled = true
    pre.textContent = 'Opening source…'
    let data
    try {
      data = await connect()
      if (closed || request !== readId) return
      const name = $('sourcePicker').value
      if (!name) throw Error('No source files found in this project.')
      const result = await api('code', { name }, data.key)
      if (request !== readId) return
      pre.textContent = result.text
      pre.scrollTo(0, 0)
      $('copySource').disabled = false
    } catch (e) {
      if (request !== readId || closed) return
      if (e.status === 410 && retry) {
        if (data === session) {
          expire(data)
          if (playing) launch(false)
        }
        return readCode(false)
      }
      pre.textContent = e.message
    }
  }
  $('sourcePicker').onchange = () => readCode()
  async function copy(text, message) {
    try {
      await navigator.clipboard.writeText(text)
      say(message)
    } catch {
      say('Clipboard unavailable')
    }
  }
  $('copySource').onclick = () => copy($('sourceText').textContent, 'Code copied')
  $('copyLocal').onclick = () =>
    copy(
      location.origin + '/result?file=' + encodeURIComponent(item.file),
      'Link copied · This computer only',
    )
  function showPair() {
    const name = $('comparisonPicker').value
    $('pairs').replaceChildren()
    for (const [kind, label] of [
      ['reference', 'Original'],
      ['quality', 'Generated'],
    ]) {
      const a = el('a'),
        img = el('img')
      img.src = imageURL(kind, name)
      img.alt = label + ' screenshot'
      a.href = img.src
      a.target = '_blank'
      a.rel = 'noopener'
      a.append(el('strong', label + ' ↗'), img)
      $('pairs').append(a)
    }
  }
  $('comparisonPicker').replaceChildren(
    ...frames.map((f) => {
      const part = f.name.split('-').pop()
      return new Option(
        'Page ' +
          f.group +
          ' · ' +
          part +
          (/^[0-9]+$/.test(part) ? ' px' : '') +
          ' · ' +
          f.similarity.toFixed(1) +
          '%',
        f.name,
      )
    }),
  )
  $('comparisonPicker').onchange = showPair
  const poster = frames.find((v) => v.name === 'page-1-' + device) || frames[0]
  if (poster && !blankPlayback() && !autoplay) {
    $('posterImage').src = imageURL('quality', poster.name)
    $('posterImage').hidden = false
    $('posterImage').onerror = () => ($('posterImage').hidden = true)
  }
  $('toReport').hidden = !item.quality
  $('toReport').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    $('quality').tabIndex = -1
    $('quality').focus()
    $('quality').scrollIntoView({ block: 'start' })
  }
  const tabs = studio.querySelectorAll('[data-view]')
  function select(name) {
    for (const tab of tabs) {
      const selected = tab.dataset.view === name
      tab.setAttribute('aria-pressed', selected)
      $(tab.dataset.view + 'View').hidden = !selected
    }
    if (name === 'code') readCode()
    if (name === 'compare') showPair()
    if (name === 'live') fit()
  }
  for (const tab of tabs) {
    if (tab.dataset.view === 'compare' && !frames.length) tab.hidden = true
    tab.onclick = () => select(tab.dataset.view)
  }
  $('expand').hidden = !document.fullscreenEnabled
  $('expand').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await studio.requestFullscreen()
    } catch {
      say('Fullscreen unavailable')
    }
  }
  document.addEventListener('fullscreenchange', () => {
    $('expand').ariaLabel = $('expand').title = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen'
    fit()
  })
  state('Saved on this device')
  if (blankPlayback()) {
    document.querySelector('.ready .title').textContent = 'Playback needs review'
    document.querySelector('.qgrid span').textContent = 'Compilation'
    if (autoplay) return launch()
    // A newer preview server may be able to relink scripts from an older ZIP.
    // Checking the manifest is safe. Run saved scripts only after opening the preview.
    connect()
      .then((data) => {
        if (closed || turn) return
        if (!data.repaired && !data.still) {
          resize(1440)
          showReference()
        } else {
          playbackNotice(false)
          if (fresh) launch()
        }
      })
      .catch(() => {
        if (!closed && !turn) showReference()
      })
  } else if (fresh || autoplay) launch()
}
