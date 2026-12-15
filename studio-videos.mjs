import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, renameSync, statSync } from 'node:fs'
import { mkdir, open, readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { partial } from './preview-server.mjs'

const maxBytes = 20 * 1024 * 1024
const idPattern = /^[a-f0-9]{32}$/
const day = 86400000
function fail(status, message) {
  throw Object.assign(Error(message), { status })
}

// Inspect a bounded amount of container metadata. MP4 files often put the
// movie header at the end, after many megabytes of compressed media.
async function hasVideo(file, type, length) {
  const handle = await open(file, 'r')
  try {
    async function read(start, size) {
      const buf = Buffer.alloc(size)
      const { bytesRead } = await handle.read(buf, 0, size, start)
      return buf.subarray(0, bytesRead)
    }
    if (type === 'video/webm') {
      const head = await read(0, Math.min(256 * 1024, length))
      const tracks = head.indexOf(Buffer.from('1654ae6b', 'hex'))
      return (
        head.readUInt32BE(0) === 0x1a45dfa3 &&
        head.subarray(4, 256).includes(Buffer.from('4282847765626d', 'hex')) &&
        tracks > 0 &&
        head.indexOf(Buffer.from('838101', 'hex'), tracks) > 0 &&
        /V_(?:VP8|VP9|AV1|MPEG4\/ISO\/AVC)/.test(head.toString('latin1', tracks))
      )
    }
    let remaining = 128
    async function* boxes(start, end) {
      while (start + 8 <= end && remaining-- > 0) {
        const head = await read(start, 16)
        const size = head.readUInt32BE()
        const header = size === 1 ? 16 : 8
        if (head.length < header) return
        const bytes = size === 1 ? Number(head.readBigUInt64BE(8)) : size || end - start
        if (bytes < header || start + bytes > end) return
        yield { name: head.toString('latin1', 4, 8), start, body: start + header, end: start + bytes }
        start += bytes
      }
    }
    let media = false,
      video = false
    for await (const box of boxes(0, length)) {
      if (box.start === 0 && (box.name !== 'ftyp' || box.end - box.body < 8)) return false
      if (box.name === 'mdat' && box.body < box.end) media = true
      if (box.name !== 'moov') continue
      for await (const track of boxes(box.body, box.end)) {
        if (track.name !== 'trak') continue
        for await (const data of boxes(track.body, track.end)) {
          if (data.name !== 'mdia') continue
          for await (const field of boxes(data.body, data.end)) {
            if (
              field.name === 'hdlr' &&
              field.body + 12 <= field.end &&
              (await read(field.body + 8, 4)).toString() === 'vide'
            )
              video = true
          }
        }
      }
    }
    return media && video
  } finally {
    await handle.close()
  }
}

function selected(project) {
  if (project.reel && !project.clone) return new Set([project.reel])
  return new Set(
    Object.values(project.layers || {})
      .map((layer) => layer.video)
      .filter(Boolean),
  )
}

// Keep Studio's draft and published reels seekable without reading the whole
// upload into memory. The caller resolves the owner or current publication.
export async function serveVideo(req, res, video) {
  if (!video) return res.writeHead(404).end()
  const { length, file, type } = video
  const range = req.headers.range
  const bounds = range && partial(range, length)
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
  res.setHeader('Accept-Ranges', 'bytes')
  if (range && !bounds) return res.writeHead(416, { 'Content-Range': 'bytes */' + length }).end()
  const [start, end] = bounds || [0, length - 1]
  if (bounds) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + length)
  res.writeHead(bounds ? 206 : 200, { 'Content-Type': type, 'Content-Length': end - start + 1 })
  if (req.method === 'HEAD') return res.end()
  return pipeline(createReadStream(file, { start, end }), res)
}

