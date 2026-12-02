import type { PreviewJob, PreviewPixels } from '@/tui/image-pipeline.ts'

/** Runs a preview job off the UI thread; `cancel` kills it mid-decode. */
export interface PreviewRun {
  result: Promise<PreviewPixels | null>
  cancel(): void
}
export type PreviewRunner = (job: PreviewJob) => PreviewRun

/** In the compiled binary every module reports the bundle's own URL, and the worker is
 *  embedded beside it as an extra build entrypoint (see the `build` script). */
function workerUrl(): URL {
  const compiled = import.meta.url.includes('/$bunfs/')
  return new URL(compiled ? './tui/image-worker.ts' : './image-worker.ts', import.meta.url)
}

/** One short-lived worker per job: decodes are rare, and terminating is the only way to
 *  stop a synchronous decode part-way. */
export const workerRunner: PreviewRunner = (job) => {
  const worker = new Worker(workerUrl())
  let finish: (value: PreviewPixels | null) => void = () => {}
  const result = new Promise<PreviewPixels | null>((resolve) => {
    finish = resolve
    worker.onmessage = (event: MessageEvent<PreviewPixels | null>) => {
      resolve(event.data)
      worker.terminate()
    }
    worker.onerror = () => {
      resolve(null)
      worker.terminate()
    }
  })
  worker.postMessage(job, [job.bytes.buffer])
  return {
    result,
    cancel: () => {
      worker.terminate()
      finish(null)
    },
  }
}
