import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { openPromise } from 'yauzl'
import { packCapture } from './quality-pack.mjs'

async function fixture(t) {
  const work = join(import.meta.dirname, 'work')
  await mkdir(work, { recursive: true })
  const dir = await mkdtemp(join(work, 'pack-test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return { dir, file: join(dir, 'source.zip') }
}

test('one capture worker transfers shared media once and preserves stored and deflated entries', async (t) => {
  const { file } = await fixture(t)
  const media = Buffer.alloc(512 * 1024, 17)
  const small = Buffer.from('Hello from the editor')
  await packCapture(
    {
      'public/hero.webm': media,
      'public/copy.webm': media,
      'public/__capture/page-1.html': small,
      'styles.css': new Uint8Array(),
    },
    file,
  )
  assert.equal(media.byteLength, 0)
  const zip = await openPromise(file, { autoClose: false, strictFileNames: true })
  try {
    assert.equal(zip.entryCount, 4)
    for await (const entry of zip.eachEntry()) {
      const video = entry.fileName.endsWith('.webm')
      assert.equal(entry.compressionMethod, video ? 0 : 8)
      const chunks = []
      for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk)
      const expected = video
        ? Buffer.alloc(512 * 1024, 17)
        : entry.fileName.endsWith('.css')
          ? Buffer.alloc(0)
          : Buffer.from('Hello from the editor')
      assert.deepEqual(Buffer.concat(chunks), expected)
    }
  } finally {
    zip.close()
  }
  const original = await readFile(file)
  await assert.rejects(packCapture({}, file), { code: 'EEXIST' })
  assert.deepEqual(await readFile(file), original)
})

test('cancellation and worker failures remove only incomplete private archives', async (t) => {
  const { file, dir } = await fixture(t)
  const controller = new AbortController()
  const bytes = Buffer.alloc(1024 * 1024)
  const pending = assert.rejects(
    packCapture({ 'public/data.bin': bytes }, file, controller.signal),
    /deadline/,
  )
  const deadline = Date.now() + 6000
  while (bytes.byteLength && Date.now() < deadline) await setImmediate()
  controller.abort(Error('deadline'))
  await pending
  assert.deepEqual(await readdir(dir), [])
  await assert.rejects(
    packCapture({ 'quality.json': Buffer.from('{}'), ['x'.repeat(65536)]: Buffer.from('bad') }, file),
  )
  assert.deepEqual(await readdir(dir), [])
})
