import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { cleanTheme, limits } from './portfolio/model.mjs'
import { sampleText } from './portfolio/samples.mjs'
import { MatchingError, templateFields, validateTemplateMap } from './portfolio-ai.mjs'

function fail(status, message) {
  throw Object.assign(Error(message), { status })
}

function templateName(value) {
  const name = typeof value === 'string' && value.trim()
  if (!name || name.length > 64 || /[\x00-\x1f\x7f]/.test(name))
    fail(400, 'Enter a template name of up to 64 characters.')
  return name
}

// Library rows belong to the installation. No résumé, user edit, video
// permissions or credential-bearing source URL belongs to a template.
export function createCatalog(db, { hosted, directory, domain, curator, capturedOnly = false }) {
  db.exec(`CREATE TABLE IF NOT EXISTS studio_templates (
    id TEXT PRIMARY KEY, version TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL,
    archive TEXT NOT NULL, design TEXT NOT NULL, plan TEXT NOT NULL, cover BLOB NOT NULL,
    published INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS studio_template_archive ON studio_templates(archive)`)
  const list =
    db.prepare(`SELECT id,version,name,host,published,json_extract(design,'$.textOnly') AS textOnly FROM studio_templates
    WHERE published=1 OR ? ORDER BY updated DESC, id`)
  const lookup = db.prepare('SELECT * FROM studio_templates WHERE id=?')
  const cover = db.prepare('SELECT cover FROM studio_templates WHERE id=? AND (published=1 OR ?)')
  const uses = db.prepare('SELECT 1 FROM studio_templates WHERE archive=? LIMIT 1')
  const put = db.prepare('INSERT INTO studio_templates VALUES (?,?,?,?,?,?,?,?,0,?)')
  const update = db.prepare(`UPDATE studio_templates SET name=?, plan=?, published=?, version=?, updated=?
    WHERE id=? AND version=?`)
  const remove = db.prepare('DELETE FROM studio_templates WHERE id=? AND version=?')
  const canManage = (owner) => !hosted || (!!curator && owner === curator)
  function authorize(owner) {
    if (!canManage(owner)) fail(403, 'Only the template curator can change this library.')
    if (hosted && !domain) fail(503, 'Configure the playback domain to use imported templates.')
  }
  function load(owner, id, version, allowDraft = false) {
    const row = typeof id === 'string' && lookup.get(id)
    if (!row || (!row.published && !(allowDraft && canManage(owner))))
      fail(404, 'This template is unavailable. Choose another design.')
    if (version !== row.version) fail(409, 'This template changed. Reopen it from the gallery.')
    if (hosted && !domain) fail(503, 'Interactive templates need a playback domain.')
    const file = statSync(join(directory, 'playback', row.archive + '.zip'), { throwIfNoEntry: false })
    if (!file?.isFile() || !file.size)
      fail(404, 'The template archive is unavailable. Choose another design.')
    return row
  }
  function planFor(elements, input) {
    try {
      return validateTemplateMap(elements, input)
    } catch (error) {
      if (error instanceof MatchingError && error.status === 400) throw error
      fail(400, 'Check the field assignments and try again.')
    }
  }
  return {
    canManage,
    usesTemplate: (archive) => !!uses.get(archive),
    checkImport(owner, name) {
      authorize(owner)
      return templateName(name)
    },
    list(owner) {
      if (hosted && !domain) return []
      return list
        .all(Number(canManage(owner)))
        .filter((row) => !capturedOnly || row.textOnly || !row.published)
        .map(({ textOnly, ...row }) => ({
          ...row,
          published: !!row.published,
          ...(textOnly ? { textOnly: true } : {}),
        }))
    },
    cover(owner, id) {
      if (hosted && !domain) return
      return cover.get(id, Number(canManage(owner)))?.cover
    },
    add(owner, name, { design, preview }, mapping) {
      authorize(owner)
      const { archive, host, elements, theme, review } = design
      if (!/^[a-f0-9]{64}$/.test(archive) || !preview) fail(400, 'Missing capture.')
      const plan = capturedOnly ? { bindings: {}, omit: [] } : planFor(elements, mapping)
      const id = randomUUID()
      const data = {
        archive,
        host,
        elements,
        theme: cleanTheme(theme),
        review: !!review,
        ...(capturedOnly ? { textOnly: true, sample: { fields: sampleText('portrait'), edits: {} } } : {}),
      }
      const bytes = Buffer.from(preview.slice('data:image/jpeg;base64,'.length), 'base64')
      put.run(
        id,
        randomUUID(),
        templateName(name),
        host,
        archive,
        JSON.stringify(data),
        JSON.stringify(plan),
        bytes,
        Date.now(),
      )
      return id
    },
    select(owner, id, version) {
      const row = load(owner, id, version)
      const design = JSON.parse(row.design)
      const plan = JSON.parse(row.plan)
      if (capturedOnly && !design.textOnly) fail(400, 'Choose an interactive text template.')
      if (design.textOnly && !design.sample) design.sample = { fields: sampleText('portrait'), edits: {} }
      // Use this revision for the whole interview. A curator can update the
      // library later without changing anyone's generated project.
      design.plan = plan
      design.elements = design.elements.map((e) =>
        plan.bindings[e.id] ? { ...e, templateField: plan.bindings[e.id] } : e,
      )
      return {
        design,
        name: row.name,
        preview: 'data:image/jpeg;base64,' + Buffer.from(row.cover).toString('base64'),
      }
    },
    async preview(owner, { id, version }, clones, origin) {
      const row = load(owner, id, version, true)
      const design = JSON.parse(row.design)
      const plan = JSON.parse(row.plan)
      const view = await clones.templateView(id, design, plan, origin)
      const options =
        canManage(owner) && !design.recipe
          ? Object.fromEntries(
              design.elements.map((e) => [
                e.id,
                design.textOnly && e.kind === 'image' ? [] : templateFields(e),
              ]),
            )
          : undefined
      return {
        view,
        theme: design.theme,
        review: design.review,
        options,
        ...(design.sample ? { sample: design.sample } : {}),
      }
    },
    edit(owner, body, clones) {
      authorize(owner)
      const { id, version, published, plan, name } = body
      const row = typeof id === 'string' && lookup.get(id)
      if (!row || row.version !== version) fail(409, 'This template changed. Reopen it from the gallery.')
      const design = JSON.parse(row.design)
      if (design.recipe) fail(400, 'Update this design with the template installer.')
      if (body.remove === true) {
        remove.run(id, version)
      } else {
        if (typeof published !== 'boolean') fail(400, 'Choose a template visibility.')
        const next = planFor(design.elements, plan)
        if (design.textOnly && Object.values(next.bindings).some((field) => !Object.hasOwn(limits, field)))
          fail(400, 'Assign text fields only.')
        update.run(
          templateName(name),
          JSON.stringify(next),
          Number(published),
          randomUUID(),
          Date.now(),
          id,
          version,
        )
      }
      clones.revokeTemplate(id)
      return { saved: true }
    },
  }
}
