import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'

const MIN_WIDTH = 140
const GAP = 8
const MASONRY_OVERSCAN = 450

function libraryGridSize(compact: boolean, width: number) {
  if (compact) return { minWidth: 172, gap: 8 }
  return { minWidth: width < 568 ? width : 264, gap: width >= 912 ? 16 : 12 }
}

function columnCount(width: number, minWidth: number, gap: number) {
  return Math.max(1, Math.floor((width + gap) / (minWidth + gap)))
}

// 正方形卡片按整行切片，上下各保留一行。边距补足未挂载行的高度。
export function gridWindow(count: number, width: number, height: number, top: number, minWidth = MIN_WIDTH, gap = GAP) {
  const columns = columnCount(width, minWidth, gap)
  const pitch = (width + gap) / columns
  const rows = Math.ceil(count / columns)
  const start = Math.min(Math.max(0, rows - 1), Math.max(0, Math.floor(top / pitch) - 1))
  const end = Math.min(rows, Math.max(start + 1, Math.ceil((top + height) / pitch) + 1))
  return {
    from: start * columns,
    to: Math.min(count, end * columns),
    paddingTop: start * pitch,
    paddingBottom: (rows - end) * pitch,
    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
    gap,
  }
}

export function useLibraryGrid(root: RefObject<HTMLDivElement | null>, count: number, compact: boolean, enabled = true) {
  const grid = useRef<HTMLDivElement>(null)
  const { minWidth, gap } = libraryGridSize(compact, compact ? 280 : 720)
  const [range, setRange] = useState(() => gridWindow(count, compact ? 280 : 720, 640, 0, minWidth, gap))
  const measure = useCallback(() => {
    const viewport = root.current
    const element = grid.current
    if (!enabled || !viewport || !element || !element.clientWidth) return
    const top = viewport.getBoundingClientRect().top - element.getBoundingClientRect().top
    const size = libraryGridSize(compact, element.clientWidth)
    const next = gridWindow(count, element.clientWidth, viewport.clientHeight, top, size.minWidth, size.gap)
    setRange(prev => prev.from === next.from && prev.to === next.to
      && prev.paddingTop === next.paddingTop && prev.paddingBottom === next.paddingBottom
      && prev.gridTemplateColumns === next.gridTemplateColumns && prev.gap === next.gap ? prev : next)
  }, [count, enabled, compact, root])

  useLayoutEffect(() => {
    const viewport = root.current
    const element = grid.current
    if (!enabled || !viewport || !element) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(element)
    return () => observer.disconnect()
  }, [enabled, measure, root])

  const { from, to, ...style } = range
  return { grid, from, to, style, measure }
}

export function useLibraryMasonry(
  root: RefObject<HTMLDivElement | null>,
  cards: readonly { id: string }[],
  compact: boolean,
  enabled: boolean,
) {
  const grid = useRef<HTMLDivElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const nodes = useMemo(() => new Map<HTMLDivElement, string>(), [])
  const [viewport, setViewport] = useState({ width: 0, height: 640, top: 0 })
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(() => new Map())
  const hasCards = cards.length > 0
  const measure = useCallback(() => {
    const scrollRoot = root.current
    const element = grid.current
    if (!enabled || !scrollRoot || !element || !element.clientWidth) return
    const width = element.clientWidth
    const height = scrollRoot.clientHeight
    const top = scrollRoot.getBoundingClientRect().top - element.getBoundingClientRect().top
    setViewport(prev => prev.width === width && prev.height === height && prev.top === top
      ? prev
      : { width, height, top })
  }, [enabled, root])

  useLayoutEffect(() => {
    const scrollRoot = root.current
    const element = grid.current
    if (!enabled || !hasCards || !scrollRoot || !element) return
    measure()
    const resizeObserver = new ResizeObserver(entries => {
      const measured = new Map<string, number>()
      for (const entry of entries) {
        const node = entry.target as HTMLDivElement
        const id = nodes.get(node)
        if (id === undefined) continue
        const height = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? node.getBoundingClientRect().height)
        if (height > 0) measured.set(id, height)
      }
      if (measured.size) {
        setHeights(prev => {
          let next: Map<string, number> | undefined
          for (const [id, height] of measured) {
            if (prev.get(id) === height) continue
            next ??= new Map(prev)
            next.set(id, height)
          }
          return next ?? prev
        })
      }
      if (entries.some(({ target }) => target === scrollRoot || target === element)) measure()
    })
    observer.current = resizeObserver
    resizeObserver.observe(scrollRoot)
    resizeObserver.observe(element)
    for (const node of nodes.keys()) resizeObserver.observe(node, { box: 'border-box' })
    return () => {
      observer.current = null
      resizeObserver.disconnect()
    }
  }, [enabled, hasCards, measure, nodes, root])

  const refs = useMemo(() => enabled ? cards.map(({ id }) => {
    let current: HTMLDivElement | null = null
    return (node: HTMLDivElement | null) => {
      if (current) {
        observer.current?.unobserve(current)
        nodes.delete(current)
      }
      current = node
      if (node) {
        nodes.set(node, id)
        observer.current?.observe(node, { box: 'border-box' })
      }
    }
  }) : [], [cards, enabled, nodes])

  const width = viewport.width || (compact ? 280 : 720)
  const { height, maxItemHeight, positions } = useMemo(() => {
    if (!enabled) return { height: 0, maxItemHeight: 0, positions: [] }
    const { minWidth, gap } = libraryGridSize(compact, width)
    const columns = columnCount(width, minWidth, gap)
    const columnWidth = (width + gap) / columns - gap
    const columnEnds = new Array<number>(columns).fill(0)
    let maxItemHeight = 0
    const positions = cards.map(({ id }, index) => {
      let column = 0
      for (let candidate = 1; candidate < columns; candidate++) {
        if (columnEnds[candidate] < columnEnds[column]) column = candidate
      }
      const top = columnEnds[column]
      const itemHeight = heights.get(id) ?? columnWidth
      const bottom = top + itemHeight
      maxItemHeight = Math.max(maxItemHeight, itemHeight)
      columnEnds[column] = bottom + gap
      return { index, top, bottom, left: column * (columnWidth + gap), width: columnWidth }
    })
    return { height: Math.max(0, Math.max(...columnEnds) - gap), maxItemHeight, positions }
  }, [cards, compact, enabled, heights, width])

  const start = viewport.top - MASONRY_OVERSCAN
  const end = viewport.top + viewport.height + MASONRY_OVERSCAN
  // 最短列的末端只增不减，因此按放置顺序的 top 可以二分。
  let first = 0
  let last = positions.length
  while (first < last) {
    const middle = Math.floor((first + last) / 2)
    if (positions[middle].top < start - maxItemHeight) first = middle + 1
    else last = middle
  }
  const items = []
  for (let candidate = first; candidate < positions.length; candidate++) {
    const { index, top, bottom, left, width } = positions[candidate]
    if (top > end) break
    if (bottom < start) continue
    const style: CSSProperties = { position: 'absolute', top, left, width }
    items.push({ index, style, ref: refs[index] })
  }
  const style: CSSProperties = { position: 'relative', height, overflowAnchor: 'none' }
  return { grid, measure, items, style, positions }
}

export function squareRowTop(compact: boolean, width: number, index: number) {
  const { minWidth, gap } = libraryGridSize(compact, width)
  const columns = columnCount(width, minWidth, gap)
  return Math.floor(index / columns) * (width + gap) / columns
}
