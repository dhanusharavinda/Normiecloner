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
