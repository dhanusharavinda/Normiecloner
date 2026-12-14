// Serialized into a published page, so all helpers and state belong to this function.
export function animatePortrait(doc) {
  const view = doc.defaultView
  const scene = doc.querySelector('canvas[data-portrait]')
  const ctx = scene?.getContext('2d')
  if (!ctx) return () => {}
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
  const { name = '', color = '#bcdfff', ink = '#f8fafc', photo } = scene.dataset
  const tau = 2 * Math.PI
  const clamp = (value) => Math.max(0, Math.min(1, value))
  const stage = doc.createElement('canvas')
  const cloud = doc.createElement('canvas')
  const dots = cloud.getContext('2d')
  let points, image, pixels, width, height, radius
  let frame = 0,
    last = -Infinity,
    visible = true,
    closed = false
  let x = 0,
    y = 0,
    targetX = 0,
    targetY = 0

  // The machined plinth and curved type are rasterized only when the size changes.
  function platform() {
    stage.width = width
    stage.height = height
    const base = stage.getContext('2d')
    const cx = width / 2,
      cy = height * 0.755,
      rx = width * 0.484,
      ry = height * 0.164
    function oval(w, h, top, fill, stroke) {
      base.beginPath()
      base.ellipse(cx, top, w, h, 0, 0, tau)
      if (fill) {
        base.fillStyle = fill
        base.fill()
      }
      if (stroke) {
        base.strokeStyle = stroke
        base.stroke()
      }
    }
    const edge = base.createLinearGradient(0, 0, width, 0)
    edge.addColorStop(0, '#15171a')
    edge.addColorStop(0.24, '#4b4d50')
    edge.addColorStop(0.55, '#292b30')
    edge.addColorStop(0.93, '#424348')
    edge.addColorStop(1, '#16181a')
    const depth = height * 0.048
    oval(rx, ry, cy + depth, edge)
    base.fillStyle = edge
    base.fillRect(cx - rx, cy, rx * 2, depth)
    const deck = base.createLinearGradient(0, cy - ry, 0, cy + ry)
    deck.addColorStop(0, '#222426')
    deck.addColorStop(1, '#0f1012')
    oval(rx, ry, cy, deck, '#919295')
    oval(rx * 0.977, ry * 0.965, cy, null, '#ffffff28')
    oval(rx * 0.55, ry * 0.379, height * 0.68, '#0b0c0f', '#ffffff36')
    oval(rx * 0.53, ry * 0.331, height * 0.68, null, color + '64')
    for (let i = 0; i < 144; i++) {
      const angle = (tau * i) / 144
      const dx = Math.cos(angle) * rx,
        dy = Math.sin(angle) * ry
      const length = i % 12 ? 0.016 : 0.039
      base.beginPath()
      base.moveTo(cx + dx * 0.958, cy + dy * 0.94)
      base.lineTo(cx + dx * (0.958 - length), cy + dy * (0.94 - length))
      base.strokeStyle = i % 12 ? '#ffffff29' : color + 'b0'
      base.stroke()
    }

    // Warp a single text run so kerning and joined scripts survive the arc.
    const label = (name.trim() || 'Your name').toUpperCase()
    const mask = doc.createElement('canvas')
    mask.width = Math.round(width * 0.69)
    mask.height = Math.round(height * 0.18)
    const type = mask.getContext('2d')
    type.font = '900 ' + mask.height * 0.92 + 'px "Arial Black", Arial, sans-serif'
    type.textAlign = 'center'
    type.fillStyle = '#fff'
    type.fillText(label, mask.width / 2, mask.height * 0.83, mask.width - 4)
    const face = doc.createElement('canvas')
    face.width = mask.width
    face.height = mask.height * 1.28
    const letters = face.getContext('2d')
    for (let strip = 0; strip < mask.width; strip++) {
      const u = (2 * strip) / mask.width - 1
      letters.drawImage(
        mask,
        strip,
        0,
        1,
        mask.height,
        strip,
        Math.round(mask.height * 0.27 * (1 - u * u)),
        1,
        mask.height,
      )
    }
    letters.globalCompositeOperation = 'source-in'
    function tint(fill) {
      letters.fillStyle = fill
      letters.fillRect(0, 0, face.width, face.height)
    }
    for (let i = 12; i >= 0; i--) {
      const t = i / 12
      const shade = Math.round(47 + 110 * t)
      tint(i ? 'rgb(' + shade + ',' + shade + ',' + (shade + 4) + ')' : ink)
      const w = face.width * (1 - t * 0.052)
      base.drawImage(face, Math.round(cx - w / 2), Math.round(height * (0.698 - t * 0.019)), w, face.height)
    }
  }

  function buildCloud() {
    // Stratified sampling keeps the silhouette stable between frames.
    const source = doc.createElement('canvas')
    const size = 256
    source.width = source.height = size
    const sample = source.getContext('2d')
    if (image) {
      const side = Math.min(image.naturalWidth, image.naturalHeight)
      sample.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) * 0.36,
        side,
        side,
        0,
        0,
        size,
        size,
      )
    } else {
      const words = (name.trim() || 'Your name').split(/\s+/)
      const initials = [...words[0]][0] + (words.length > 1 ? [...words.at(-1)][0] : '')
      sample.fillStyle = '#fff'
      sample.font = '900 142px "Arial Black", Arial, sans-serif'
      sample.textAlign = 'center'
      sample.fillText(initials.toUpperCase(), 128, 177, 174)
    }
    const data = sample.getImageData(0, 0, size, size).data
    const luminance = new Float32Array(size * size)
    for (let i = 0; i < luminance.length; i++) {
      luminance[i] = (data[i * 4] * 0.24 + data[i * 4 + 1] * 0.69 + data[i * 4 + 2] * 0.07) / 255
    }
    // On studio headshots, omit a uniform backdrop connected to the outside edge.
    // Flooding from the corners keeps bright highlights inside the subject intact.
    if (image) {
      const last = luminance.length - 1
      const edges = [0, size - 1, size * 64, size * 65 - 1, size * 128, size * 129 - 1]
      const background = edges.map((i) => luminance[i]).sort((a, b) => a - b)[2]
      if (edges.filter((i) => Math.abs(luminance[i] - background) < 0.07).length >= 5) {
        const queue = []
        const mark = (index) => {
          if (Math.abs(luminance[index] - background) < 0.084) {
            luminance[index] = -1
            queue.push(index)
          }
        }
        for (const edge of edges) mark(edge)
        for (let i = 0; i < queue.length; i++) {
          const index = queue[i]
          if (index % size) mark(index - 1)
          if (index % size < size - 1) mark(index + 1)
          if (index >= size) mark(index - size)
          if (index + size <= last) mark(index + size)
        }
        if (queue.length > luminance.length * 0.97) {
          image = null
          return buildCloud()
        }
      }
    }
    let seed = 113
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const list = []
    const samples = Math.min(310, Math.max(135, Math.round(radius * 1.25)))
    for (let row = 0; row < samples; row++) {
      for (let col = 0; col < samples; col++) {
        const a = (col + random()) / samples
        const b = (row + random()) / samples
        const px = a * 2 - 1,
          py = b * 2 - 1
        const index = Math.floor(b * size) * size + Math.floor(a * size)
        const light = luminance[index]
        if (image) {
          if (light < 0) continue
          const falloff =
            clamp((1 - px ** 2 * (0.98 - b * 0.81) - py ** 2 * 0.88) * 5) * clamp((1 - Math.abs(px)) * 12)
          const strength = clamp(light * 1.12)
          if (random() > falloff * (0.17 + 0.83 * strength)) continue
          const depth = 0.34 * (1 - px * px - py * py) + 0.21 * light + random() * 0.08
          list.push(px * 1.09, py, depth, 0.47 + strength)
        } else if (light > 0.5) {
          list.push(px, py, 0.3 - random() ** 3 * 0.28, 0.75 + random() * 0.7)
        }
      }
    }
    if (!image) {
      // Concentric orbital filaments enclose the initials in a translucent globe.
      for (let ring = 0; ring < 42; ring++) {
        const tilt = ring * 0.047 + 0.31
        const roll = Math.sin(ring * 0.23) * 0.52
        for (let j = 0; j < samples; j++) {
          const angle = (tau * (j + random())) / samples
          const r = 0.88 + Math.sin(angle * 3 + ring * 0.16) * 0.079 + random() * 0.028
          const dx = r * Math.cos(angle),
            dy = r * Math.sin(angle)
          const q = Math.cos(tilt) * dx
          const u = q * Math.cos(roll) - dy * Math.sin(roll)
          const v = q * Math.sin(roll) + dy * Math.cos(roll)
          const alpha = clamp((u * u + v * v - 0.29) * 1.6)
          list.push(u, v, -dx * Math.sin(tilt), (0.045 + alpha * 0.65) * (0.55 + random()))
        }
      }
    }
    points = new Float32Array(list)
  }

  function draw(time) {
    const yaw = x * 0.26 + Math.sin(time) * 0.089
    const pitch = y * 0.21 + Math.sin(time * 0.77) * 0.043
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw)
    const up = Math.sin(pitch),
      forward = Math.cos(pitch)
    const size = cloud.width
    const data = pixels.data
    data.fill(0)
    for (let i = 0; i < points.length; i += 4) {
      const u = points[i],
        v = points[i + 1],
        z = points[i + 2]
      const depth = z * cos - u * sin
      const scale = (size * 0.39) / (1 - depth * 0.096)
      const px = Math.round(size / 2 + scale * (u * cos + z * sin))
      const py = Math.round(size / 2 + scale * (v * forward + depth * up))
      if (px < 0 || py < 0 || px >= size || py >= size) continue
      const offset = (py * size + px) * 4
      data[offset] = 241
      data[offset + 1] = 245
      data[offset + 2] = 249
      data[offset + 3] += points[i + 3] * (193 + 51 * depth)
    }
    dots.putImageData(pixels, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(stage, 0, 0)
    const span = radius / 0.39
    ctx.drawImage(cloud, (width - span) / 2, height * 0.351 - span / 2, span, span)
  }

  function resize() {
    const ratio = Math.min(2, Math.max(1.5, view.devicePixelRatio || 1), 1500 / scene.clientWidth)
    const w = Math.round(scene.clientWidth * ratio),
      h = Math.round(scene.clientHeight * ratio)
    if (!w || !h || (w === width && h === height)) return
    scene.width = width = w
    scene.height = height = h
    radius = Math.min(height * 0.313, width * 0.292)
    cloud.width = cloud.height = Math.min(540, Math.ceil(radius / 0.39))
    pixels = dots.createImageData(cloud.width, cloud.height)
    platform()
    buildCloud()
    draw(0)
  }
  function tick(now) {
    if (now - last >= 1000 / 30 && pixels) {
      x += (targetX - x) * 0.1
      y += (targetY - y) * 0.1
      draw(now * 0.00068)
      last = now
    }
    frame = view.requestAnimationFrame(tick)
  }
  function play() {
    view.cancelAnimationFrame(frame)
    if (closed || doc.hidden || !visible) return
    if (reduced.matches) {
      x = y = 0
      if (pixels) draw(0)
    } else frame = view.requestAnimationFrame(tick)
  }
  function move(event) {
    targetX = clamp(event.clientX / view.innerWidth) * 2 - 1
    targetY = clamp(event.clientY / view.innerHeight) * 2 - 1
  }
  const sizes = new view.ResizeObserver(resize)
  const visibility = new view.IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting
    play()
  })
  resize()
  sizes.observe(scene)
  visibility.observe(scene)
  doc.addEventListener('pointermove', move)
  doc.addEventListener('visibilitychange', play)
  reduced.addEventListener('change', play)
  if (photo?.startsWith('data:image/jpeg;base64,')) {
    const supplied = doc.createElement('img')
    supplied.onload = () => {
      if (closed) return
      image = supplied
      if (pixels) {
        buildCloud()
        draw(0)
      }
    }
    supplied.src = photo
  }
  play()
  return () => {
    closed = true
    view.cancelAnimationFrame(frame)
    sizes.disconnect()
    visibility.disconnect()
    reduced.removeEventListener('change', play)
    doc.removeEventListener('pointermove', move)
    doc.removeEventListener('visibilitychange', play)
  }
}
