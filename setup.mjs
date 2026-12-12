import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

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
  const args = ['ci', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline']
  const windows = process.platform === 'win32'
  const result = spawnSync(windows ? 'cmd.exe' : 'npm', windows ? ['/d', '/c', 'npm.cmd', ...args] : args, {
    cwd: runtime,
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      TEMP: work,
      TMP: work,
      TMPDIR: work,
      NEXT_TELEMETRY_DISABLED: '1',
      npm_config_cache: process.env.npm_config_cache || join(work, 'npm-cache'),
    },
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
  writeFileSync(marker, lock)
}
console.log('Normie verification tools are ready.')
