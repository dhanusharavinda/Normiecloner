// The same small, dependency-free routine runs in preview and on the published page.
export function animate(doc) {
  const view = doc.defaultView
  const scene = doc.querySelector('canvas')
  if (!scene) return () => {}
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
  const webgl = scene.dataset.mode === 'webgl'
  const color = scene.dataset.color
  const gl = webgl && scene.getContext('webgl2', { alpha: true, antialias: true })
  const count = 80
  let draw,
    dispose = () => {}
  if (gl) {
    // Each line wraps once around a slowly twisting, fluted ring.
    const program = gl.createProgram()
    function compile(type, code) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, code)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    compile(
      gl.VERTEX_SHADER,
      `#version 300 es
    uniform float t;
    uniform vec2 cursor;
    void main(){
      float a=float(gl_VertexID%257)*6.2831853/256.;
      float b=float(gl_VertexID/257)*6.2831853/80.;
      float wave=sin(a*3.+t);
      float r=.60+.16*cos(b+a*2.+t)+.10*wave;
      vec3 p=vec3(r*cos(a),r*sin(a),.22*sin(b+a*2.+t)+.24*cos(a*3.+t));
      float u=.74+.25*cos(t)+cursor.y*.55;
      p.yz=mat2(cos(u),sin(u),-sin(u),cos(u))*p.yz;
      float v=.56+t*.23+cursor.x*.6;
      p.xy=mat2(cos(v),sin(v),-sin(v),cos(v))*p.xy;
      gl_Position=vec4(p,1.-.19*p.z);
    }`,
    )
    compile(
      gl.FRAGMENT_SHADER,
      `#version 300 es
    precision mediump float;
    uniform vec3 ink;
    out vec4 pixel;
    void main(){ pixel=vec4(ink,1.); }`,
    )
    gl.linkProgram(program)
    gl.useProgram(program)
    gl.uniform3fv(
      gl.getUniformLocation(program, 'ink'),
      color
        .slice(1)
        .match(/../g)
        .map((v) => parseInt(v, 16) / 255),
    )
    const time = gl.getUniformLocation(program, 't')
    const cursor = gl.getUniformLocation(program, 'cursor')
    draw = (t, x, y) => {
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform1f(time, t)
      gl.uniform2f(cursor, x, y)
      gl.drawArrays(gl.LINE_STRIP, 0, count * 257)
    }
    dispose = () => gl.deleteProgram(program)
  } else {
    const context = scene.getContext('2d')
    if (!context) return () => {}
    context.strokeStyle = color
    context.lineWidth = 1.6
    draw = (t, x, y) => {
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, 640, 640)
      context.translate(320, 320)
      for (let i = 0; i < 55; i++) {
        context.rotate(0.059)
        context.beginPath()
        context.ellipse(
          32 * Math.sin(t + i * 0.09) + x * 32,
          y * 35,
          258,
          120 + 45 * Math.cos(i * 0.17 + t),
          t * 0.45,
          0,
          Math.PI * 2,
        )
        context.stroke()
      }
    }
  }
  let x = 0,
    y = 0,
    frame = 0,
    last = -100,
    visible = true
  function move(event) {
    x = event.clientX / view.innerWidth - 0.5
    y = event.clientY / view.innerHeight - 0.5
  }
  function tick(now) {
    if (now - last > 40) {
      draw(now * 0.00032, x, y)
      last = now
    }
    frame = requestAnimationFrame(tick)
  }
  function play() {
    cancelAnimationFrame(frame)
    if (reduced.matches) draw(0, 0, 0)
    else if (visible && !doc.hidden) frame = requestAnimationFrame(tick)
  }
  const observer = new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting
    play()
  })
  observer.observe(scene)
  doc.addEventListener('pointermove', move)
  doc.addEventListener('visibilitychange', play)
  reduced.addEventListener('change', play)
  draw(0, 0, 0)
  play()
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    reduced.removeEventListener('change', play)
    doc.removeEventListener('pointermove', move)
    doc.removeEventListener('visibilitychange', play)
    dispose()
  }
}

