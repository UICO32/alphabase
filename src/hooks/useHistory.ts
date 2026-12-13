import { useCallback, useRef, useState } from 'react'
import type { Node, Edge } from '@xyflow/react'

const MAX_HISTORY_BYTES = 5 * 1024 * 1024 // 5MB

function estimateSize(nodes: Node[], edges: Edge[]): number {
  return nodes.length * 500 + edges.length * 100
}

export interface HistoryEntry {
  nodes: Node[]
  edges: Edge[]
}

interface UseHistoryOptions {
  maxHistory?: number
}

interface UseHistoryReturn {
  canUndo: boolean
  canRedo: boolean
  record: (entry: HistoryEntry) => void
  undo: (current: HistoryEntry) => HistoryEntry | null
  redo: (current: HistoryEntry) => HistoryEntry | null
  clear: () => void
}

// 只在操作前存快照。撤销和重做时把现场移入对侧栈，不依赖 React 提交后的定时器。
export function useHistory({ maxHistory = 20 }: UseHistoryOptions = {}): UseHistoryReturn {
  const past = useRef<HistoryEntry[]>([])
  const future = useRef<HistoryEntry[]>([])
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)

  const refresh = useCallback(() => {
    setCanUndo(past.current.length > 0)
    setCanRedo(future.current.length > 0)
  }, [])

  const push = useCallback((stack: HistoryEntry[], entry: HistoryEntry) => {
    stack.push(entry)
    let bytes = stack.reduce((sum, item) => sum + estimateSize(item.nodes, item.edges), 0)
    while (stack.length > maxHistory || (stack.length > 2 && bytes > MAX_HISTORY_BYTES)) {
      const removed = stack.shift()
      if (!removed) break
      bytes -= estimateSize(removed.nodes, removed.edges)
    }
  }, [maxHistory])

  const record = useCallback((entry: HistoryEntry) => {
    push(past.current, entry)
    future.current = []
    refresh()
  }, [push, refresh])

  const move = useCallback((from: HistoryEntry[], to: HistoryEntry[], current: HistoryEntry) => {
    const entry = from.pop()
    if (!entry) return null
    push(to, current)
    refresh()
    return entry
  }, [push, refresh])

  const undo = useCallback((current: HistoryEntry) => move(past.current, future.current, current), [move])
  const redo = useCallback((current: HistoryEntry) => move(future.current, past.current, current), [move])
  const clear = useCallback(() => {
    past.current = []
    future.current = []
    refresh()
  }, [refresh])

  return { canUndo, canRedo, record, undo, redo, clear }
}
