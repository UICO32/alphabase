import { useCallback, useRef, useEffect } from 'react'
import { type Edge, type OnNodeDrag, type Node } from '@xyflow/react'
import type { ReactFlowInstance } from '@xyflow/react'
import { getBestHandles } from '../components/canvas/utils/geometry'
import { calcSnapNudge, computeBoundingBox, getNodesBounds, type SnapBounds } from '../components/canvas/utils/alignment'
import { DEFAULT_CARD_WIDTH, DEFAULT_CARD_HEIGHT, COLLAPSED_CARD_HEIGHT } from '../types/card'
import type { CardNodeData } from '../types/card'
import { globalToLocal, cardOverlapsFrame } from './useFrameSync'
import {
  computeLayout,
  updateSingleCardSnapshot,
  saveFrameSnapshot,
  KANBAN_CARD_GAP,
  KANBAN_CARD_HEIGHT,
  KANBAN_COL_GAP,
  KANBAN_COL_HEADER_H,
  type FrameLayout,
  type KanbanColumn,
} from '../components/canvas/utils/frameLayouts'
import type { FrameNodeData } from '../components/canvas/FrameNode'
import { kanbanDragPreview } from '../components/canvas/utils/kanbanDragPreview'
import { setDragOverFrameId } from '../components/canvas/utils/frameInteraction'
import type { CanvasSpatialIndex } from '../components/canvas/utils/canvasSpatialIndex'
import { createCanvasSpatialIndex } from '../components/canvas/utils/canvasSpatialIndex'
import { getActiveSyncEngine } from '../sync/syncEngineRef'
import { useBoardStore } from '../stores/boardStore'
import { useProjectStore } from '../stores/projectStore'
import { embeddingStore } from '../stores/embeddingStore'
import { topicDropState, isOverTopicBar } from '../components/project/topicDropState'
import { beginStackDrop } from '../components/canvas/utils/stackDrop'
import { beginRowDrop } from '../components/canvas/utils/rowDrop'
import { setStackCardDragging } from '../components/canvas/card/stackCardPresentation'

const SNAP_THRESHOLD_PX = 3
const FRAME_PADDING = 16
const FRAME_HEADER_HEIGHT = 8

interface SnapLock {
  targetValue: number
}

interface UseCanvasDragOptions {
  reactFlowInstance: React.RefObject<ReactFlowInstance | null>
  spatialIndexRef: React.RefObject<CanvasSpatialIndex>
  setEdges: (updater: Edge[] | ((edges: Edge[]) => Edge[])) => void
  setNodes: (updater: Node[] | ((nodes: Node[]) => Node[])) => void
}

