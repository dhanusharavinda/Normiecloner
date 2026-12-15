import { resolve, join, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readdir, stat, unlink } from 'node:fs/promises'
import { playPortfolio, closePortfolios } from './preview-server.mjs'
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
    omit: !bindings[e.id] && omit.includes(e.id),
  }))
}

function adapter(host) {
  if (/(^|\.)andreysol\.in$/i.test(host)) return andreyVisuals
  if (/(^|\.)alche\.studio$/i.test(host)) return cloneVisuals
  if (/(^|\.)bombaydreamer\.com$/i.test(host)) return bombayVisuals
  return null
}

export function createClones(db, directory, domain, spend) {
  const folder = resolve(directory, 'playback')
  const videos = createVideos(db, directory)
  db.exec(`CREATE TABLE IF NOT EXISTS studio_clones (
    owner TEXT NOT NULL, generation TEXT NOT NULL, archive TEXT NOT NULL, host TEXT NOT NULL,
    slots TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(owner,generation))`)
  const put = db.prepare('INSERT INTO studio_clones VALUES (?,?,?,?,?,?)')
  const match = 'EXISTS (SELECT 1 FROM import_receipts r WHERE r.owner=c.owner AND r.request=c.generation)'
  const find = db.prepare(
    'SELECT archive,host,slots,' + match + ' AS matched FROM studio_clones c WHERE owner=? AND generation=?',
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
  const dropOld = db.prepare(`DELETE FROM studio_clones WHERE created < ? AND NOT EXISTS (
    SELECT 1 FROM sites WHERE sites.owner=studio_clones.owner
    AND json_extract(sites.project,'$.generation')=studio_clones.generation)`)
  async function sweep() {
    dropOld.run(Date.now() - 90 * 86400000)
    await videos.sweep()
    const files = await readdir(folder).catch(() => [])
    for (const file of files) {
      if (!/^[a-f0-9]{64}\.zip$/.test(file)) continue
      const path = join(folder, file)
      const metadata = await stat(path).catch(() => null)
      if (metadata && Date.now() - metadata.mtimeMs > 86400000 && !inUse.get(file.slice(0, -4)))
        await unlink(path).catch(() => {})
    }
  }
  const timer = setInterval(() => sweep().catch(() => {}), 3600000)
  timer.unref()
  // An editable local design has a private playback ID but no import receipt.
  // Reuse it for the same archive so layer IDs and uploaded media stay valid.
  function stage(owner, design) {
    if (!/^[a-f0-9]{64}$/.test(design.archive)) throw Error('Missing capture')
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
    if (!/^[a-f0-9]{64}$/.test(design.archive)) throw Error('Missing capture')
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
  function lookup(owner, id) {
    const row = typeof id === 'string' && find.get(owner, id)
    if (!row)
      throw Object.assign(Error('This editable build is no longer available. Reopen the original clone.'), {
        status: 404,
      })
    return row
  }
  async function view(owner, id, parent, publication) {
    const row = lookup(owner, id)
    const file = join(folder, row.archive + '.zip')
    const visuals = row.matched ? adapter(row.host) : null
    const prefix =
      '(' + installClone.toString() + ')(' + JSON.stringify(parent) + ',' + (visuals?.toString() || 'null')
    const suffix = ',' + installInspector.toString() + ')'
    const script =
      visuals === bombayVisuals
        ? (jsx) => prefix + ',' + JSON.stringify(bombayAssets(jsx)).replaceAll('<', '\\u003c') + suffix
        : prefix + ',null' + suffix
    const url = await playPortfolio(file, parent, {
      domain,
      script,
      generation: id,
      owner,
      version: row.matched ? publication?.version : 'design',
      getVideo: videos.playback(owner, id, publication),
    })
    return { url, host: row.host, slots: JSON.parse(row.slots), designOnly: !row.matched }
  }
  return {
    saveClone,
    stage,
    matched(owner, archive) {
      return saved
        .all(owner, archive)
        .filter((row) => row.matched)
        .map((row) => row.generation)
    },
    view,
    lookup,
    videos,
    revoke(owner, version) {
      closePortfolios(folder + sep, owner, version)
    },
    close() {
      clearInterval(timer)
      closePortfolios(folder + sep)
    },
  }
}
