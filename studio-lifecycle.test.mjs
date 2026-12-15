import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import { strToU8, zipSync } from 'fflate'
import { createFlow } from './portfolio-flow.mjs'
import { createClones } from './studio-clones.mjs'
import { cloneReader } from './portfolio-source.mjs'

async function fixture(t) {
  const work = join(import.meta.dirname, 'work')
  await mkdir(work, { recursive: true })
  const directory = await mkdtemp(join(work, 'studio-lifecycle-'))
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE sites(owner TEXT PRIMARY KEY, version TEXT, project TEXT);' +
      'CREATE TABLE import_receipts(owner TEXT, request TEXT, month TEXT, PRIMARY KEY(owner,request))',
  )
  const spend = db.prepare('INSERT INTO import_receipts VALUES (?,?,?)')
  const clones = createClones(db, directory, 'sites.example.org', spend)
  t.after(async () => {
    clones.close()
    db.close()
    assert.equal(dirname(directory), work)
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  const zip = zipSync({
    'public/__capture/page-1.html': strToU8('<html><body><h1>Studio</h1></body></html>'),
  })
  const archive = createHash('sha256').update(zip).digest('hex')
  const file = join(directory, 'playback', archive + '.zip')
  await mkdir(dirname(file))
  await writeFile(file, zip)
  const design = {
    host: 'example.org',
    archive,
    elements: [{ id: 'e1', kind: 'text', tag: 'h1', text: 'Studio' }],
  }
  return { db, clones, directory, file, design }
}

test('maintenance expires stale scratch files and preserves active or unrelated files', async (t) => {
  const { directory, clones, file, design } = await fixture(t)
  clones.stage('owner', design)
  const old = new Date(Date.now() - 2 * 86400000)
  const stale = join(dirname(file), '.capture-' + randomUUID() + '.part')
  const active = join(dirname(file), '.capture-' + randomUUID() + '.part')
  const misc = join(dirname(file), '.capture-notes.part')
  const draft = join(directory, 'captures', 'draft-Foobar')
  await mkdir(draft, { recursive: true })
  for (const path of [stale, active, misc, join(draft, 'source.zip'), join(draft, 'untouched')])
    await writeFile(path, 'file')
  for (const path of [file, stale, misc, draft]) await utimes(path, old, old)
  await clones.sweep()
  await assert.rejects(readFile(stale), { code: 'ENOENT' })
  assert.deepEqual(await readdir(draft), ['untouched'])
  for (const path of [file, active, misc]) assert.ok((await readFile(path)).length)
})

test('only a verified snapshot reaches playback, replacing an interrupted old copy', async (t) => {
  const { directory, file } = await fixture(t)
  await unlink(file)
  const source = join(directory, 'saved.zip')
  const zip = zipSync({
    'public/__capture/page-1.html': strToU8(
      '<!doctype html><html><body><h1>Verified title</h1><p>Studio introductions</p></body></html>',
    ),
    'TOUR.md': strToU8('- https://studio.example/ → / · Interactive capture'),
    'quality.json': strToU8(JSON.stringify({ summary: { build: 'passed' } })),
  })
  const archive = createHash('sha256').update(zip).digest('hex')
  const target = join(directory, 'playback', archive + '.zip')
  await writeFile(source, zip)
  await writeFile(target, zip.subarray(0, 30))
  const read = cloneReader({ hosted: false, directory, resolveArchive: () => source })
  const result = await read('archive:saved.zip', () => {})
  assert.equal(result.archive, archive)
  assert.ok(result.elements.some((e) => e.text === 'Verified title'))
  assert.deepEqual(await readFile(source), Buffer.from(zip))
  await writeFile(source, 'interrupted')
  await assert.rejects(read('archive:saved.zip', () => {}))
  assert.deepEqual(await readFile(target), Buffer.from(zip))
  assert.deepEqual(await readdir(dirname(target)), [archive + '.zip'])
})

test('active draft visits extend retention and a lost archive cannot be billed or published', async (t) => {
  const { db, clones, file, design } = await fixture(t)
  const { generation } = clones.stage('owner', design)
  db.exec('UPDATE studio_clones SET created=0')
  clones.lookup('owner', generation)
  assert.ok(db.prepare('SELECT created FROM studio_clones').get().created > 0)
  await unlink(file)
  assert.throws(
    () => clones.saveClone('owner', generation, '2026-01', design, { e1: 'headline' }),
    /Missing capture/,
  )
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM import_receipts').get().n, 0)
  assert.throws(() => clones.lookup('owner', generation), { status: 404 })
})

test('unpublishing during ZIP opening also revokes the pending playback', async (t) => {
  const { db, clones, design } = await fixture(t)
  const generation = randomUUID()
  clones.saveClone('owner', generation, '2026-01', design, { e1: 'headline' })
  const publication = { version: randomUUID(), project: { generation } }
  db.prepare('INSERT INTO sites VALUES (?,?,?)').run(
    'owner',
    publication.version,
    JSON.stringify(publication.project),
  )
  const view = clones.view('owner', generation, 'https://reader.sites.example.org', publication)
  clones.revoke('owner', publication.version)
  db.exec('DELETE FROM sites')
  await assert.rejects(view, { status: 404 })
})

test('re-uploading a missing or truncated video restores its original published ID', async (t) => {
  const { db, clones, directory } = await fixture(t)
  const generation = randomUUID()
  const bytes = Buffer.concat([
    Buffer.from('1a45dfa34282847765626d1654ae6b838101', 'hex'),
    Buffer.from('V_VP9'),
    Buffer.alloc(64),
  ])
  function upload() {
    const req = Readable.from([bytes])
    req.headers = { 'content-type': 'video/webm' }
    return clones.videos.upload('owner', generation, req)
  }
  const { id } = await upload()
  const file = join(directory, 'videos', id)
  const project = { generation, layers: { nscene: { video: id } } }
  db.prepare('INSERT INTO sites VALUES (?,?,?)').run('owner', 'version', JSON.stringify(project))
  const play = clones.videos.playback('owner', generation, { version: 'version', project })
  for (const corrupt of [() => unlink(file), () => writeFile(file, bytes.subarray(0, 12))]) {
    await corrupt()
    assert.equal(play(id), undefined)
    assert.throws(() => clones.videos.validate('owner', project), { status: 400 })
    assert.equal((await upload()).id, id)
    assert.deepEqual(await readFile(play(id).file), bytes)
    clones.videos.validate('owner', project)
  }
})

test('replaced local ZIPs get a fresh verification and draining waits for queued matches', async (t) => {
  let version = 0,
    month = '2026-01',
    calls = 0
  const receipts = []
  const release = Promise.withResolvers()
  const flow = createFlow({
    read: async () => ({ host: 'v' + ++version, elements: [{ id: 'e1' }], preview: Buffer.from('preview') }),
    left: () => 10,
    month: () => month,
    credited: { get: () => false },
    spend: { run: (...args) => receipts.push(args) },
    mapper: async () => {
      calls++
      await release.promise
      return { fields: { name: 'Nia', headline: 'Designer' }, bindings: { e1: 'name' } }
    },
  })
  t.after(() => flow.close())
  for (let n = 1; n <= 2; n++) {
    const job = flow.prepare('local', { requestId: randomUUID(), file: 'design.zip' })
    await setImmediate()
    assert.equal(job.host, 'v' + n)
  }
  const owners = ['one', 'two', 'three', 'four']
  const prepared = owners.map((owner) => flow.prepare(owner, { requestId: randomUUID(), template: 0 }))
  await setImmediate()
  const jobs = owners.map((owner, i) =>
    flow.generate(owner, { requestId: randomUUID(), text: 'Nia', sourceId: prepared[i].id }),
  )
  await setImmediate()
  assert.equal(calls, 3)
  const drained = flow.drain()
  assert.throws(() => flow.prepare('next', { requestId: randomUUID(), template: 0 }), { status: 503 })
  month = '2026-02'
  release.resolve()
  await drained
  assert.ok(jobs.every((job) => job.state === 'done'))
  assert.equal(receipts.length, 4)
  assert.ok(receipts.every(([, , period]) => period === month))
})