export function animateEdition(doc) {
  const view = doc.defaultView
  const scene = doc.querySelector('canvas')
  if (!scene) return () => {}
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
  const color = scene.dataset.color
  const mode = scene.dataset.mode
  const ctx = scene.getContext('2d')
  if (!ctx) return () => {}
  const intro = scene.closest('section')
  const toggle = intro.querySelector('.inkSwitch')
  const image = intro.querySelector('figure.face img')
  const drops = []
  let active = true,
    visible = true,
    frame,
    last = -Infinity,
    x = 0.5,
    y = 0.5
  let px = x,
    py = y,
    time = 0
  function resize() {
    const bounds = scene.getBoundingClientRect()
    const scale = Math.min(2, view.devicePixelRatio, 1600 / Math.max(1, bounds.width))
    scene.width = Math.max(1, Math.round(bounds.width * scale))
    scene.height = Math.max(1, Math.round(bounds.height * scale))
    draw()
  }
  // Sample the uploaded face once at print resolution, then move the
  // viewing window with CSS. Never send image pixels to the language model.
  function halftone(w, h) {
    if (!image?.naturalWidth) return
    const sample = doc.createElement('canvas')
    const cols = (sample.width = Math.min(140, Math.ceil(w / 4)))
    const rows = (sample.height = Math.ceil((cols * h) / w))
    const source = sample.getContext('2d')
    const ratio = Math.max(cols / image.naturalWidth, rows / image.naturalHeight)
    const sw = image.naturalWidth * ratio,
      sh = image.naturalHeight * ratio
    source.drawImage(image, (cols - sw) / 2, (rows - sh) / 2, sw, sh)
    const data = source.getImageData(0, 0, cols, rows).data
    ctx.fillStyle = color
    const step = w / cols
    ctx.beginPath()
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = (j * cols + i) * 4
        const shade = 1 - (data[k] * 0.2126 + data[k + 1] * 0.7152 + data[k + 2] * 0.0722) / 255
        const r = Math.max(0, shade - 0.12) * step * 0.74
        if (r < 0.25) continue
        const cx = (i + (j % 2) * 0.5) * step,
          cy = j * step
        ctx.moveTo(cx + r, cy)
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
      }
    ctx.fill()
  }
  function emitters(w, h) {
    const size = Math.max(1, w / 710)
    ctx.fillStyle = color
    for (let n = 0; n < 6; n++) {
      const cx = (0.105 + 0.395 * (n % 3) + (px - 0.5) * 0.09) * w
      const cy = ((n < 3 ? 0.163 : 0.829) + 0.035 * Math.sin(time + n) + (py - 0.5) * 0.07) * h
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.117)
      glow.addColorStop(0, color + 'a0')
      glow.addColorStop(1, color + '00')
      ctx.fillStyle = glow
      ctx.fillRect(cx - w * 0.12, cy - w * 0.12, w * 0.24, w * 0.24)
      ctx.fillStyle = color
      for (let i = -16; i <= 16; i++)
        for (let j = -15; j <= 15; j++) {
          const phase = time * 1.35 + n + i * 0.105 + j * 0.052
          const depth = Math.cos(phase)
          const dot = size * (1.15 + 0.48 * depth)
          const dx = Math.sin(phase) * w * 0.049 + i * w * 0.0022
          const dy = j * Math.min(w * 0.004, h * 0.0064) + Math.sin(i * 0.14 + n + time) * h * 0.034
          ctx.fillRect(cx + dx, cy + dy, dot, dot)
        }
    }
  }
  function ink(w, h) {
    // Draw a translucent, continuously changing bundle of ink filaments.
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(1.3, w / 480)
    for (let i = 0; i < 76; i++) {
      const phase = time * 0.58 + i * 0.009
      const u = (px - 0.5) * w,
        v = (py - 0.5) * h
      const wave = Math.sin(phase) * w * 0.17
      const offset = (i - 38) * h * 0.0025
      ctx.globalAlpha = 0.034 + 0.105 * Math.pow(Math.sin(i * 0.135), 4)
      ctx.beginPath()
      ctx.moveTo(-0.15 * w, 0.2 * h + offset)
      ctx.bezierCurveTo(
        0.19 * w,
        0.02 * h + v,
        0.38 * w + wave,
        h * 0.83 + offset,
        0.49 * w + u * 0.36,
        0.38 * h + offset,
      )
      ctx.bezierCurveTo(
        0.69 * w + u * 0.6,
        0.01 * h + wave * 0.4,
        0.26 * w + wave,
        0.99 * h + offset,
        0.63 * w + wave * 0.32,
        0.7 * h + v * 0.45,
      )
      ctx.bezierCurveTo(
        0.76 * w + u * 0.34,
        h * 0.51 + offset,
        0.87 * w,
        h * 0.95 + wave * 0.4,
        1.14 * w,
        h * 0.45 + offset,
      )
      ctx.stroke()
    }
    for (const drop of drops) {
      const age = time - drop.time
      if (age > 3) continue
      const r = (age + 0.08) * w * 0.064
      const cloud = ctx.createRadialGradient(drop.x * w, drop.y * h, 0, drop.x * w, drop.y * h, r)
      cloud.addColorStop(0, color)
      cloud.addColorStop(1, color + '00')
      ctx.globalAlpha = (1 - age / 3) * 0.65
      ctx.fillStyle = cloud
      ctx.fillRect(drop.x * w - r, drop.y * h - r, r * 2, r * 2)
    }
    ctx.globalAlpha = 1
  }
  function draw() {
    const w = scene.width,
      h = scene.height
    ctx.clearRect(0, 0, w, h)
    if (mode === 'portrait') halftone(w, h)
    else if (mode === 'motion') emitters(w, h)
    else ink(w, h)
  }
  function point(event) {
    const box = scene.getBoundingClientRect()
    x = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))
    y = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height))
    if (image && !reduced.matches) scene.style.clipPath = 'inset(' + y * 30 + '% 0 ' + (1 - y) * 28 + '%)'
  }
  function drop(event) {
    if (event.target.closest('a,button') || !active || reduced.matches) return
    point(event)
    drops.push({ x, y, time })
    if (drops.length > 8) drops.shift()
  }
  function tick(now) {
    if (now - last > 33) {
      time += Math.min(0.08, (now - last) / 1000)
      last = now
      px += (x - px) * 0.11
      py += (y - py) * 0.11
      draw()
    }
    frame = view.requestAnimationFrame(tick)
  }
  function play() {
    view.cancelAnimationFrame(frame)
    if (toggle) toggle.hidden = reduced.matches
    if (mode !== 'portrait' && visible && active && !doc.hidden && !reduced.matches)
      frame = view.requestAnimationFrame(tick)
  }
  const resizeObserver = new view.ResizeObserver(resize)
  resizeObserver.observe(scene)
  const observer = new view.IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting
    play()
  })
  observer.observe(scene)
  if (toggle)
    toggle.onclick = () => {
      active = !active
      toggle.setAttribute('aria-pressed', String(active))
      play()
    }
  image?.addEventListener('load', resize)
  intro.addEventListener('pointermove', point)
  if (mode === 'product') intro.addEventListener('pointerdown', drop)
  reduced.addEventListener('change', play)
  doc.addEventListener('visibilitychange', play)
  resize()
  play()
  return () => {
    resizeObserver.disconnect()
    observer.disconnect()
    image?.removeEventListener('load', resize)
    intro.removeEventListener('pointermove', point)
    intro.removeEventListener('pointerdown', drop)
    doc.removeEventListener('visibilitychange', play)
    reduced.removeEventListener('change', play)
    view.cancelAnimationFrame(frame)
  }
}
