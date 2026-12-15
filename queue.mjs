export class QueueFullError extends Error {
  constructor() {
    super('Queue full. Try again shortly.')
  }
}

// Each lane still does one task at a time. Leave room for a 100-owner
// burst while keeping an upper bound on the waiting closures and inputs.
export function createQueue(limit, capacity = 128) {
  const waiting = []
  let active = 0

  async function start(job) {
    active++
    try {
      job.resolve(await Promise.resolve().then(job.work))
    } catch (error) {
      job.reject(error)
    } finally {
      active--
      if (waiting.length) {
        start(waiting.shift())
        waiting.forEach((entry, index) => entry.position?.(index + 1))
      }
    }
  }

  return function enqueue(work, position) {
    if (active >= limit && waiting.length >= capacity) return Promise.reject(new QueueFullError())
    return new Promise((resolve, reject) => {
      const job = { work, position, resolve, reject }
      if (active < limit) start(job)
      else {
        // Appending never changes the positions of earlier jobs.
        waiting.push(job)
        position?.(waiting.length)
      }
    })
  }
}

const lanes = Number(process.env.NORMIE_CAPTURE_WORKERS)
export const captureQueue = createQueue([1, 2, 3, 4].includes(lanes) ? lanes : 1)
