import test from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import https from 'node:https'
import { Readable } from 'node:stream'
import { readReference } from './reference.mjs'

// Leave Chromium and the network policy intact, but provide only synthetic HTTP responses.
function fakeSite(t, respond) {
  const calls = []
  const lookups = []
  t.mock.method(dns, 'lookup', async (host) => {
    lookups.push(host)
    return [{ address: host === 'private.example' ? '192.168.1.1' : '93.184.216.34', family: 4 }]
  })
  t.mock.method(https, 'get', (options, callback) => {
    calls.push(options)
    const { status = 200, headers, body = '' } = respond(options)
    const stream = Readable.from([Buffer.from(body)])
    stream.statusCode = status
    stream.headers = headers
    callback(stream)
    return stream
  })
  return { calls, lookups }
}

test('rejects private addresses, alternate ports, credentials and redirects to non-public hosts', async (t) => {
  const { calls } = fakeSite(t, () => ({ status: 302, headers: { location: 'https://private.example/' } }))
  for (const url of [
    'file:///local.html',
    'http://localhost/',
    'http://127.1/',
    'https://[::1]/',
    'https://100.64.0.1/',
    'https://example.com:8443/',
    'https://me:password@example.com/',
    'https://private.example/',
    'https://public.example/',
  ])
    await assert.rejects(readReference(url), /public website/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].hostname, '93.184.216.34')
  assert.equal(calls[0].servername, 'public.example')
  assert.equal(calls[0].headers.Host, 'public.example')
})

test('extracts only bounded styling, section order and WebGL intent from a dynamic page', async (t) => {
  const { calls, lookups } = fakeSite(t, ({ path }) => {
    if (path === '/site.css')
      return {
        headers: { 'content-type': 'text/css' },
        body: 'body{background:#121314;color:#fff}h1{font:700 8vw Georgia,serif;text-align:center}button{background:#f69910;border-radius:22px}.tiles{display:grid;grid-template-columns:repeat(3,1fr)}',
      }
    return {
      headers: { 'content-type': 'text/html' },
      body:
        '<!doctype html><link rel="stylesheet" href="/site.css"><h1>Private name</h1>' +
        '<button>Email me</button><canvas></canvas><section><h2>Work experience</h2></section>' +
        '<section><h2>Projects</h2><div class="tiles"><article>A</article><article>B</article><article>C</article></div></section>' +
        '<footer id="contact">Personal contact details</footer><img src="https://private.example/image">' +
        '<script>document.querySelector("canvas").getContext("webgl2");fetch("/private",{method:"POST"}).catch(()=>{})</script>',
    }
  })
  const reference = await readReference('https://portfolio.example/display?secret=hidden#test')
  assert.deepEqual(reference, {
    host: 'portfolio.example',
    theme: {
      background: '#121314',
      ink: '#ffffff',
      accent: '#f69910',
      font: 'serif',
      align: 'center',
      layout: 'grid',
      motion: 'webgl',
      order: ['intro', 'experience', 'projects', 'contact'],
      headingScale: 8,
      weight: 700,
      radius: 22,
      columns: 3,
    },
    hasWebGL: true,
    hasMotion: true,
  })
  assert.deepEqual(
    calls.map((c) => c.path),
    ['/display?secret=hidden', '/site.css'],
  )
  assert.deepEqual(
    lookups.filter((host) => host === 'portfolio.example'),
    ['portfolio.example'],
  )
})

test('identifies split layouts and ambient animation without canvas', async (t) => {
  fakeSite(t, () => ({
    headers: { 'content-type': 'text/html' },
    body:
      '<!doctype html><style>.hero{display:flex}.hero>*{width:50%}h1{animation:move 8s infinite}@keyframes move{to{opacity:.6}}</style>' +
      '<div class="hero"><h1>Hello</h1><p>About me</p></div><h2>Skills</h2><h2>Education</h2>',
  }))
  const reference = await readReference('https://portfolio.example/')
  assert.equal(reference.theme.layout, 'split')
  assert.equal(reference.theme.motion, 'ambient')
  assert.equal(reference.hasWebGL, false)
  assert.deepEqual(reference.theme.order, ['intro', 'skills', 'education'])
})

test('samples script-driven changes after scrolling', async (t) => {
  fakeSite(t, () => ({
    headers: { 'content-type': 'text/html' },
    body:
      '<!doctype html><h1>Welcome</h1><main style="height:200vh">Details</main>' +
      '<script>onscroll = () => document.querySelector("main").style.transform = "translateY(50px)"</script>',
  }))
  const reference = await readReference('https://portfolio.example/')
  assert.equal(reference.theme.motion, 'reveal')
  assert.equal(reference.hasMotion, true)
})

test('samples delayed scroll reveals scheduled after the first animation frames', async (t) => {
  fakeSite(t, () => ({
    headers: { 'content-type': 'text/html' },
    body:
      '<!doctype html><h1>Welcome</h1><main style="height:200vh">Details</main>' +
      '<script>onscroll = () => setTimeout(() => document.querySelector("main").style.opacity = ".65", 300)</script>',
  }))
  const reference = await readReference('https://portfolio.example/')
  assert.equal(reference.theme.motion, 'reveal')
  assert.equal(reference.hasMotion, true)
})