export function useCanvasDrag({ reactFlowInstance, spatialIndexRef, setEdges, setNodes }: UseCanvasDragOptions) {
  const stackDrop = useRef<ReturnType<typeof beginStackDrop>>(undefined)
  const rowDrop = useRef<ReturnType<typeof beginRowDrop>>(undefined)
  useEffect(() => () => {
    rowDrop.current?.dispose()
    stackDrop.current?.dispose()
    setStackCardDragging(false)
  }, [])
  const dragStartedRef = useRef(false)
  const altPressedRef = useRef(false)
  const snapLocksRef = useRef<{ x: SnapLock | null; y: SnapLock | null }>({ x: null, y: null })
  // 拖拽起始位置快照（主题栏置入时恢复"原位置保留"）
  const dragStartPositionsRef = useRef<Map<string, { x: number; y: number }> | null>(null)
  // 拖拽开始时冻结的空间索引（排除被拖动/多选节点），避免拖拽每帧重建整棵索引。
  const frozenIndexRef = useRef<CanvasSpatialIndex | null>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey) altPressedRef.current = true
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (!e.altKey) altPressedRef.current = false
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  const onNodeDrag: OnNodeDrag = useCallback(
    (_event, node, draggedNodes) => {
      const instance = reactFlowInstance.current
      if (!instance) return
      // 拖拽期间用开始时的冻结索引：静态节点不会移动，没必要每帧重建。
      const spatialIndex = frozenIndexRef.current ?? spatialIndexRef.current
      if (!spatialIndex) return
      // 每次拖拽事件只取一次节点快照，吸附、看板预览、连线句柄、悬停判断共用。
      const allNodes = instance.getNodes()

      // 主题栏拖拽置入：指针命中展开面板时锁定节点位置（原位置保留），跳过画布内逻辑
      if (node.type === 'card' || node.type === 'frame') {
        const ev = _event as { clientX?: number; clientY?: number }
        if (typeof ev.clientX === 'number' && typeof ev.clientY === 'number') {
          const hovering = isOverTopicBar(ev.clientX, ev.clientY)
          topicDropState.setHovering(hovering)
          if (hovering) {
            stackDrop.current?.preview()
            rowDrop.current?.preview()
            const startPos = dragStartPositionsRef.current?.get(node.id)
            if (startPos) {
              node.position.x = startPos.x
              node.position.y = startPos.y
            }
            // 提前 return 前必须清理看板插入预览，避免残留虚线
            kanbanDragPreview.clear()
            return
          }
        }
      }

      if ('clientX' in _event) {
        const point = _event.altKey ? undefined : instance.screenToFlowPosition({
          x: _event.clientX, y: _event.clientY,
        })
        stackDrop.current?.preview(point)
        rowDrop.current?.preview(point)
      }
      // 隐形边缘吸附：Alt 按下时跳过
      const isGroupDrag = draggedNodes.length > 1
      if (!altPressedRef.current && (isGroupDrag || node.type === 'card' || node.type === 'frame' || node.type === 'text' || node.type === 'media')) {
        const zoom = instance.getViewport().zoom
        const threshold = SNAP_THRESHOLD_PX / zoom

        const movingNodes = isGroupDrag ? draggedNodes : [node]
        const draggedIds = new Set(movingNodes.map(draggedNode => draggedNode.id))
        const movesWithDraggedFrame = (candidate: Node) => {
          const { frameId } = candidate.data as CardNodeData
          return frameId !== undefined && draggedIds.has(frameId)
        }
        // node.position 是 React Flow 给的未经吸附的"鼠标真实位置"
        const dragData = node.data as CardNodeData
        const dragWidth = dragData.width ?? node.width ?? DEFAULT_CARD_WIDTH
        const dragHeight = dragData.collapsed ? COLLAPSED_CARD_HEIGHT : (dragData.height ?? node.height ?? DEFAULT_CARD_HEIGHT)
        const dragW = node.type === 'frame' ? ((node.data as Record<string, unknown>).width as number) ?? 600 : dragWidth
        const dragH = node.type === 'frame' ? ((node.data as Record<string, unknown>).height as number) ?? 400 : dragHeight

        let dragBounds: SnapBounds = {
          x: node.position.x,
          y: node.position.y,
          width: dragW,
          height: dragH,
        }
        if (isGroupDrag) {
          const { minX, minY, maxX, maxY } = computeBoundingBox(movingNodes)
          dragBounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
        }

        const searchPadding = Math.max(threshold * 8, 160 / zoom)
        const otherBounds = spatialIndex
          .queryRect({
            x: dragBounds.x - searchPadding,
            y: dragBounds.y - searchPadding,
            width: dragBounds.width + searchPadding * 2,
            height: dragBounds.height + searchPadding * 2,
          })
          .filter(item => !draggedIds.has(item.id) && (!isGroupDrag || !movesWithDraggedFrame(item.node)))
        const otherBoundsArray = getNodesBounds(otherBounds)

        const locks = snapLocksRef.current
        const freshNudge = calcSnapNudge(dragBounds, otherBoundsArray, threshold)

        // X 轴
        let nudgeX = 0
        if (locks.x) {
          // 已锁定：计算当前鼠标位置到锁定目标的偏移
          nudgeX = locks.x.targetValue - dragBounds.x
          // 判断是否应释放：如果鼠标位置与锁定目标距离超过释放阈值
          if (Math.abs(nudgeX) > threshold * 3) {
            locks.x = null
            nudgeX = 0
          }
        }
        if (!locks.x && freshNudge.x !== 0) {
          const edgeValue = dragBounds.x + freshNudge.x
          locks.x = { targetValue: edgeValue }
          nudgeX = freshNudge.x
        }

        // Y 轴
        let nudgeY = 0
        if (locks.y) {
          nudgeY = locks.y.targetValue - dragBounds.y
          if (Math.abs(nudgeY) > threshold * 3) {
            locks.y = null
            nudgeY = 0
          }
        }
        if (!locks.y && freshNudge.y !== 0) {
          const edgeValue = dragBounds.y + freshNudge.y
          locks.y = { targetValue: edgeValue }
          nudgeY = freshNudge.y
        }

        if (nudgeX !== 0 || nudgeY !== 0) {
          // 修改 React Flow 当前帧的拖拽坐标，整组使用同一个偏移。
          for (const n of movingNodes) {
            // useFrameSync 会将画框的位移同步到框内卡片。
            if (isGroupDrag && movesWithDraggedFrame(n)) continue
            n.position.x += nudgeX
            n.position.y += nudgeY
          }
        }
      }

      // 看板拖拽预览：计算虚线框位置
      if (node.type === 'card') {
        const nd = node.data as Record<string, unknown>
        const frameId = nd.frameId as string | undefined
        if (frameId) {
          const frameNode = allNodes.find(n => n.id === frameId)
          if (frameNode && (frameNode.data as Record<string, unknown>).layout === 'kanban') {
            const fd = frameNode.data as Record<string, unknown>
            const frameW = (fd.width as number) ?? 600
            const columns = (fd.columns as KanbanColumn[] | undefined) ?? [
              { id: 'col-0', title: 'To Do', color: '#6366f1' },
              { id: 'col-1', title: 'In Progress', color: '#f59e0b' },
              { id: 'col-2', title: 'Done', color: '#10b981' },
            ]
            const numCols = columns.length
            const colWidth = Math.floor((frameW - FRAME_PADDING * 2 - (numCols - 1) * KANBAN_COL_GAP) / numCols)
            const localX = node.position.x - frameNode.position.x
            const colIdx = Math.min(
              Math.max(0, Math.floor((localX - FRAME_PADDING) / (colWidth + KANBAN_COL_GAP))),
              numCols - 1,
            )
            const colX = FRAME_PADDING + colIdx * (colWidth + KANBAN_COL_GAP)
            const startY = FRAME_HEADER_HEIGHT + FRAME_PADDING + KANBAN_COL_HEADER_H + 4

            const siblings = allNodes.filter(n => {
              if (n.id === node.id) return false
              const d = n.data as Record<string, unknown>
              return d.frameId === frameId && n.type === 'card'
            })
            const colCardIds = new Set(columns[colIdx]?.cardIds ?? [])
            const colSiblings = colCardIds.size > 0
              ? siblings.filter(n => colCardIds.has(n.id))
              : siblings.filter(n => {
                  const lx = n.position.x - frameNode.position.x
                  const siblingColIdx = Math.min(
                    Math.max(0, Math.floor((lx - FRAME_PADDING) / (colWidth + KANBAN_COL_GAP))),
                    numCols - 1,
                  )
                  return siblingColIdx === colIdx
                })
            const sortedByY = [...colSiblings].sort((a, b) => a.position.y - b.position.y)

            const dragData = node.data as CardNodeData
            const dragCardH = dragData.height ?? KANBAN_CARD_HEIGHT

            let previewY = startY
            let insertIdx = sortedByY.length
            for (let i = 0; i < sortedByY.length; i++) {
              const sibData = sortedByY[i].data as CardNodeData
              const sibH = sibData.height ?? KANBAN_CARD_HEIGHT
              const sibMid = sortedByY[i].position.y - frameNode.position.y + sibH / 2
              if (node.position.y - frameNode.position.y < sibMid) {
                insertIdx = i
                break
              }
            }

            for (let i = 0; i < insertIdx; i++) {
              const sibData = sortedByY[i].data as CardNodeData
              previewY += (sibData.height ?? KANBAN_CARD_HEIGHT) + KANBAN_CARD_GAP
            }

            kanbanDragPreview.set({
              localX: colX,
              localY: previewY,
              width: colWidth,
              height: dragCardH,
              frameId,
            })
          }
        } else {
          kanbanDragPreview.clear()
        }

        const dragData = node.data as CardNodeData
        const hoverWidth = dragData.width ?? DEFAULT_CARD_WIDTH
        const hoverHeight = dragData.collapsed ? COLLAPSED_CARD_HEIGHT : (dragData.height ?? DEFAULT_CARD_HEIGHT)
        const hoverCandidates = spatialIndex
          .queryRect({ x: node.position.x, y: node.position.y, width: hoverWidth, height: hoverHeight })
          .map(item => item.node)
          .filter(n => n.type === 'frame')
        const hoveredFrame = hoverCandidates.find(f => cardOverlapsFrame(node, f))
        setDragOverFrameId(hoveredFrame ? hoveredFrame.id : null)
      }

      const nodeById = new Map(allNodes.map(n => [n.id, n]))
      setEdges((eds) => {
        let changed = false
        const next = eds.map((e) => {
          if (e.data?.anchorsLocked === true || (e.source !== node.id && e.target !== node.id)) return e
          const sourceNode = nodeById.get(e.source)
          const targetNode = nodeById.get(e.target)
          if (!sourceNode || !targetNode) return e
          const sd = sourceNode.data as CardNodeData
          const sw = sd.width ?? DEFAULT_CARD_WIDTH
          const sh = sd.collapsed ? COLLAPSED_CARD_HEIGHT : (sd.height ?? DEFAULT_CARD_HEIGHT)
          const td = targetNode.data as CardNodeData
          const tw = td.width ?? DEFAULT_CARD_WIDTH
          const th = td.collapsed ? COLLAPSED_CARD_HEIGHT : (td.height ?? DEFAULT_CARD_HEIGHT)
          const handles = getBestHandles(sourceNode.position, { w: sw, h: sh }, targetNode.position, { w: tw, h: th })
          if (e.sourceHandle === handles.sourceHandle && e.targetHandle === handles.targetHandle) return e
          changed = true
          return {
            ...e,
            sourceHandle: handles.sourceHandle,
            targetHandle: handles.targetHandle,
          }
        })
        return changed ? next : eds
      })
    },
    [reactFlowInstance, setEdges, setNodes, spatialIndexRef],
  )

  const onNodeDragStart = useCallback((_event: MouseEvent | React.MouseEvent, _node: Node) => {
    dragStartedRef.current = true
    snapLocksRef.current = { x: null, y: null }
    getActiveSyncEngine()?.setDragging(true)
    // 记录所有选中节点起始位置（供主题栏置入后恢复）
    const instance = reactFlowInstance.current
    const positions = new Map<string, { x: number; y: number }>()
    const allNodes = instance ? instance.getNodes() : []
    stackDrop.current?.dispose()
    stackDrop.current = beginStackDrop(allNodes, _node)
    rowDrop.current?.dispose()
    rowDrop.current = beginRowDrop(allNodes, _node, instance?.getZoom() ?? 1)
    setStackCardDragging(true)
    for (const n of allNodes) {
      if (n.selected) positions.set(n.id, { x: n.position.x, y: n.position.y })
    }
    if (!positions.has(_node.id)) positions.set(_node.id, { x: _node.position.x, y: _node.position.y })
    dragStartPositionsRef.current = positions
    topicDropState.setHovering(false)

    // 冻结静态节点索引（排除本次被拖动的节点），拖拽过程中不再重建；
    // 选中集合在拖拽期间不会变化，一并记下来避免每帧重算。
    const draggedIds = new Set(positions.keys())
    frozenIndexRef.current = createCanvasSpatialIndex(allNodes.filter(n => !n.hidden && !draggedIds.has(n.id)))

    if (_node.type === 'card' && instance) {
      const cardId = (_node.data as CardNodeData).cardId
      const candidateCardIds = allNodes.flatMap((candidate) => {
        if (candidate.type !== 'card') return []
        const candidateCardId = (candidate.data as CardNodeData).cardId
        return candidateCardId ? [candidateCardId] : []
      })
      void embeddingStore.getState().previewRelatedForDrag(cardId, candidateCardIds)
    } else {
      embeddingStore.getState().clearDragRelated()
    }
  }, [reactFlowInstance])

  const onNodeDragStop = useCallback((_event: MouseEvent | React.MouseEvent, node: Node) => {
    const drop = stackDrop.current
    if (_event.altKey) rowDrop.current?.preview()
    const rowAction = rowDrop.current?.finish()
    rowDrop.current = undefined
    stackDrop.current = undefined
    drop?.dispose()
    setStackCardDragging(false)
    dragStartedRef.current = false
    snapLocksRef.current = { x: null, y: null }
    frozenIndexRef.current = null
    getActiveSyncEngine()?.setDragging(false)
    kanbanDragPreview.clear()
    setDragOverFrameId(null)
    setEdges((eds) => [...eds])
    embeddingStore.getState().clearDragRelated()

    // 主题栏拖拽置入：松手时指针命中展开面板 → 置入当前问题并恢复原位置
    if (node.type === 'card' || node.type === 'frame') {
      const ev = _event as { clientX?: number; clientY?: number }
      if (typeof ev.clientX === 'number' && typeof ev.clientY === 'number' && isOverTopicBar(ev.clientX, ev.clientY)) {
        topicDropState.setHovering(false)
        const boardId = useBoardStore.getState().activeBoardId
        const questionId = topicDropState.getQuestionId()
        if (boardId && questionId) {
          useProjectStore.getState().addOutcome(boardId, node.id, node.type === 'frame' ? 'frame' : 'card', questionId)
        }
        // 原位置保留：恢复所有被拖节点的起始位置
        const startPositions = dragStartPositionsRef.current
        if (startPositions && startPositions.size > 0) {
          setNodes(nds => nds.map(n => {
            const p = startPositions.get(n.id)
            return p ? { ...n, position: p } : n
          }))
        }
        dragStartPositionsRef.current = null
        return
      }
    }
    dragStartPositionsRef.current = null

    if (node.type !== 'card') return
    if (drop?.commit(setNodes)) return
    if (rowAction) {
      setNodes(rowAction.apply)
      if (rowAction.stop) return
    }

    const instance = reactFlowInstance.current
    if (!instance) return

    const allNodes = instance.getNodes()
    const frameNodes = allNodes.filter(n => n.type === 'frame')

    const selectedCardNodes = allNodes.filter(n => n.selected && n.type === 'card')
    const nodesToUpdate = selectedCardNodes.length > 1 ? selectedCardNodes : [node]

    // 用拖拽结束时的实际位置构建映射，setNodes 回调中的 position 可能不是最新的
    const latestPositions = new Map<string, { x: number; y: number }>()
    for (const n of nodesToUpdate) {
      latestPositions.set(n.id, { x: n.position.x, y: n.position.y })
    }

    // 收集进入看板的卡片 ID（用于删除连接线）
    const kanbanFrameIds = new Set(
      frameNodes
        .filter(f => (f.data as Record<string, unknown>).layout === 'kanban')
        .map(f => f.id),
    )
    const cardsEnteredKanbanIds = new Set<string>()

    setNodes(nds => {
      let next = nds

      next = next.map(n => {
        if (!nodesToUpdate.some(u => u.id === n.id)) return n
        const nd = n.data as CardNodeData

        // 使用拖拽结束时的实际位置来判断是否在 frame 内
        const latestPos = latestPositions.get(n.id)
        const posForCheck = latestPos ?? n.position
        const checkNode = { ...n, position: posForCheck }

        const containingFrame = frameNodes.find(frame => cardOverlapsFrame(checkNode, frame))

        if (containingFrame && containingFrame.id !== nd.frameId) {
          const local = globalToLocal(posForCheck, containingFrame)
          const frameLayout = ((containingFrame.data as Record<string, unknown>).layout as FrameLayout) ?? 'free'
          const newSnapshots = { ...nd.layoutSnapshots }
          if (!nd.frameId) {
            newSnapshots.free = { localX: n.position.x, localY: n.position.y, width: nd.width, height: nd.height }
          }
          newSnapshots[frameLayout] = { localX: local.x, localY: local.y, width: nd.width, height: nd.height }
          if (kanbanFrameIds.has(containingFrame.id)) {
            cardsEnteredKanbanIds.add(n.id)
          }
          return {
            ...n,
            position: posForCheck,
            data: {
              ...n.data,
              frameId: containingFrame.id,
              frameLayout,
              localX: local.x,
              localY: local.y,
              layoutSnapshots: newSnapshots,
            },
          }
        } else if (!containingFrame && nd.frameId) {
          const freeSnap = nd.layoutSnapshots?.free
          return {
            ...n,
            position: posForCheck,
            data: {
              ...n.data,
              frameId: undefined,
              frameLayout: undefined,
              localX: undefined,
              localY: undefined,
              width: freeSnap?.width ?? nd.width ?? DEFAULT_CARD_WIDTH,
              height: freeSnap?.height ?? nd.height ?? DEFAULT_CARD_HEIGHT,
            },
          }
        }
        if (nd.frameId) {
          const frame = frameNodes.find(f => f.id === nd.frameId)
          if (frame) {
            const frameLayout = ((frame.data as Record<string, unknown>).layout as FrameLayout) ?? 'free'
            const localX = nd.localX ?? (n.position.x - frame.position.x)
            const localY = nd.localY ?? (n.position.y - frame.position.y)
            // 顺带同步 frameLayout（旧数据可能缺失此字段），保证 CardNode 不退化回 getNode 查询
            return {
              ...n,
              data: {
                ...updateSingleCardSnapshot(nd, frameLayout, localX, localY, nd.width, nd.height),
                frameLayout,
              },
            }
          }
        }
        return n
      })

      const kanbanFrames = frameNodes.filter(f => {
        const fd = f.data as Record<string, unknown>
        return fd.layout === 'kanban'
      })

      for (const kf of kanbanFrames) {
        const columns = ((kf.data as Record<string, unknown>).columns as KanbanColumn[] | undefined) ?? [
          { id: 'col-0', title: 'To Do', color: '#6366f1' },
          { id: 'col-1', title: 'In Progress', color: '#f59e0b' },
          { id: 'col-2', title: 'Done', color: '#10b981' },
        ]

        const children = next.filter(n => {
          const nd = n.data as Record<string, unknown>
          return nd.frameId === kf.id && n.type === 'card'
        })

        if (children.length === 0) continue

        const frameW = ((kf.data as Record<string, unknown>).width as number) ?? kf.width ?? 600
        const numCols = columns.length
        const colWidth = Math.floor((frameW - FRAME_PADDING * 2 - (numCols - 1) * KANBAN_COL_GAP) / numCols)

        const newColumns: KanbanColumn[] = columns.map(col => ({
          ...col,
          cardIds: [] as string[],
        }))

        const sortedChildren = [...children].sort((a, b) => a.position.y - b.position.y)

        for (const child of sortedChildren) {
          const localX = child.position.x - kf.position.x
          const colIdx = Math.min(
            Math.max(0, Math.floor((localX - FRAME_PADDING) / (colWidth + KANBAN_COL_GAP))),
            numCols - 1,
          )
          newColumns[colIdx].cardIds!.push(child.id)
        }

        const updatedFrameData = { ...kf.data, columns: newColumns }
        const updatedFrame = { ...kf, data: updatedFrameData }
        const result = computeLayout(updatedFrame, children, 'kanban')

        const existingFrameSnapshots = ((kf.data as Record<string, unknown>).layoutSnapshots as Record<string, unknown> | undefined) ?? {}
        next = next.map(n => {
          if (n.id === kf.id) {
            return {
              ...n,
              data: {
                ...updatedFrameData,
                layoutSnapshots: {
                  ...existingFrameSnapshots,
                  kanban: {
                    width: ((kf.data as Record<string, unknown>).width as number) ?? 600,
                    height: ((kf.data as Record<string, unknown>).height as number) ?? 400,
                    columns: newColumns,
                  },
                },
              },
            }
          }
          const pos = result.positions[n.id]
          if (pos) {
            const cardData = n.data as CardNodeData
            return {
              ...n,
              position: {
                x: kf.position.x + pos.x,
                y: kf.position.y + pos.y,
              },
              data: {
                ...cardData,
                localX: pos.x,
                localY: pos.y,
                ...(pos.width ? { width: pos.width } : {}),
                ...(pos.height ? { height: pos.height } : {}),
                layoutSnapshots: {
                  ...cardData.layoutSnapshots,
                  kanban: {
                    localX: pos.x,
                    localY: pos.y,
                    width: pos.width,
                    height: pos.height,
                  },
                },
              },
            }
          }
          return n
        })
      }

      const affectedFrameIds = new Set<string>()
      for (const n of next) {
        const nd = n.data as CardNodeData
        if (nd.frameId) affectedFrameIds.add(nd.frameId as string)
      }
      for (const f of frameNodes) {
        affectedFrameIds.add(f.id)
      }
      next = next.map(n => {
        if (affectedFrameIds.has(n.id) && n.type === 'frame') {
          const fd = n.data as Record<string, unknown>
          const newVersion = ((fd.snapshotVersion as number) ?? 0) + 1
          const frameLayout = ((fd.layout as string) ?? 'free') as FrameLayout
          const updatedFrameData = saveFrameSnapshot(
            { ...fd, snapshotVersion: newVersion } as FrameNodeData,
            frameLayout,
          )
          return { ...n, data: { ...updatedFrameData, snapshotVersion: newVersion } }
        }
        return n
      })

      return next
    })

    // 拖入看板 frame 的卡片，删除其连接线
    if (cardsEnteredKanbanIds.size > 0) {
      setEdges(eds => {
        return eds.filter(e => !cardsEnteredKanbanIds.has(e.source) && !cardsEnteredKanbanIds.has(e.target))
      })
    }
  }, [setEdges, setNodes, reactFlowInstance])

  return { onNodeDrag, onNodeDragStart, onNodeDragStop }
}
