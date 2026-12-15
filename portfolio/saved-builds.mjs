import { cleanProject } from './model.mjs'

// Browser-only drafts use a content digest, so a renamed ZIP reopens and
// two visits to the same domain with different captures never share edits.
let database
function storage() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('normie-saved-builds', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('drafts')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result)
    })
  }
  return database
}
function name(owner, archive, staged) {
  return [owner, archive, staged ? 'design' : 'matched']
}
export async function writeBuild(owner, build, project, version) {
  const db = await storage()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('drafts', 'readwrite')
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
    tx.objectStore('drafts').put(
      { project, version, still: !!build.still },
      name(owner, build.archive, build.staged),
    )
  })
}
export async function readBuild(owner, archive, staged) {
  try {
    const db = await storage()
    const result = await new Promise((resolve, reject) => {
      const req = db
        .transaction('drafts')
        .objectStore('drafts')
        .get(name(owner, archive, staged))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    if (result?.project?.clone)
      return { project: restoreDraft(result.project), version: result.version, still: !!result.still }
  } catch {
    // When storage is unavailable, the active draft or publication can still open.
  }
}
export function restoreDraft(data) {
  // A URL or email can be incomplete while the user is typing. The publish
  // endpoint still validates the finished values.
  const project = cleanProject({
    ...data,
    fields: { ...data.fields, email: '', link1: '', link2: '', profile: '' },
  })
  for (const field of ['email', 'profile', 'link1', 'link2']) {
    if (typeof data.fields[field] === 'string') project.fields[field] = data.fields[field]
  }
  return project
}
