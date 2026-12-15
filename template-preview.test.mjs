import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { strToU8, zipSync } from 'fflate'
import { touchPortfolio } from './preview-server.mjs'
import { createClones } from './studio-clones.mjs'

test('library playback retains its capture and revokes previews independently of owner drafts', async (t) => {
  const work = join(import.meta.dirname, 'work')
  await mkdir(work, { recursive: true })
  const directory = await mkdtemp(join(work, 'template-preview-'))
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE sites(owner TEXT PRIMARY KEY, version TEXT, project TEXT);' +
      'CREATE TABLE import_receipts(owner TEXT, request TEXT, month TEXT, PRIMARY KEY(owner,request))',
  )
  const library = new Set()
  const clones = createClones(db, directory, '', db.prepare('INSERT INTO import_receipts VALUES (?,?,?)'), {
    usesTemplate: (archive) => library.has(archive),
  })
  t.after(async () => {
    clones.close()
    db.close()
    assert.equal(dirname(directory), work)
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  const zip = zipSync({
    'public/__capture/page-1.html': strToU8('<html><head></head><body><h1>Original</h1></body></html>'),
  })
  const archive = createHash('sha256').update(zip).digest('hex')
  const path = join(directory, 'playback', archive + '.zip')
  await mkdir(dirname(path))
  await writeFile(path, zip)
  const old = new Date(Date.now() - 2 * 86400000)
  await utimes(path, old, old)
  library.add(archive)
  await clones.sweep()
  assert.equal((await stat(path)).size, zip.length)

  const parent = 'http://127.0.0.1:4177'
  const design = {
    host: 'portfolio.example',
    archive,
    elements: [{ id: 'e1', kind: 'text', tag: 'h1', text: 'Original' }],
  }
  const id = randomUUID()
  const plan = { bindings: { e1: 'name' }, omit: [] }
  const pending = clones.templateView(id, design, plan, parent)
  clones.revokeTemplate(id)
  await assert.rejects(pending, { status: 404 })
  const preview = await clones.templateView(id, design, plan, parent)
  assert.equal(preview.slots[0].field, 'name')
  assert.equal(preview.designOnly, false)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM studio_clones').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM import_receipts').get().n, 0)

  clones.saveClone('editor', id, '2026-01', design, { e1: 'headline' })
  const draft = await clones.view('editor', id, parent)
  assert.notEqual(new URL(draft.url).origin, new URL(preview.url).origin)
  assert.equal(draft.slots[0].field, 'headline')
  const video = randomUUID().replaceAll('-', '')
  await mkdir(join(directory, 'videos'))
  await writeFile(join(directory, 'videos', video), 'private')
  db.prepare('INSERT INTO studio_videos VALUES (?,?,?,?,?,?,?)').run(
    video,
    'editor',
    id,
    'digest',
    'video/mp4',
    7,
    Date.now(),
  )
  const media = ({ url }) =>
    fetch(new URL('/__normie-video/' + video, url), {
      headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'video' },
    })
  assert.equal(await (await media(draft)).text(), 'private')
  assert.equal((await media(preview)).status, 404)
  clones.revokeTemplate(id)
  assert.equal(touchPortfolio(preview.url), false)
  assert.equal(touchPortfolio(draft.url), true)
  library.delete(archive)
  await clones.sweep()
  assert.equal((await stat(path)).size, zip.length)
})
