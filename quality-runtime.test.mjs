import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

// Keep the real process launch, HTTP probe and cleanup paths. A tiny fake Next
// CLI makes cancellation and measurement failures deterministic on both OSes.
async function fixture(t) {
  const work = join(import.meta.dirname, 'work')
  await mkdir(work, { recursive: true })
  const dir = await mkdtemp(join(work, 'verifier-test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const runtime = join(dir, 'work', 'quality-runtime')
  const bin = join(runtime, 'node_modules', 'next', 'dist', 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(
    join(bin, 'next'),
    [
      "const fs = require('node:fs')",
      "if (process.argv[2] === 'start') {",
      "  require('node:http').createServer((req, res) => res.end('ready')).listen(Number(process.argv.at(-1)), '127.0.0.1')",
      "} else if (fs.existsSync('public/wait')) {",
      "  fs.writeFileSync('../started', '')",
      '  setTimeout(() => process.exit(1), 10000)',
      '}',
    ].join('\n'),
  )
  const source = join(dir, 'quality-runtime.mjs')
  await copyFile(join(import.meta.dirname, 'quality-runtime.mjs'), source)
  const { preview } = await import(pathToFileURL(source))
  const jobs = async () => (await readdir(runtime)).filter((name) => name.startsWith('job-'))
  return { runtime, preview, jobs }
}

test('a timeout inside a running comparison does not repeatedly invoke the comparison', async (t) => {
  const { preview, jobs } = await fixture(t)
  let calls = 0
  await assert.rejects(
    preview({}, async () => {
      if (++calls > 1) throw Error('repeated comparison')
      throw new DOMException('measurement expired', 'TimeoutError')
    }),
    /measurement expired/,
  )
  assert.equal(calls, 1)
  assert.deepEqual(await jobs(), [])
})

test('aborting a running compilation exits the worker and removes only its job', async (t) => {
  const { runtime, preview, jobs } = await fixture(t)
  await mkdir(join(runtime, 'job-other1'))
  const controller = new AbortController()
  const result = assert.rejects(
    preview({ 'public/wait': '' }, () => assert.fail('started a cancelled job'), controller.signal),
    /capture deadline/,
  )
  const deadline = Date.now() + 8000
  while (!(await readdir(runtime)).includes('started') && Date.now() < deadline) await delay(25)
  controller.abort(Error('capture deadline'))
  await result
  assert.ok((await readdir(runtime)).includes('started'))
  assert.deepEqual(await jobs(), ['job-other1'])
})