export function createVideos(db, directory) {
  const folder = join(directory, 'videos')
  db.exec(
    'CREATE TABLE IF NOT EXISTS studio_videos (' +
      'id TEXT PRIMARY KEY, owner TEXT NOT NULL, generation TEXT NOT NULL, digest TEXT NOT NULL,' +
      'type TEXT NOT NULL, bytes INTEGER NOT NULL, used INTEGER NOT NULL, UNIQUE(owner,generation,digest))',
  )
  const insert = db.prepare('INSERT INTO studio_videos VALUES (?,?,?,?,?,?,?)')
  const count = db.prepare(
    'SELECT count(*) AS files, coalesce(sum(bytes),0) AS bytes FROM studio_videos WHERE owner=?',
  )
  const duplicate = db.prepare('SELECT id FROM studio_videos WHERE owner=? AND generation=? AND digest=?')
  const find = db.prepare('SELECT type,bytes,used FROM studio_videos WHERE owner=? AND generation=? AND id=?')
  const current = db.prepare('SELECT 1 FROM sites WHERE owner=? AND version=?')
  const touch = db.prepare('UPDATE studio_videos SET used=? WHERE id=?')
  const expire = db.prepare(
    `DELETE FROM studio_videos WHERE used < ? AND NOT EXISTS (
      SELECT 1 FROM sites WHERE sites.owner=studio_videos.owner
      AND json_extract(sites.project,'$.generation')=studio_videos.generation
      AND (json_extract(sites.project,'$.reel')=studio_videos.id OR EXISTS (
        SELECT 1 FROM json_each(sites.project,'$.layers') AS layer
        WHERE json_extract(layer.value,'$.video')=studio_videos.id)))`,
  )
  const exists = db.prepare('SELECT 1 FROM studio_videos WHERE id=?')
  const active = new Set()
  function available(id, bytes) {
    const meta = statSync(join(folder, id), { throwIfNoEntry: false })
    return meta?.isFile() && meta.size === bytes
  }

  async function upload(owner, generation, req) {
    const type = req.headers['content-type']?.split(';')[0]
    if (!['video/webm', 'video/mp4'].includes(type)) fail(415, 'Choose an MP4 or WebM video.')
    if (Number(req.headers['content-length']) > maxBytes) fail(413, 'Choose a video up to 20 MB.')
    if (active.has(owner) || active.size >= 12) fail(429, 'An upload is in progress. Try again shortly.')
    active.add(owner)
    const id = randomBytes(16).toString('hex')
    const file = join(folder, id)
    let saved = false
    try {
      await mkdir(folder, { recursive: true })
      const hasher = createHash('sha256')
      // Some proxies deliver a chunked body without Content-Length. Stop
      // at the same cap and keep the socket available to return our error.
      let bytes = 0
      await pipeline(
        req.iterator({ destroyOnReturn: false }),
        async function* (stream) {
          for await (const chunk of stream) {
            bytes += chunk.length
            if (bytes > maxBytes) fail(413, 'Choose a video up to 20 MB.')
            hasher.update(chunk)
            yield chunk
          }
        },
        createWriteStream(file, { flags: 'wx', mode: 0o600 }),
      )
      if (bytes < 32 || !(await hasVideo(file, type, bytes)))
        fail(400, 'This file has no supported MP4 or WebM video track.')
      const digest = hasher.digest('hex')
      const previous = duplicate.get(owner, generation, digest)
      if (previous) {
        // A restored database can reference a missing or partial media file.
        // Relink the verified bytes under the existing ID so every draft and
        // publication referring to that upload recovers without republishing.
        if (!available(previous.id, bytes)) {
          renameSync(file, join(folder, previous.id))
          saved = true
        }
        touch.run(Date.now(), previous.id)
        return previous
      }
      const usage = count.get(owner)
      if (usage.files >= 16 || usage.bytes + bytes > 4 * maxBytes)
        fail(
          413,
          'Video storage is full. Each account can store 16 videos or 80 MB. Unpublished uploads expire after 7 days without use.',
        )
      insert.run(id, owner, generation, digest, type, bytes, Date.now())
      saved = true
      return { id }
    } finally {
      active.delete(owner)
      if (!saved) await unlink(file).catch(() => {})
    }
  }

  function validate(owner, project) {
    // Refresh the lease before compression yields to the expiry sweep.
    const locate = playback(owner, project.generation)
    for (const id of selected(project)) {
      if (!locate(id))
        fail(400, 'A video is no longer available for this portfolio. Upload it again or reset the video.')
    }
  }
  function playback(owner, generation, publication) {
    const allowed = publication && selected(publication.project)
    const version = publication?.version
    return (id) => {
      if (!idPattern.test(id)) return
      if (allowed && (!allowed.has(id) || !current.get(owner, version))) return
      const row = find.get(owner, generation, id)
      if (!row || !available(id, row.bytes)) return
      if (row.used < Date.now() - 3600000) touch.run(Date.now(), id)
      return { file: join(folder, id), length: row.bytes, type: row.type }
    }
  }

  async function sweep() {
    expire.run(Date.now() - 7 * day)
    // Also reclaim incomplete files left behind if the process exited mid-upload.
    for (const id of await readdir(folder).catch(() => [])) {
      if (!idPattern.test(id) || exists.get(id)) continue
      const file = join(folder, id)
      const meta = await stat(file).catch(() => null)
      if (meta && meta.mtimeMs < Date.now() - day && !exists.get(id)) await unlink(file).catch(() => {})
    }
  }
  return { upload, playback, validate, sweep }
}
