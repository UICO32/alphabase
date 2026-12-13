// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZoomPreview } from './ZoomPreview'

const canvasSource = readFileSync(
  `${process.cwd()}/src/components/canvas/ReactFlowCanvas.tsx`,
  'utf8',
)

const stores = vi.hoisted(() => ({ isZoomPreviewVisible: true, getPreviewHTML: vi.fn() }))

vi.mock('../../../stores/libraryStore', () => ({
  useLibraryStore: (select: (state: typeof stores) => unknown) => select(stores),
}))

vi.mock('../../../stores/cardStore', () => ({
  useCardStore: { getState: () => stores },
}))

afterEach(() => {
  cleanup()
  stores.isZoomPreviewVisible = true
  stores.getPreviewHTML.mockReset()
})

describe('ZoomPreview mount contract', () => {
  it('loads fallback HTML only while the zoom preview is visible', () => {
    stores.isZoomPreviewVisible = false
    const props = { cardId: 'card', content: '[]' }
    const { rerender } = render(createElement(ZoomPreview, props))
    expect(stores.getPreviewHTML).not.toHaveBeenCalled()

    stores.isZoomPreviewVisible = true
    stores.getPreviewHTML.mockReturnValue('<p>First body</p>')
    rerender(createElement(ZoomPreview, { ...props, content: '[{"type":"paragraph"}]' }))
    expect(stores.getPreviewHTML).toHaveBeenCalledWith('card')
    expect(screen.getByText('First body').getAttribute('data-title')).toBe('false')
  })

  it('prefers the title and skips loading fallback HTML', () => {
    const content = JSON.stringify([{ type: 'heading', content: [{ text: 'Card title' }] }])
    render(createElement(ZoomPreview, { cardId: 'card', content }))
    expect(screen.getByText('Card title').getAttribute('data-title')).toBe('true')
    expect(stores.getPreviewHTML).not.toHaveBeenCalled()
  })

  it('leaves cards with no preview text uncovered', () => {
    const { container } = render(createElement(ZoomPreview, {
      cardId: 'card', content: '[]', previewHTML: '<img src="picture.png">',
    }))
    expect(container.firstChild).toBeNull()
    expect(stores.getPreviewHTML).not.toHaveBeenCalled()
  })

  it('keeps the zoom threshold wired to card previews across the zoom range', () => {
    expect(canvasSource).toContain('previewZoomThreshold')
    expect(canvasSource).toContain('setZoomPreviewVisible')
    expect(canvasSource).not.toContain('overviewProgress')
    expect(canvasSource).not.toContain('DensityOverviewLayer')
  })
})
