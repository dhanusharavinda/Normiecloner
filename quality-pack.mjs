import { once } from 'node:events'
import { writeSync } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import { isMainThread, isMarkedAsUntransferable, Worker, workerData } from 'node:worker_threads'
import { deflateRawSync } from 'node:zlib'
import { Zip, ZipPassThrough } from 'fflate'

// Each entry is pushed exactly once. Use native deflate for text, and store
// already-compressed assets directly so playback skips inflating large videos.
class CompressedEntry extends ZipPassThrough {
  compression = 8
  process(data, final) {
    this.ondata(null, deflateRawSync(data, { level: 2 }), final)
  }
}

function pack(fd, files) {
  const zip = new Zip((error, chunk) => {
    if (error) throw error
    for (let offset = 0; offset < chunk.length;) {
      const count = writeSync(fd, chunk, offset, chunk.length - offset)
      if (!count) throw Error('Could not write capture.')
      offset += count
    }
  })
  for (const [name, data] of Object.entries(files)) {
    const stored = /\.(?:png|webp|avif|jpe?g|gif|woff2?|mp4|mp3|webm|ogg|m4v|ktx2)$/i.test(name)
    const entry = stored ? new ZipPassThrough(name) : new CompressedEntry(name)
    zip.add(entry)
    entry.push(data, true)
  }
  zip.end()
}

if (!isMainThread && workerData?.task === 'pack-capture') pack(workerData.fd, workerData.files)

// The private draft is consumed only after this promise resolves. Move the
// buffers to one worker instead of duplicating a potentially large archive on
// the server thread. Callers must not use the transferred files afterwards.
export async function packCapture(files, destination, signal) {
  signal?.throwIfAborted()
  const handle = await open(destination, 'wx', 0o600)
  let complete = false
  try {
    signal?.throwIfAborted()
    const transfer = new Set()
    for (const [name, data] of Object.entries(files)) {
      // Small Node Buffers may share a pool with other, unrelated requests.
      if (isMarkedAsUntransferable(data.buffer)) files[name] = Uint8Array.from(data)
      transfer.add(files[name].buffer)
    }
    const worker = new Worker(new URL(import.meta.url), {
      env: {},
      execArgv: [],
      workerData: { task: 'pack-capture', fd: handle.fd, files },
      transferList: [...transfer],
    })
    const cancel = () => worker.terminate()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const [code] = await once(worker, 'exit')
      signal?.throwIfAborted()
      if (code !== 0) throw Error('Capture worker stopped unexpectedly.')
      complete = true
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  } finally {
    await handle.close()
    if (!complete) await unlink(destination)
  }
}
