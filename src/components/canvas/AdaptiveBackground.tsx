import { memo, useLayoutEffect, useRef } from 'react'
import { useStoreApi, type Viewport } from '@xyflow/react'

export type GridPattern = 'cross' | 'dot' | 'circle' | 'triangle'

const BASE_GAP = 25

const gridSteps = [
  { min: -1,   mid: 0.15, step: 27 },
  { min: 0.05, mid: 0.375, step: 9 },
  { min: 0.15, mid: 1,    step: 3 },
  { min: 0.7,  mid: 4,    step: 1 },
]

function stepOpacity(z: number, min: number, mid: number) {
  if (z < min) return 0
  if (z >= mid) return 1
  return (z - min) / (mid - min)
}

interface AdaptiveBackgroundProps {
  color: string
  pattern?: GridPattern
  visualViewportRef?: { current: Viewport | null }
  frameSchedulerRef?: { current: (() => void) | null }
}

// 同一层的标记合并为一次填充，避免每帧重建四层全屏 SVG pattern。
function paintGrid(ctx: CanvasRenderingContext2D, width: number, height: number,
  viewport: Viewport, pattern: GridPattern, color: string) {
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = color
  for (const { min, mid, step } of gridSteps) {
    const opacity = stepOpacity(viewport.zoom, min, mid)
    if (!opacity) continue
    const gap = step * BASE_GAP * viewport.zoom
    const x0 = viewport.x % gap
    const y0 = viewport.y % gap
    ctx.globalAlpha = opacity
    ctx.beginPath()
    for (let y = y0; y <= height + 3; y += gap) {
      for (let x = x0; x <= width + 3; x += gap) {
        switch (pattern) {
          case 'cross':
            ctx.rect(x - 3, y - 0.125, 6, 0.25)
            ctx.rect(x - 0.125, y - 3, 0.25, 6)
            break
          case 'dot':
            ctx.rect(x - 0.5, y - 0.5, 1, 1)
            break
          case 'circle':
            ctx.moveTo(x + 1, y)
            ctx.arc(x, y, 1, 0, Math.PI * 2)
            break
          case 'triangle':
            ctx.moveTo(x, y - Math.sqrt(3))
            ctx.lineTo(x - 1.5, y + Math.sqrt(3) / 2)
            ctx.lineTo(x + 1.5, y + Math.sqrt(3) / 2)
            ctx.closePath()
        }
      }
    }
    ctx.fill()
  }
}

export const AdaptiveBackground = memo(function AdaptiveBackground({
  color, pattern = 'cross', visualViewportRef, frameSchedulerRef,
}: AdaptiveBackgroundProps) {
  const store = useStoreApi()
  const ref = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    let width = 0
    let height = 0
    let previous: Viewport | null = null
    const draw = () => {
      const [x, y, zoom] = store.getState().transform
      const viewport = visualViewportRef?.current ?? { x, y, zoom }
      if (!(viewport.zoom >= 0.1) || !width || !height) return
      if (previous && previous.x === viewport.x && previous.y === viewport.y && previous.zoom === viewport.zoom) return
      paintGrid(ctx, width, height, viewport, pattern, color)
      previous = viewport
    }
    const resize = () => {
      width = canvas.clientWidth
      height = canvas.clientHeight
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      previous = null
      draw()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()
    window.addEventListener('resize', resize)
    if (frameSchedulerRef) frameSchedulerRef.current = draw
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
      if (frameSchedulerRef?.current === draw) frameSchedulerRef.current = null
    }
  }, [color, pattern, visualViewportRef, frameSchedulerRef, store])

  return (
    <canvas ref={ref} aria-hidden="true" className="react-flow__background"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: -1 }} />
  )
})
