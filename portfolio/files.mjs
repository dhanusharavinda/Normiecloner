async function pdf(bytes) {
  const pdfjs = await import('./pdf.min.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = '/studio/pdf.worker.min.mjs'
  const task = pdfjs.getDocument({
    data: bytes,
    useSystemFonts: true,
    useWasm: false,
    disableFontFace: true,
    enableXfa: false,
    isEvalSupported: false,
  })
  task.onPassword = () => task.destroy()
  const timer = setTimeout(() => task.destroy(), 20000)
  try {
    const file = await task.promise
    if (file.numPages > 16) throw Error('Use a résumé with 16 pages or fewer.')
    const pages = []
    for (let i = 1; i <= file.numPages; i++) {
      const page = await file.getPage(i)
      const content = await page.getTextContent()
      let text = '',
        y
      for (const item of content.items) {
        if (!item.str) continue
        if (y !== undefined && Math.abs(y - item.transform[5]) > 4) text += '\n'
        text += item.str + (item.hasEOL ? '\n' : ' ')
        y = item.transform[5]
      }
      pages.push(text)
      page.cleanup()
    }
    return pages.join('\n')
  } finally {
    clearTimeout(timer)
    await task.destroy()
  }
}

async function docx(bytes) {
  const { unzipSync } = await import('./zip.mjs')
  const target = 'word/document.xml'
  const archive = unzipSync(bytes, {
    filter: (entry) => entry.name === target && entry.originalSize <= 4000000,
  })
  if (!archive[target]) throw Error('Could not read the DOCX text.')
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(archive[target]), 'application/xml')
  return Array.from(xml.getElementsByTagNameNS('*', 'p'), (p) => p.textContent).join('\n')
}

export async function readResume(file) {
  if (file.size > 5000000) throw Error('Choose a file up to 5 MB.')
  const extension = file.name.split('.').pop().toLowerCase()
  if (!['pdf', 'docx', 'txt'].includes(extension)) throw Error('Choose a PDF, DOCX or TXT file.')
  let text
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    text =
      extension === 'txt'
        ? new TextDecoder().decode(bytes)
        : extension === 'pdf'
          ? await pdf(bytes)
          : await docx(bytes)
  } catch {
    throw Error('Could not read that document. Try a text-based PDF or paste your résumé.')
  }
  text = text
    .trim()
    .replace(/\r\n?/g, '\n')
    .replace(/\n\s*\n/g, '\n')
  if (!text) throw Error('No text found. For scanned résumés, paste the text instead.')
  if (text.length > 32000) throw Error('Paste a shorter excerpt, up to 32,000 characters.')
  return text
}

export async function imageData(file) {
  if (file.size > 10000000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error('Choose a JPEG, PNG or WebP under 10 MB.')
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d', { alpha: false })
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  for (const quality of [0.84, 0.7, 0.52, 0.36]) {
    const result = canvas.toDataURL('image/jpeg', quality)
    if (result.length <= 450000) return result
  }
  throw Error('Choose a smaller image.')
}
