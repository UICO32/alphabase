import { useEffect, useRef, useCallback } from 'react'
import type { Node, Edge } from '@xyflow/react'
import { useBoardStore } from '../stores/boardStore'
import { useEvent } from './useEvent'
import { serializeBoardData } from '../sync/boardSnapshot'
import { getActiveSyncEngine } from '../sync/syncEngineRef'
import { markBoardHydrated } from '../sync/boardHydration'
import { normalizeFrameLayout } from '../components/canvas/utils/frameLayouts'
import { DEFAULT_BOARD_VIEWPORT, getPersistedBoardViewport, type BoardViewport } from '../utils/workspace/types'

interface UseWorkspaceLifecycleOptions {
  setNodes: (nodes: Node[] | ((prev: Node[]) => Node[])) => void
  setEdges: (edges: Edge[] | ((prev: Edge[]) => Edge[])) => void
  nodesRef: React.RefObject<Node[]>
  edgesRef: React.RefObject<Edge[]>
  viewportRef: React.MutableRefObject<BoardViewport | null>
  onBoardLoaded?: (boardId: string, viewport: BoardViewport | undefined) => void
}

function defaultBoardNodes(_boardId: string) {
  return {
    nodes: [] as Array<{
      id: string
      type: string
      position: { x: number; y: number }
      data: Record<string, unknown>
      width?: number
      height?: number
    }>,
    edges: [] as Array<{ id: string; source: string; target: string; type?: string }>,
  }
}

export function useWorkspaceLifecycle({
  setNodes,
  setEdges,
  nodesRef,
  edgesRef,
  viewportRef,
  onBoardLoaded,
}: UseWorkspaceLifecycleOptions) {
  const activeBoardIdRef = useRef<string | null>(null)

  const switchToBoard = useCallback((boardId: string) => {
    const boardStore = useBoardStore.getState()

    if (activeBoardIdRef.current === boardId) return

    if (activeBoardIdRef.current && nodesRef.current) {
      const previousBoardId = activeBoardIdRef.current
      const previousBoardViewport = viewportRef.current
        ?? getPersistedBoardViewport(boardStore.getBoardData(previousBoardId)?.viewport)
      const serialized = serializeBoardData(nodesRef.current, edgesRef.current ?? [])
      boardStore.saveBoardData(
        previousBoardId,
        {
          ...serialized,
          ...(previousBoardViewport ? { viewport: previousBoardViewport } : {}),
        },
      )
      getActiveSyncEngine()?.scheduleWriteBoard(previousBoardId, {
        version: 2,
        nodes: serialized.nodes,
        edges: serialized.edges,
        viewport: previousBoardViewport ?? DEFAULT_BOARD_VIEWPORT,
      })
    }

    activeBoardIdRef.current = boardId

    let boardData = boardStore.getBoardData(boardId)
    if (!boardData) {
      boardData = defaultBoardNodes(boardId)
      boardStore.saveBoardData(boardId, boardData)
    }

    // 空画板在加载时就确定视角，避免首个新建或粘贴的节点触发自动适配。
    const viewport = getPersistedBoardViewport(boardData.viewport)
      ?? (boardData.nodes.length === 0 ? DEFAULT_BOARD_VIEWPORT : undefined)
    viewportRef.current = viewport ?? null

    setNodes(() => {
      const loaded = boardData.nodes as Node[]
      const frameLayoutById = new Map<string, string>()

      for (const n of loaded) {
        if (n.type === 'frame') {
          const layout = (n.data as Record<string, unknown>).layout
          frameLayoutById.set(n.id, normalizeFrameLayout(layout))
        }
      }

      const needsBackfill = loaded.some(
        n => n.type !== 'frame'
          && (n.data as Record<string, unknown>).frameId
          && (n.data as Record<string, unknown>).frameLayout === undefined,
      )

      const normalized = needsBackfill
        ? loaded.map(n => {
            const fid = (n.data as Record<string, unknown>).frameId as string | undefined
            if (!fid || n.type === 'frame') return n
            const layout = frameLayoutById.get(fid) ?? 'free'
            return { ...n, data: { ...n.data, frameLayout: layout } }
          })
        : loaded

      return normalized.map(n => ({
        ...n,
        zIndex: n.type === 'frame' ? -10 : 10,
        ...(n.type === 'frame' ? { dragHandle: '.frame-drag-handle' } : {}),
      }))
    })
    setEdges(boardData.edges as Edge[])
    // 标记本次 nodes/edges 来自水合，useBoardSync 不应把它当作用户改动排盘。
    markBoardHydrated()
    onBoardLoaded?.(boardId, viewport)
  }, [setNodes, setEdges, nodesRef, edgesRef, viewportRef, onBoardLoaded])

  useEvent('switch-board', (detail) => {
    if (detail.boardId && activeBoardIdRef.current !== detail.boardId) {
      useBoardStore.getState().setActiveBoard(detail.boardId)
      switchToBoard(detail.boardId)
    }
  }, [switchToBoard])

  const activeBoardId = useBoardStore((s) => s.activeBoardId)
  useEffect(() => {
    if (activeBoardId && activeBoardId !== activeBoardIdRef.current) {
      switchToBoard(activeBoardId)
    }
  }, [activeBoardId, switchToBoard])

  useEvent('data-ready', async () => {
    const boardStore = useBoardStore.getState()
    const activeId = boardStore.activeBoardId

    if (activeId) {
      switchToBoard(activeId)
    } else if (boardStore.boards.length > 0) {
      boardStore.setActiveBoard(boardStore.boards[0].id)
      switchToBoard(boardStore.boards[0].id)
    }

  }, [switchToBoard])

  useEvent('reinit-workspace', () => {
    activeBoardIdRef.current = null
    viewportRef.current = null
  })
}
