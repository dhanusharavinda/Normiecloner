import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { createStudio } from './studio.mjs'

// Expose only this listener behind the TLS proxy. The ZIP builder has a separate local listener.
const base = new URL(process.env.NORMIE_STUDIO_ORIGIN)
if (base.protocol !== 'https:' || base.href !== base.origin + '/') {
  throw Error('NORMIE_STUDIO_ORIGIN must be the full HTTPS origin of the editor.')
}
const domain = (process.env.NORMIE_SITES_DOMAIN || '').toLowerCase()
if (
  domain &&
  (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain) ||
    base.hostname === domain ||
    base.hostname.endsWith('.' + domain))
) {
  throw Error('Use a separate portfolio domain, such as example-sites.org.')
}
const directory = resolve(process.env.NORMIE_DATA_DIR || 'work/hosted-studio')
const studio = createStudio({ origin: base.origin, domain, directory })
const port = Number(process.env.NORMIE_STUDIO_PORT || 4179)
const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, studio)
server.listen(port, '127.0.0.1', () => console.log('Portfolio studio listening on 127.0.0.1:' + port))
server.on('close', studio.close)
