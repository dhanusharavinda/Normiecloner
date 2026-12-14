// A single process owns these queues. Keep the CPU-heavy jobs separate from text-only requests.
export function createQueue(limit, capacity = 64) {
  const waiting = []
  let active = 0

  function pump() {
    while (active < limit && waiting.length) {
      const job = waiting.shift()
      active++
      Promise.resolve()
        .then(job.work)
        .then(job.resolve, job.reject)
        .finally(() => {
          active--
          pump()
        })
    }
    waiting.forEach((job, index) => job.position?.(index + 1))
  }

  return function enqueue(work, position) {
    if (waiting.length >= capacity) return Promise.reject(new Error('Queue full. Try again shortly.'))
    return new Promise((resolve, reject) => {
      waiting.push({ work, position, resolve, reject })
      pump()
    })
  }
}

const lanes = Number(process.env.NORMIE_CAPTURE_WORKERS)
export const captureQueue = createQueue([1, 2, 3, 4].includes(lanes) ? lanes : 1)
