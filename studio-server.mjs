import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { hostedConfig } from './hosted-config.mjs'
import { createStudio } from './studio.mjs'

// Only this listener belongs behind the TLS proxy. The ZIP builder stays private.
const config = hostedConfig()
const studio = createStudio({ ...config, curatedOnly: true, capturedOnly: true })
// Complete minification once before opening the production listener.
await studio.warm()
const server = createServer({ requestTimeout: 120000, headersTimeout: 10000 }, studio)

server.on('error', (err) => {
  console.error('Studio listener failed (%s). Check NORMIE_STUDIO_PORT.', err.code || 'unknown')
  process.exitCode = 1
  studio.close()
})
server.listen(config.port, '127.0.0.1', () => {
  console.log('Portfolio studio listening on 127.0.0.1:' + config.port)
  if (!config.domain) console.warn('Set NORMIE_SITES_DOMAIN to enable captured templates.')
  if (!studio.ready()) console.warn('Studio is not ready. Check the AI provider and data directory.')
})

// Stop admitting jobs but keep status polling available while existing imports
// finish. Allow one full background poll interval to retrieve a charged result.
// The service supervisor can still terminate a stuck browser or long queue.
let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  const deadline = setTimeout(() => {
    console.error('Studio shutdown timed out with unfinished work.')
    process.exit(1)
  }, 360000)
  deadline.unref()
  try {
    if (await studio.drain()) await delay(10000)
    await new Promise((resolve) => server.close(resolve))
    studio.close()
    clearTimeout(deadline)
  } catch {
    console.error('Studio shutdown failed.')
    process.exitCode = 1
  }
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
