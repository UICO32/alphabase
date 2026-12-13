// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react'
import type { Viewport } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@xyflow/react', () => ({
  useStoreApi: () => ({ getState: () => ({ transform: [0, 0, 1] }) }),
  // 设计约束：网格层不得订阅 transform，否则平移/缩放每帧都会带着网格组件重渲染。
  useStore: () => {
    throw new Error('AdaptiveBackground 不应订阅 React Flow transform')
  },
}))

import { AdaptiveBackground } from './AdaptiveBackground'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mockCanvas() {
  const ctx = {
    rect: vi.fn(), fill: vi.fn(), moveTo: vi.fn(), arc: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
    beginPath: vi.fn(), clearRect: vi.fn(), setTransform: vi.fn(),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  return ctx
}

describe('AdaptiveBackground', () => {
  it.each(['dot', 'cross', 'circle', 'triangle'] as const)('批量绘制 %s 并跳过透明层和重复帧', pattern => {
    const ctx = mockCanvas()
    const visualViewportRef: { current: Viewport | null } = { current: null }
    const frameSchedulerRef: { current: (() => void) | null } = { current: null }
    const { unmount } = render(
      <AdaptiveBackground color="#ffffff" pattern={pattern}
        visualViewportRef={visualViewportRef} frameSchedulerRef={frameSchedulerRef} />,
    )
    expect(ctx.fill).toHaveBeenCalledTimes(4)
    visualViewportRef.current = { x: 10, y: 20, zoom: 0.1 }
    act(() => frameSchedulerRef.current?.())
    expect(ctx.fill).toHaveBeenCalledTimes(6)
    if (pattern === 'dot') expect(ctx.rect).toHaveBeenCalledWith(9.5, 19.5, 1, 1)
    if (pattern === 'circle') expect(ctx.arc).toHaveBeenCalled()
    if (pattern === 'triangle') expect(ctx.closePath).toHaveBeenCalled()
    if (pattern === 'cross') expect(ctx.rect).toHaveBeenCalledWith(7, 19.875, 6, 0.25)
    act(() => frameSchedulerRef.current?.())
    expect(ctx.clearRect).toHaveBeenCalledTimes(2)
    unmount()
    expect(frameSchedulerRef.current).toBeNull()
  })
})
