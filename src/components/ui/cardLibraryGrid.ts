import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'

const MIN_WIDTH = 140
const GAP = 8

// 正方形卡片按整行切片，上下各保留一行。边距补足未挂载行的高度。
export function gridWindow(count: number, width: number, height: number, top: number) {
  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_WIDTH + GAP)))
  const pitch = (width + GAP) / columns
  const rows = Math.ceil(count / columns)
  const start = Math.min(Math.max(0, rows - 1), Math.max(0, Math.floor(top / pitch) - 1))
  const end = Math.min(rows, Math.max(start + 1, Math.ceil((top + height) / pitch) + 1))
  return {
    from: start * columns,
    to: Math.min(count, end * columns),
    paddingTop: start * pitch,
    paddingBottom: (rows - end) * pitch,
    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
    gap: GAP,
  }
}

export function useLibraryGrid(root: RefObject<HTMLDivElement | null>, count: number, compact: boolean) {
  const grid = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState(() => gridWindow(count, compact ? 280 : 720, 640, 0))
  const measure = useCallback(() => {
    const viewport = root.current
    const element = grid.current
    if (!viewport || !element || !element.clientWidth) return
    const top = viewport.getBoundingClientRect().top - element.getBoundingClientRect().top
    const next = gridWindow(count, element.clientWidth, viewport.clientHeight, top)
    setRange(prev => prev.from === next.from && prev.to === next.to
      && prev.paddingTop === next.paddingTop && prev.paddingBottom === next.paddingBottom
      && prev.gridTemplateColumns === next.gridTemplateColumns ? prev : next)
  }, [count, root])

  useLayoutEffect(() => {
    const viewport = root.current
    const element = grid.current
    if (!viewport || !element) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(element)
    return () => observer.disconnect()
  }, [measure, root])

  const { from, to, ...style } = range
  return { grid, from, to, style, measure }
}
