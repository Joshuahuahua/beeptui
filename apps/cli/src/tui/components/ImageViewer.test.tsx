import { describe, expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import type { Renderable } from '@opentui/core'
import { ImageViewer } from '@/tui/components/ImageViewer.tsx'
import { ImageSliceRenderable } from '@/tui/components/ImageSlice.tsx'
import { ThemeProvider } from '@/tui/theme/context.tsx'
import { DEFAULT_THEME } from '@/tui/theme/theme.ts'
import type { ImagePreviewCache, PreviewEntry } from '@/tui/image-preview-cache.ts'

function stubCache(entry: PreviewEntry): ImagePreviewCache {
  return { get: () => entry, subscribe: () => () => {}, version: 0 } as unknown as ImagePreviewCache
}

function slices(node: Renderable, out: ImageSliceRenderable[] = []): ImageSliceRenderable[] {
  if (node instanceof ImageSliceRenderable) out.push(node)
  for (const child of node.getChildren()) slices(child, out)
  return out
}

describe('ImageViewer', () => {
  test.each([
    { name: 'portrait', cols: 20, rows: 30 },
    { name: 'landscape', cols: 90, rows: 20 },
  ])('centers a $name image in the popup both ways', async ({ cols, rows }) => {
    const entry: PreviewEntry = {
      status: 'ready',
      rgba: new Uint8Array(cols * rows * 8),
      cols,
      rows,
    }
    const r = await testRender(
      <ThemeProvider theme={DEFAULT_THEME}>
        <ImageViewer attachmentId="a" cache={stubCache(entry)} />
      </ThemeProvider>,
      { width: 100, height: 40 }
    )
    await r.renderOnce()
    const found = slices(r.renderer.root)
    expect(found.length).toBe(rows)
    // Popup inner area: border at x=4 / y=2, content from x=5, y=3; 90 x 35 usable.
    const innerLeft = 5
    const innerTop = 3
    const left = found[0]!.x - innerLeft
    const right = innerLeft + 90 - (found[0]!.x + cols)
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1)
    const top = found[0]!.y - innerTop
    const bottom = innerTop + 35 - (found[0]!.y + rows)
    expect(Math.abs(top - bottom)).toBeLessThanOrEqual(1)
  })
})
