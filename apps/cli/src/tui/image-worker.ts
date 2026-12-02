/// <reference lib="webworker" />
import { buildPreviewPixels, type PreviewJob } from '@/tui/image-pipeline.ts'

declare const self: Worker

self.onmessage = (event: MessageEvent<PreviewJob>) => {
  let result = null
  try {
    result = buildPreviewPixels(event.data)
  } catch {
    // A decoder blowing up is a failed preview, not a crashed worker.
  }
  self.postMessage(result, result === null ? [] : [result.rgba.buffer])
}
