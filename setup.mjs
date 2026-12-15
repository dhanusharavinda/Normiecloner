import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { needsChromiumInstall, withoutOpenAIKey } from './browser.mjs'

const work = join(import.meta.dirname, 'work')
const runtime = join(work, 'quality-runtime')
mkdirSync(runtime, { recursive: true })
mkdirSync(join(import.meta.dirname, 'downloads'), { recursive: true })
const manifests = ['package.json', 'package-lock.json']
let changed = false
for (const file of manifests) {
  const data = readFileSync(join(import.meta.dirname, 'verifier-dependencies', file))
  const destination = join(runtime, file)
  if (!existsSync(destination) || !data.equals(readFileSync(destination))) {
    writeFileSync(destination, data)
    changed = true
  }
}
const marker = join(runtime, '.installed')
const lock = readFileSync(join(runtime, 'package-lock.json'))
if (
  changed ||
  !existsSync(marker) ||
  !lock.equals(readFileSync(marker)) ||
  !existsSync(join(runtime, 'node_modules/next/dist/bin/next'))
) {
  // The verifier requires the platform-specific SWC, Lightning CSS and Tailwind binaries.
  const args = ['ci', '--include=optional', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline']
  const windows = process.platform === 'win32'
  const env = {
    ...withoutOpenAIKey(),
    TEMP: work,
    TMP: work,
    TMPDIR: work,
    NEXT_TELEMETRY_DISABLED: '1',
    npm_config_cache: process.env.npm_config_cache || join(work, 'npm-cache'),
  }
  // npm exposes its allowlist through the lifecycle environment, where a nested project install rejects it.
  // This install already disables all lifecycle scripts with --ignore-scripts.
  for (const name of Object.keys(env)) {
    if (name.toLowerCase() === 'npm_config_allow_scripts') delete env[name]
  }
  const result = spawnSync(windows ? 'cmd.exe' : 'npm', windows ? ['/d', '/c', 'npm.cmd', ...args] : args, {
    cwd: runtime,
    stdio: 'inherit',
    windowsHide: true,
    env,
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
  writeFileSync(marker, lock)
}
if (needsChromiumInstall) {
  const cli = join(import.meta.dirname, 'node_modules', 'playwright-core', 'cli.js')
  const result = spawnSync(process.execPath, [cli, 'install', 'chromium', '--no-shell'], {
    stdio: 'inherit',
    windowsHide: true,
    env: { ...withoutOpenAIKey(), TEMP: work, TMP: work, TMPDIR: work },
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}
console.log('Normie verification tools are ready.')
