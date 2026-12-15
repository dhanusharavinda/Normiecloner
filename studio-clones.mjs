import { resolve, join, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { readdir, rmdir, stat, unlink } from 'node:fs/promises'
import { playPortfolio, closePortfolios, touchPortfolio } from './preview-server.mjs'
import { createVideos } from './studio-videos.mjs'
import { installClone } from './portfolio/clone-runtime.mjs'
import { installInspector } from './portfolio/inspect-runtime.mjs'
import { cloneVisuals } from './portfolio/clone-visuals.mjs'
import { andreyVisuals } from './portfolio/clone-andrey.mjs'
import { bombayVisuals, bombayAssets } from './portfolio/clone-bombay.mjs'

const selector = /^body(?:>[a-z][a-z0-9-]{0,31}:nth-of-type\([1-9]\d{0,3}\)){1,24}$/
function describe(design, bindings, omit = []) {
  return design.elements.map((e) => ({
    id: e.id,
    tag: e.tag,
    kind: e.kind,
    section: e.section,
    text: e.text,
    selector: selector.test(e.selector) ? e.selector : '',
    field: bindings[e.id] || '',
    ...(design.textOnly ? { textOnly: true, format: e.format } : {}),
    omit: !bindings[e.id] && omit.includes(e.id),
  }))
}

function adapter(host) {
  if (/(^|\.)andreysol\.in$/i.test(host)) return andreyVisuals
  if (/(^|\.)alche\.studio$/i.test(host)) return cloneVisuals
  if (/(^|\.)bombaydreamer\.com$/i.test(host)) return bombayVisuals
  return null
}

function playbackScript(parent, visuals) {
  const prefix =
    '(' + installClone.toString() + ')(' + JSON.stringify(parent) + ',' + (visuals?.toString() || 'null')
  const suffix = ',' + installInspector.toString() + ')'
  return visuals === bombayVisuals
    ? (jsx) => prefix + ',' + JSON.stringify(bombayAssets(jsx)).replaceAll('<', '\\u003c') + suffix
    : prefix + ',null' + suffix
}

export function createClones(db, directory, domain, spend, { usesTemplate = () => false } = {}) {
  const folder = resolve(directory, 'playback')
  const videos = createVideos(db, directory)
  const templateOwner = 'template:' + randomUUID()
  db.exec(`CREATE TABLE IF NOT EXISTS studio_clones (
    owner TEXT NOT NULL, generation TEXT NOT NULL, archive TEXT NOT NULL, host TEXT NOT NULL,
    slots TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(owner,generation));
    CREATE INDEX IF NOT EXISTS studio_clones_archive ON studio_clones(archive,owner,created DESC)`)
  const put = db.prepare('INSERT INTO studio_clones VALUES (?,?,?,?,?,?)')
  const match = 'EXISTS (SELECT 1 FROM import_receipts r WHERE r.owner=c.owner AND r.request=c.generation)'
  const find = db.prepare(
    'SELECT archive,host,slots,created,' +
      match +
      ' AS matched FROM studio_clones c WHERE owner=? AND generation=?',
  )
  const saved = db.prepare(
    'SELECT generation,' +
      match +
      ' AS matched FROM studio_clones c WHERE owner=? AND archive=? ORDER BY created DESC',
  )
  const update = db.prepare(
    'UPDATE studio_clones SET slots=?, created=? WHERE owner=? AND generation=? AND archive=?',
  )
  const inUse = db.prepare('SELECT 1 FROM studio_clones WHERE archive=? LIMIT 1')
  const touch = db.prepare('UPDATE studio_clones SET created=? WHERE owner=? AND generation=?')
  const published = db.prepare('SELECT 1 FROM sites WHERE owner=? AND version=?')
  let closed = false
  function available(archive) {
    if (!/^[a-f0-9]{64}$/.test(archive)) return false
    const meta = statSync(join(folder, archive + '.zip'), { throwIfNoEntry: false })
    return meta?.isFile() && meta.size > 0
  }
  const dropOld = db.prepare(`DELETE FROM studio_clones WHERE created < ? AND NOT EXISTS (
    SELECT 1 FROM sites WHERE sites.owner=studio_clones.owner
    AND json_extract(sites.project,'$.generation')=studio_clones.generation)`)
  async function sweep() {
    if (closed) return
    dropOld.run(Date.now() - 90 * 86400000)
    await videos.sweep()
    // A hard stop can leave an interrupted packing job behind. Reclaim
    // only generated archives. Leave unfamiliar contents and symlinks alone.
    const captures = resolve(directory, 'captures')
    const drafts = await readdir(captures, { withFileTypes: true }).catch(() => [])
    for (const draft of drafts) {
      if (closed) return
      if (!draft.isDirectory() || !/^draft-[a-zA-Z0-9]{6}$/.test(draft.name)) continue
      const path = join(captures, draft.name)
      const info = await stat(path).catch(() => null)
      if (!info || Date.now() - info.mtimeMs <= 86400000) continue
      await unlink(join(path, 'source.zip')).catch(() => {})
      await rmdir(path).catch(() => {})
    }
    const files = await readdir(folder).catch(() => [])
    for (const file of files) {
      if (closed) return
      const partial = /^\.capture-[a-f0-9-]{36}\.part$/.test(file)
      if (!partial && !/^[a-f0-9]{64}\.zip$/.test(file)) continue
      const path = join(folder, file)
      const metadata = await stat(path).catch(() => null)
      if (
        !closed &&
        metadata &&
        Date.now() - metadata.mtimeMs > 86400000 &&
        (partial || (!inUse.get(file.slice(0, -4)) && !usesTemplate(file.slice(0, -4))))
      )
        await unlink(path).catch(() => {})
    }
  }
  const timer = setInterval(() => sweep().catch(() => {}), 3600000)
  timer.unref()
  // An editable local design has a private playback ID but no import receipt.
  // Reuse it for the same archive so layer IDs and uploaded media stay valid.
  function stage(owner, design) {
    if (!available(design.archive)) throw Error('Missing capture')
    const pending = saved.all(owner, design.archive).find((row) => !row.matched)
    // Animated pages can expose a different number or order of elements
    // on every visit. Match the exact slot list that the owner edited.
    if (pending) {
      const row = find.get(owner, pending.generation)
      update.run(row.slots, Date.now(), owner, pending.generation, design.archive)
      return { generation: pending.generation, elements: JSON.parse(row.slots) }
    }
    const generation = randomUUID()
    const elements = describe(design, {}).map((slot, i) => {
      const { size, context, group, groupIndex, collection, control } = design.elements[i]
      return { ...slot, size, context, group, groupIndex, collection, control }
    })
    put.run(owner, generation, design.archive, design.host, JSON.stringify(elements), Date.now())
    return { generation, elements }
  }
  function saveClone(owner, generation, period, design, bindings, omit) {
    // Losing the playback volume between capture and matching must not
    // charge a credit for a draft that cannot open.
    if (!available(design.archive)) throw Error('Missing capture')
    db.exec('BEGIN')
    try {
      const slots = JSON.stringify(describe(design, bindings, omit))
      if (!update.run(slots, Date.now(), owner, generation, design.archive).changes)
        put.run(owner, generation, design.archive, design.host, slots, Date.now())
      spend.run(owner, generation, period)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function lookup(owner, id, editing = true) {
    const row = typeof id === 'string' && find.get(owner, id)
    if (!row || !available(row.archive))
      throw Object.assign(Error('This editable build is no longer available. Reopen the original clone.'), {
        status: 404,
      })
    if (editing && Date.now() - row.created > 86400000) touch.run(Date.now(), owner, id)
    return row
  }
  async function view(owner, id, parent, publication) {
    const row = lookup(owner, id, !publication)
    const file = join(folder, row.archive + '.zip')
    const url = await playPortfolio(file, parent, {
      domain,
      script: playbackScript(parent, row.matched ? adapter(row.host) : null),
      generation: id,
      owner,
      version: row.matched ? publication?.version : 'design',
      getVideo: videos.playback(owner, id, publication),
    })
    // The ZIP opens asynchronously. A new publication or shutdown may have
    // revoked the version before the playback listener finished opening.
    if (closed || (publication && !published.get(owner, publication.version))) {
      closePortfolios(folder + sep, owner, row.matched ? publication?.version : 'design')
      throw Object.assign(Error('This portfolio is no longer available.'), { status: 404 })
    }
    const slots = JSON.parse(row.slots)
    return {
      url,
      host: row.host,
      slots,
      designOnly: !row.matched,
      ...(slots[0]?.textOnly ? { textOnly: true } : {}),
    }
  }
  // Only the archive and sample fields are shared. Library previews have
  // their own playback origin and cannot resolve any owner's video uploads.
  async function templateView(id, design, { bindings, omit }, parent) {
    const unavailable = () => Object.assign(Error('This template preview is unavailable.'), { status: 404 })
    if (closed || !available(design.archive)) throw unavailable()
    const url = await playPortfolio(join(folder, design.archive + '.zip'), parent, {
      domain,
      script: playbackScript(parent, adapter(design.host)),
      generation: 'template',
      owner: templateOwner,
      version: id,
      getVideo: () => undefined,
    })
    if (closed || !touchPortfolio(url)) throw unavailable()
    return {
      url,
      host: design.host,
      slots: describe(design, bindings, omit),
      designOnly: false,
      ...(design.textOnly ? { textOnly: true } : {}),
    }
  }
  return {
    saveClone,
    sweep,
    stage,
    matched(owner, archive) {
      if (!available(archive)) return []
      return saved
        .all(owner, archive)
        .filter((row) => row.matched)
        .map((row) => row.generation)
    },
    view,
    templateView,
    revokeTemplate(id) {
      closePortfolios(folder + sep, templateOwner, id)
    },
    lookup,
    videos,
    revoke(owner, version) {
      closePortfolios(folder + sep, owner, version)
    },
    close() {
      closed = true
      clearInterval(timer)
      closePortfolios(folder + sep)
    },
  }
}
