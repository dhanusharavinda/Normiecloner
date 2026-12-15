import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Zip, ZipPassThrough } from 'fflate'

// Page scripts, styles and photos already live in the public HTML. Stream the
// optional video as a sibling so a large reel never needs a second RAM copy.
async function* archive(html, reel, filename) {
  const chunks = []
  const zip = new Zip((error, chunk) => {
    if (error) throw error
    chunks.push(chunk)
  })
  const index = new ZipPassThrough('index.html')
  zip.add(index)
  index.push(html, true)
  yield* chunks.splice(0)
  if (reel) {
    const video = new ZipPassThrough(filename)
    zip.add(video)
    for await (const chunk of createReadStream(reel.file)) {
      video.push(chunk)
      yield* chunks.splice(0)
    }
    if (video.size !== reel.length) throw Error('Could not read the entire video.')
    video.push(new Uint8Array(), true)
  }
  zip.end()
  yield* chunks
}

export function downloadPortfolio(res, render, project, reel) {
  const filename = reel?.type === 'video/mp4' ? 'reel.mp4' : 'reel.webm'
  const { html } = render(project, filename)
  const include = reel && html.includes('src="' + filename + '"')
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': 'attachment; filename="portfolio.zip"',
  })
  return pipeline(archive(html, include && reel, filename), res)
}
