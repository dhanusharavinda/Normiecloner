// Run as the service account with the same environment as Studio.
// All writes target unique probes. No signup, public capture or model call.
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { hostedConfig } from './hosted-config.mjs'
import { studioProvider } from './studio-provider.mjs'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'
import { lock, preview } from './quality-runtime.mjs'

async function storage(config) {
  const { directory } = config
  for (const part of ['', 'videos', 'playback', 'captures']) {
    const folder = join(directory, part)
    await mkdir(folder, { recursive: true })
    const probe = await mkdtemp(join(folder, '.check-'))
    try {
      if (!part) {
        const studio = createStudio({ ...config, directory: probe, curatedOnly: true, capturedOnly: true })
        try {
          if (!studio.ready()) throw Error('Studio failed its database check.')
          stage = 'editor assets'
          await studio.warm()
          stage = 'storage'
        } finally {
          studio.close()
        }
      }
    } finally {
      await rm(probe, { recursive: true, force: true, maxRetries: 3 })
    }
  }
  const file = join(directory, 'studio.sqlite')
  if (existsSync(file)) {
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE')
      if (db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok')
        throw Error('SQLite integrity check failed.')
    } finally {
      db.close()
    }
  }
}

async function verifyRuntime() {
  const runtime = join(import.meta.dirname, 'work', 'quality-runtime')
  const files = {
    'package.json': await readFile(join(import.meta.dirname, 'verifier-dependencies', 'package.json')),
    'pages/_app.jsx':
      'import "../styles.css"; export default function App({ Component, pageProps }) {return <Component {...pageProps}/>}',
    'pages/index.jsx': 'export default function Home(){return <h1>Release check</h1>}',
    'styles.css': '@import "tailwindcss/utilities" layer(utilities) source(none);',
    'postcss.config.mjs': 'export default {plugins:{"@tailwindcss/postcss":{}}}',
    'next.config.mjs': 'export default {devIndicators:false,outputFileTracingRoot:process.cwd()}',
  }
  lock(files)
  if (
    !files['package-lock.json'].equals(
      await readFile(join(import.meta.dirname, 'verifier-dependencies', 'package-lock.json')),
    ) ||
    !files['package-lock.json'].equals(await readFile(join(runtime, '.installed')))
  )
    throw Error('Verifier dependencies are stale. Run npm run setup.')
  const browser = await launchBrowser({ chromiumSandbox: true })
  try {
    console.log('Sandboxed Chromium launched.')
    await preview(files, async (base) => {
      const page = await browser.newPage({ serviceWorkers: 'block' })
      await page.goto(base, { timeout: 15000 })
      await page.getByRole('heading', { name: 'Release check' }).waitFor({ timeout: 5000 })
      if ((await page.locator('h1').evaluate((node) => getComputedStyle(node).display)) !== 'block')
        throw Error('Unexpected verifier output.')
    })
  } finally {
    await browser.close()
  }
}

let stage = 'configuration'
try {
  const config = hostedConfig()
  const provider = studioProvider(true)
  if (provider.id === 'openai' && !process.env.OPENAI_API_KEY?.trim().startsWith('sk-'))
    throw Error('Check the OpenAI key format in the service environment.')
  if (provider.id === 'ollama' && !/^[\w.-]+(?::[\w.-]+)?$/.test(provider.ollamaModel))
    throw Error('Check the local model name.')
  console.log(
    provider.id === 'openai'
      ? 'OpenAI configured for optional extraction.'
      : 'Manual editing enabled without OpenAI.',
  )
  stage = 'storage'
  await storage(config)
  console.log('SQLite and upload directories are writable.')
  if (config.domain) {
    if (process.getuid?.() === 0) throw Error('Run Studio and its checks as a non-root service user.')
    stage = 'capture runtime'
    await verifyRuntime()
    console.log('Production build rendered in Chromium.')
  } else console.warn('Set NORMIE_SITES_DOMAIN to enable captured portfolios. Skipping capture checks.')
  console.log('Studio checks passed. Verify HTTPS routing and model access separately.')
} catch (error) {
  const reason =
    stage === 'configuration'
      ? error.message
      : stage === 'editor assets'
        ? 'Check the release files and installed frontend dependencies.'
        : stage === 'capture runtime'
          ? 'Check npm run setup, Linux browser dependencies and Chromium sandbox support.'
          : 'Check NORMIE_DATA_DIR permissions, free space and SQLite integrity.'
  console.error('Studio check failed during ' + stage + '. ' + reason)
  process.exitCode = 1
}
