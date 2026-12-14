import { mkdtemp, mkdir, unlink, rmdir } from 'node:fs/promises'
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

export function cloneReader({ hosted, directory, resolveArchive }) {
  return async function read(address, progress) {
    if (address.startsWith('archive:')) {
      const file = address.slice(8)
      if (hosted || !resolveArchive || !/^[\w.-]+\.zip$/.test(file)) throw Error('Invalid archive')
      progress('Checking saved playback')
      const result = await analyzeClone(resolveArchive(file))
      return { ...result, file }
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
      return await analyzeClone(privateFile)
    } finally {
      await unlink(privateFile).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
      await rmdir(dir)
    }
  }
}
