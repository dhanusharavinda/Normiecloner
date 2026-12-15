import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCatalog } from './studio-catalog.mjs'
import { cloneReader } from './portfolio-source.mjs'
import { cleanProject, cleanTheme, limits } from './portfolio/model.mjs'
import { capturedFields } from './real-template-maps.mjs'

const sources = [
  ['animaticss', 'Animaticss', 'animaticss.com'],
  ['patrick', 'Patrick Tischendorf', 'www.patricktischendorf.de'],
  ['vandana', 'Vandana', 'vandanar.design'],
]

// The installer is a local maintenance command. No downloaded project code,
// archive, cover or customer data needs to be added to the public repository.
export function makeTemplate(key, capture) {
  const { host, archive, theme, preview, review } = capture
  const source = sources.find((entry) => entry[0] === key)
  if (!source || source[2] !== host || !/^[a-f0-9]{64}$/.test(archive) || !preview?.length)
    throw Error('Expected the verified Normie archive for ' + key)
  const {
    bindings,
    fields,
    edits,
    formats = {},
    elements = capture.elements,
  } = capturedFields(key, capture.elements)
  const text = new Set(elements.filter((e) => ['text', 'link'].includes(e.kind)).map((e) => e.id))
  for (const id of [...Object.keys(bindings), ...Object.keys(edits), ...Object.keys(formats)])
    if (!text.has(id)) throw Error('Expected a text element for ' + key + ' ' + id)
  const sample = cleanProject({ generation: randomUUID(), clone: true, fields, edits })
  if (
    !sample.fields.name ||
    !sample.fields.headline ||
    !Object.values(bindings).length ||
    Object.values(bindings).some((field) => !Object.hasOwn(limits, field))
  )
    throw Error('Incomplete template profile for ' + key)
  const design = {
    recipe: key,
    host,
    archive,
    theme: cleanTheme(theme),
    textOnly: true,
    review: !!review,
    elements: elements.map((e) => (formats[e.id] ? { ...e, format: formats[e.id] } : e)),
    sample: { fields: sample.fields, edits: sample.edits },
  }
  return { id: 'normie-' + key, name: source[1], design, plan: { bindings, omit: [] }, cover: preview }
}

export async function installTemplates({ directory, downloads, recapture = false, log = console.log }) {
  await mkdir(directory, { recursive: true })
  const files = await readdir(downloads).catch((error) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const read = cloneReader({ hosted: false, directory, resolveArchive: (file) => join(downloads, file) })
  const rows = []
  for (const [key, name, host] of sources) {
    const prefix = host.replaceAll('.', '-') + '-'
    const file =
      !recapture &&
      files
        .filter((f) => f.startsWith(prefix) && /^\d+\.zip$/.test(f.slice(prefix.length)))
        .sort()
        .at(-1)
    log(name + ' · ' + (file || 'New Normie capture'))
    const capture = await read(file ? 'archive:' + file : 'https://' + host + '/', log)
    const row = makeTemplate(key, capture)
    rows.push(row)
    log(
      name +
        ' · ' +
        Object.keys(row.plan.bindings).length +
        ' linked labels · ' +
        Object.keys(row.design.sample.edits).length +
        ' sample edits',
    )
  }
  const db = new DatabaseSync(join(directory, 'studio.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout=5000')
    createCatalog(db, { directory })
    const write =
      db.prepare(`INSERT INTO studio_templates(id,version,name,host,archive,design,plan,cover,published,updated)
      VALUES (?,?,?,?,?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version, name=excluded.name,
      host=excluded.host,archive=excluded.archive,design=excluded.design,plan=excluded.plan,cover=excluded.cover,
      published=1,updated=excluded.updated`)
    db.exec('BEGIN IMMEDIATE')
    const now = Date.now()
    for (const [index, row] of rows.entries()) {
      const { id, name, design, plan, cover } = row
      write.run(
        id,
        randomUUID(),
        name,
        design.host,
        design.archive,
        JSON.stringify(design),
        JSON.stringify(plan),
        cover,
        now - index,
      )
    }
    db.exec('COMMIT')
    log('Installed three interactive templates.')
  } finally {
    db.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const paths = args.filter((arg) => arg !== '--recapture')
  await installTemplates({
    directory: resolve(paths[0] || 'work/studio'),
    downloads: resolve(paths[1] || 'downloads'),
    recapture: args.includes('--recapture'),
  })
}
