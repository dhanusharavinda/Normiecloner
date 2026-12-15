import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { isAbsolute } from 'node:path'
import test from 'node:test'
import { hostedConfig } from './hosted-config.mjs'
import { createStudio } from './studio.mjs'

const editor = 'https://studio.example.org'
const env = { NORMIE_STUDIO_ORIGIN: editor, NORMIE_SITES_DOMAIN: 'SITES.example.net' }

test('production configuration validates the HTTPS editor, wildcard DNS, port and capture worker count', () => {
  const config = hostedConfig(env)
  assert.equal(config.port, 4179)
  assert.equal(config.origin, editor)
  assert.ok(isAbsolute(config.directory))
  assert.equal(config.domain, 'sites.example.net')
  assert.equal(
    hostedConfig({ ...env, NORMIE_STUDIO_ORIGIN: 'https://example.net' }).domain,
    'sites.example.net',
  )
  assert.equal(hostedConfig({ NORMIE_STUDIO_ORIGIN: editor + '/' }).domain, '')
  for (const value of [
    undefined,
    'http://studio.example.org',
    'https://user:pw@example.org',
    editor + '/app',
    'https://127.0.0.1',
    'https://bad-.example.org',
    editor + '?token=private',
  ]) {
    assert.throws(() => hostedConfig({ ...env, NORMIE_STUDIO_ORIGIN: value }), /NORMIE_STUDIO_ORIGIN/)
  }
  for (const domain of [
    'studio.example.org',
    'example.org',
    'https://sites.example.org',
    'sites.example.org:443',
    '*.sites.example.org',
    '127.0.0.1',
    '-bad.example.org',
    'a'.repeat(64) + '.net',
  ]) {
    assert.throws(() => hostedConfig({ ...env, NORMIE_SITES_DOMAIN: domain }), /NORMIE_SITES_DOMAIN/)
  }
  for (const port of ['0', '65536', '-1', 'abc', '123.4'])
    assert.throws(() => hostedConfig({ ...env, NORMIE_STUDIO_PORT: port }), /NORMIE_STUDIO_PORT/)
  assert.throws(() => hostedConfig({ ...env, NORMIE_CAPTURE_WORKERS: '5' }), /NORMIE_CAPTURE_WORKERS/)
})

test('anonymous probes are host-scoped, contain no credentials and distinguish missing model configuration', async (t) => {
  for (const key of ['OPENAI_API_KEY', 'NORMIE_OLLAMA_MODEL']) {
    const original = process.env[key]
    delete process.env[key]
    t.after(() => {
      if (original !== undefined) process.env[key] = original
      else delete process.env[key]
    })
  }
  const studio = createStudio({ ...hostedConfig(env), directory: ':memory:' })
  const server = createServer(studio)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    await studio.drain()
    studio.close()
  })
  async function get(path, host = 'studio.example.org', encoding = 'identity') {
    const req = request({
      hostname: '127.0.0.1',
      port: server.address().port,
      path,
      headers: { host, 'accept-encoding': encoding },
    })
    req.end()
    const [res] = await once(req, 'response')
    let body = ''
    for await (const chunk of res) body += chunk
    assert.equal(res.headers['set-cookie'], undefined)
    return { status: res.statusCode, headers: res.headers, body }
  }
  const health = await get('/healthz')
  assert.equal(health.status, 200)
  assert.equal(health.headers['cache-control'], 'no-store')
  assert.equal((await get('/readyz')).status, 503)
  process.env.OPENAI_API_KEY = 'sk-fictional-probe'
  const ready = await get('/readyz', 'STUDIO.EXAMPLE.ORG')
  assert.equal(ready.status, 200)
  assert.deepEqual(JSON.parse(ready.body), { ok: true })
  assert.equal((await get('/healthz', 'visitor.sites.example.net')).status, 404)
  assert.equal((await get('//invalid/path')).status, 400)
  const plain = await get('/studio', undefined, 'br, gzip;q=0')
  assert.equal(plain.headers['content-encoding'], undefined)
  assert.match(plain.body, /<html/)
  assert.equal((await get('/studio', undefined, 'gzip')).headers['content-encoding'], 'gzip')
  await studio.drain()
  assert.equal((await get('/readyz')).status, 503)
  assert.equal((await get('/healthz')).status, 200)
})
