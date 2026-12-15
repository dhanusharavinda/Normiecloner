// Serialized inside the isolated playback frame before its scripts start.
// This adapter recognizes the Alche scene by its existing logo assets.
export function cloneVisuals() {
  const width = 1204
  const height = 250
  const textures = new Map()
  const headerSelector = '.Header__logo a svg[viewBox="0 0 1000 209"]'
  const footerSelector = '.Footer__logo img[src$="/common/alche_logo.svg"]'
  let name, canvas, footerURL, header, footer, label

  function paint() {
    if (!canvas) {
      canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
    }
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, width, height)
    if (!name) return
    ctx.save()
    ctx.font = '700 300px Arial, sans-serif'
    ctx.fillStyle = '#fff'
    const metrics = ctx.measureText(name)
    const w = Math.max(1, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight)
    const h = Math.max(1, metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent)
    const x = (width - 10) / w
    const y = (height - 10) / h
    ctx.translate(width / 2, height / 2)
    ctx.scale(Math.min(x, y * 1.15), Math.min(y, x * 1.22))
    ctx.fillText(name, metrics.actualBoundingBoxLeft - w / 2, metrics.actualBoundingBoxAscent - h / 2)
    ctx.restore()
  }

  // The scene uploads the same transparent PNG into two mipmapped textures.
  // Keep the renderer in charge of the materials, animation and refraction.
  const api = window.WebGL2RenderingContext?.prototype
  const upload = api?.texSubImage2D
  if (upload) {
    api.texSubImage2D = function (...args) {
      const source = args[6]
      if (
        args.length === 7 &&
        args[0] === this.TEXTURE_2D &&
        args[1] === 0 &&
        args[2] === 0 &&
        args[3] === 0 &&
        args[4] === this.RGBA &&
        args[5] === this.UNSIGNED_BYTE &&
        source instanceof HTMLImageElement &&
        source.naturalWidth === width &&
        source.naturalHeight === height &&
        /\/top\/logo\.png(?:[?#]|$)/.test(source.currentSrc || source.src) &&
        document.querySelector(headerSelector)
      ) {
        const texture = this.getParameter(this.TEXTURE_BINDING_2D)
        if (texture) {
          textures.set(texture, this)
          if (textures.size > 4) textures.delete(textures.keys().next().value)
          if (name !== undefined && !canvas) paint()
          if (canvas) args[6] = canvas
        }
      }
      return upload.apply(this, args)
    }
  }

  function refresh(gl, texture) {
    if (gl.isContextLost() || !gl.isTexture(texture)) {
      textures.delete(texture)
      return
    }
    // A name edit can arrive between arbitrary draws. Preserve the active
    // texture binding, pixel unpack buffer and pixel transfer state.
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D)
    const buffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING)
    const settings = [
      [gl.UNPACK_FLIP_Y_WEBGL, true],
      [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false],
      [gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE],
      [gl.UNPACK_ROW_LENGTH, 0],
      [gl.UNPACK_SKIP_PIXELS, 0],
      [gl.UNPACK_SKIP_ROWS, 0],
    ].map(([key, next]) => [key, next, gl.getParameter(key)])
    try {
      if (buffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      for (const [key, next] of settings) gl.pixelStorei(key, next)
      upload.call(gl, gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
      gl.generateMipmap(gl.TEXTURE_2D)
    } finally {
      for (const [key, , old] of settings) gl.pixelStorei(key, old)
      gl.bindTexture(gl.TEXTURE_2D, bound)
      if (buffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer)
    }
  }

  return function update(fields) {
    if (typeof fields?.name !== 'string') return
    const next = fields.name.trim().replace(/\s+/g, ' ').slice(0, 120).toUpperCase()
    if (name === undefined && !next) return
    const changed = next !== name
    name = next
    if (changed) {
      footerURL = null
      if (textures.size || canvas) {
        paint()
        for (const [texture, gl] of textures) refresh(gl, texture)
      }
    }

    // The host calls update again after DOM changes. Avoid observer loops.
    if (!header?.isConnected || !label?.isConnected) {
      header = document.querySelector(headerSelector)
      if (header) {
        label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
        label.setAttribute('x', '500')
        label.setAttribute('y', '105')
        label.setAttribute('text-anchor', 'middle')
        label.setAttribute('dominant-baseline', 'central')
        label.setAttribute('fill', 'currentColor')
        label.style.fontFamily = 'Arial, sans-serif'
        label.style.fontWeight = '700'
        header.dataset.normieField = 'name'
        header.replaceChildren(label)
      }
    }
    if (header && label.textContent !== name) {
      label.textContent = name
      label.style.fontSize = '240px'
      const length = label.getComputedTextLength()
      if (length > 980) label.style.fontSize = 235200 / length + 'px'
    }
    if (!footer?.isConnected) footer = document.querySelector(footerSelector)
    if (!canvas && (header || footer)) paint()
    if (footer && (changed || footer.dataset.normieField !== 'name')) {
      footer.dataset.normieField = 'name'
      footer.alt = name
      footerURL ||= canvas.toDataURL('image/png')
      footer.src = footerURL
    }
  }
}
