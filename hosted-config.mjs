import { resolve } from 'node:path'
import { isIP } from 'node:net'

function dnsName(value) {
  return (
    value.length <= 253 &&
    !isIP(value) &&
    value.includes('.') &&
    !/^\d+$/.test(value.split('.').at(-1)) &&
    value.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  )
}

export function hostedConfig(env = process.env) {
  const value = env.NORMIE_STUDIO_ORIGIN?.trim() || ''
  const base = URL.canParse(value) && new URL(value)
  if (
    !base ||
    base.protocol !== 'https:' ||
    !dnsName(base.hostname) ||
    base.href !== base.origin + '/' ||
    !/^https:\/\/[^/?#@\\\s]+\/?$/i.test(value)
  ) {
    throw Error('Set NORMIE_STUDIO_ORIGIN to the HTTPS editor origin, for example https://studio.example.org')
  }
  const domain = env.NORMIE_SITES_DOMAIN?.trim().toLowerCase() || ''
  // The longest wildcard label is play- plus a UUID.
  if (
    domain &&
    (!dnsName(domain) ||
      domain.length > 211 ||
      base.hostname === domain ||
      base.hostname.endsWith('.' + domain))
  ) {
    throw Error('NORMIE_SITES_DOMAIN must be a separate wildcard domain without a scheme, port or * prefix.')
  }
  const port = env.NORMIE_STUDIO_PORT || '4179'
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw Error('NORMIE_STUDIO_PORT must be a valid port from 1 to 65535.')
  if (env.NORMIE_CAPTURE_WORKERS && !/^[1-4]$/.test(env.NORMIE_CAPTURE_WORKERS))
    throw Error('Choose a NORMIE_CAPTURE_WORKERS value from 1 to 4.')
  const directory = resolve(env.NORMIE_DATA_DIR?.trim() || 'work/hosted-studio')
  return { origin: base.origin, domain, directory, port: Number(port) }
}
