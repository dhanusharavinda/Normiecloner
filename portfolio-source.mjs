import { mkdtemp, mkdir, unlink, rmdir, copyFile, constants, utimes, rename } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { build } from './clone-build.mjs'
import { analyzeClone } from './clone-analysis.mjs'
import { publicURL } from './reference.mjs'
import { preset, templates } from './portfolio/model.mjs'

export function templateSource(index) {
  const theme = preset(index)
  const slots = [
    ['header', 'strong', 'Display name'],
    ['intro', 'span', 'Role'],
    ['intro', 'h1', 'Headline'],
    ['intro', 'p', 'Introduction'],
    ['intro', 'img', 'Portrait'],
    ['projects', 'h2', 'Selected work'],
    ['projects', 'h3', 'Project one'],
    ['projects', 'p', 'First project description'],
    ['projects', 'a', 'Project link'],
    ['projects', 'h3', 'Project two'],
    ['projects', 'p', 'Second project description'],
    ['projects', 'a', 'Project link'],
    ['skills', 'p', 'Core skills'],
    ['experience', 'p', 'Career history'],
    ['education', 'p', 'Education'],
    ['contact', 'a', 'Email'],
    ['contact', 'a', 'Professional profile'],
  ]
  const elements = slots.map(([section, tag, text], i) => ({
    id: 'e' + (i + 1),
    section,
    tag,
    text,
    kind: tag === 'img' ? 'image' : tag === 'a' ? 'link' : 'text',
  }))
  return { host: templates[index][0], template: index, theme, elements }
}

// Preserve the verified build, including styles, motion and local assets.
// Neither the original path nor a user-supplied filename becomes a public route.
export async function archiveDigest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function retainCapture(file, directory) {
  const folder = path.resolve(directory, 'playback')
  await mkdir(folder, { recursive: true })
  // Verify, hash and publish the same private snapshot. A saved download
  // may change while Chromium is measuring it. Never expose a partial copy
  // at the final path, even if a previous process died during a write.
  const pending = path.join(folder, '.capture-' + randomUUID() + '.part')
  try {
    await copyFile(file, pending, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    const now = new Date()
    await utimes(pending, now, now)
    const result = await analyzeClone(pending)
    const archive = await archiveDigest(pending)
    const target = path.join(folder, archive + '.zip')
    // Windows can lock the target while another preview has it open.
    // Reuse it only after confirming the bytes, including after a crash.
    let intact = false
    try {
      if ((await archiveDigest(target)) === archive) {
        await utimes(target, now, now)
        intact = true
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (!intact) await rename(pending, target)
    return { ...result, archive }
  } finally {
    await unlink(pending).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
  }
}

export function cloneReader({ hosted, directory, resolveArchive, domain }) {
  return async function read(address, progress) {
    if (hosted && !domain) throw Object.assign(Error('Missing playback domain'), { status: 501 })
    if (address.startsWith('archive:')) {
      const file = address.slice(8)
      if (hosted || !resolveArchive || !/^[\w.-]+\.zip$/.test(file)) throw Error('Invalid archive')
      progress('Checking saved playback')
      return { ...(await retainCapture(resolveArchive(file), directory)), file }
    }
    const url = publicURL(address)
    const folder = path.resolve(directory, 'captures')
    await mkdir(folder, { recursive: true })
    const dir = await mkdtemp(path.join(folder, 'draft-'))
    const privateFile = path.join(dir, 'source.zip')
    const job = {
      started: Date.now(),
      set status(value) {
        progress(value)
      },
    }
    try {
      await build(job, url.href, 1, true, { privateFile, hosted })
      progress('Checking the cloned page and measuring its elements')
      return await retainCapture(privateFile, directory)
    } finally {
      await unlink(privateFile).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
      await rmdir(dir)
    }
  }
}
