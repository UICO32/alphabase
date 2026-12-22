import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import DOMPurify from 'dompurify'
import {
  ReactFlow,
  ConnectionMode,
  SelectionMode,
  useNodesState,
  useEdgesState,
  MiniMap,
  type Node,
  type Edge,
  type Connection,
  type IsValidConnection,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { MultiSelectContext } from './utils/multiSelectContext'

import { ErrorBoundary } from '../ErrorBoundary'

import { CardNode } from './CardNode'
import { CardStackTools } from './CardStackTools'
import { CardRowTools } from './CardRowTools'
import { normalizeRows, setRowCollapsed } from './utils/cardRow'
import { isFoldedMember } from './utils/rowDrop'
import './rowDrop.css'
import { AnnotationContext } from './card/annotationContext'
import { canStack, normalizeStacks, stackOf } from './utils/cardStack'
import { MediaNode } from './MediaNode'
import { FrameNode } from './FrameNode'
import { TextAnnotationNode } from './TextAnnotationNode'
import { useViewStore } from '../../stores/viewStore'
import { useThemeStore } from '../../stores/themeStore'
import { useLibraryStore } from '../../stores/libraryStore'
import { useCardStore } from '../../stores/cardStore'
import { useBoardStore } from '../../stores/boardStore'
import { useCanvasPresenceStore } from '../../stores/canvasPresenceStore'
import { emit } from '../../stores/eventBus'
import { MemoizedConnectionEdge } from './ConnectionEdge'
import { CustomConnectionLine, EdgeReconnectSnap } from './CustomConnectionLine'
import { AdaptiveBackground } from './AdaptiveBackground'
import { ConnectionPreview } from './ConnectionPreview'
import { AlignmentToolbar } from './AlignmentToolbar'

import { useIsDarkMode } from '../../hooks/useIsDarkMode'
import { useWorkspaceLifecycle } from '../../hooks/useWorkspaceLifecycle'
import { useBoardSync } from '../../hooks/useBoardSync'
import { useFrameSync } from '../../hooks/useFrameSync'
import { useCanvasPaste } from '../../hooks/useCanvasPaste'
import { useDropHandler } from '../../hooks/useDropHandler'
import { useCanvasZoom } from '../../hooks/useCanvasZoom'
import { useCanvasConnection } from '../../hooks/useCanvasConnection'
import { useCanvasDrag } from '../../hooks/useCanvasDrag'
import { useHistory } from '../../hooks/useHistory'
import { useCanvasKeyboard } from '../../hooks/useCanvasKeyboard'
import { useEvent } from '../../hooks/useEvent'
import { useCanvasDoubleClick } from '../../hooks/useCanvasDoubleClick'
import { type GlobalCard } from '../../stores/cardStore'
import { connectionMediator } from './utils/connectionMediator'
import { resolveConnectionSnap } from './utils/connectionSnap'
import { kanbanDragPreview } from './utils/kanbanDragPreview'
import { useFrameInteraction, exitLassoMode, setLassoRect, setLassoSelectedCardIds, exitTextToolMode, setAutoEditAnnoId } from './utils/frameInteraction'
import { CardNodeData, DEFAULT_CARD_WIDTH, DEFAULT_CARD_HEIGHT, DEFAULT_ANNOTATION_WIDTH, DEFAULT_ANNOTATION_HEIGHT, DEFAULT_ANNOTATION_CONTENT } from '../../types/card'
import { createCanvasSpatialIndex, isBoundsCenterInsideRect, type CanvasSpatialIndex } from './utils/canvasSpatialIndex'
import { getVisibleCanvasEdges } from './utils/visibleCanvasEdges'
import { MultiSelectionScaler, MultiSelectWatcher } from './MultiSelectionScaler'
import type { BoardViewport } from '../../utils/workspace/types'

const CardEditDialog = lazy(() => import('../ui/CardEditDialog').then(module => ({ default: module.CardEditDialog })))

const nodeTypes = {
  card: CardNode,
  frame: FrameNode,
  media: MediaNode,
  text: TextAnnotationNode,
}

const edgeTypes = {
  connection: MemoizedConnectionEdge,
}

/**
 * 逆缩放变量只写到真正使用它的元素上。
 *
 * 以前把 --rf-inv-zoom 写在画布根节点上：自定义属性会继承，缩放提交时浏览器
 * 要把根节点下上万个卡片文本节点全部重算样式（120 张长文本卡实测约 94ms）。
 * 现在只写 Frame 节点：它用该变量做标签/边框的逆向缩放。
 *
 * 卡片描边用独立的 --card-inv-zoom（CSS 中已注册为非继承属性），由
 * applyCardInverseZoom 在缩放结束后按最终比例写回卡片元素。
 */
function applyInverseZoom(canvas: HTMLElement, zoom: number) {
  const value = String(1 / zoom)
  for (const element of canvas.querySelectorAll<HTMLElement>('.frame-node')) {
    element.style.setProperty('--rf-inv-zoom', value)
  }
}

export function ReactFlowCanvas() {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [selectionForAlignment, setSelectionForAlignment] = useState<{ nodes: Node[]; edges: Edge[] }>({ nodes: [], edges: [] })
  const [floatingCardId, setFloatingCardId] = useState<string | null>(null)
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null)
  const editingNodeIdRef = useRef<string | null>(null)
  const isDarkMode = useIsDarkMode()
  const isLassoMode = useFrameInteraction((s) => s.lassoMode)
  const lassoRect = useFrameInteraction((s) => s.lassoRect)
  const isTextToolMode = useFrameInteraction((s) => s.textToolMode)
  const pendingAutoEditCardId = useViewStore((s) => s.autoEditCardId)
  const kanbanEditDialogCardId = useViewStore((s) => s.kanbanEditDialogCardId)
  const kanbanEditDialogSourceRect = useViewStore((s) => s.kanbanEditDialogSourceRect)
  const closeKanbanEditDialog = useViewStore((s) => s.closeKanbanEditDialog)
  const gridPattern = useThemeStore((s) => s.gridPattern)
  const previewZoomThreshold = useLibraryStore(s => s.previewZoomThreshold)
  const panOnScroll = useLibraryStore(s => s.panOnScroll)
  const boards = useBoardStore((s) => s.boards)
  const activeBoardId = useBoardStore((s) => s.activeBoardId)
  // 多选状态（>1 个选中节点）：由 ReactFlow 内部的 MultiSelectWatcher 计算
  // 并通过回调提升到这里，节点组件经 context 消费——多选时隐藏各节点
  // 自身的选中态（整体缩放框已代表选中范围）
  const [isMultiSelected, setIsMultiSelected] = useState(false)
  const handleMultiSelectChange = useCallback((v: boolean) => {
    setIsMultiSelected(prev => (prev === v ? prev : v))
  }, [])
  // 只在 fan 视图（画布还没有任何节点）订阅全量卡片；board 编辑时打字导致的
  // 内容落盘会替换 cards 引用，若常驻订阅会让整个画布每 400ms 重渲染一次。
  // 非 fan 视图返回稳定空引用，zustand 判定相等，不触发重渲染。
  const isFanView = boards.length > 0 && nodes.length === 0
  const emptyCardsRef = useRef<Record<string, GlobalCard>>({})
  const allCards = useCardStore((s) => (isFanView ? s.cards : emptyCardsRef.current))
  const reactFlowInstance = useRef<ReactFlowInstance | null>(null)
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null)
  const nodesRef = useRef<Node[]>(nodes)
  const edgesRef = useRef<Edge[]>(edges)
  // 拖拽期间冻结空间索引：被拖动节点的位置每帧变化，但吸附/悬停用的索引在拖拽开始时
  // 已由 useCanvasDrag 单独冻结，这里跳过重建；松手后 nodes 的最后一轮变化会补上。
  const spatialIndexRef = useRef<CanvasSpatialIndex>(createCanvasSpatialIndex([]))
  const [isDraggingNode, setIsDraggingNode] = useState(false)
  const presenceBoardIdRef = useRef<string | null>(null)
  const canvasViewportRef = useRef<BoardViewport | null>(null)
  const [boardViewportRequest, setBoardViewportRequest] = useState<{
    boardId: string
    viewport: BoardViewport | undefined
  } | null>(null)
  // 已提交的视口快照：只给对齐工具栏这类需要跟随平移/缩放的浮层当低频信号，
  // 避免它们直接订阅每帧变化的 transform。
  const [settledViewport, setSettledViewport] = useState<BoardViewport | null>(null)
  const appliedViewportBoardIdRef = useRef<string | null>(null)
  const scheduledViewportRef = useRef<{ boardId: string; raf: number } | null>(null)
  const handleBoardLoaded = useCallback((boardId: string, viewport: BoardViewport | undefined) => {
    const scheduled = scheduledViewportRef.current
    if (scheduled) {
      cancelAnimationFrame(scheduled.raf)
      scheduledViewportRef.current = null
    }
    appliedViewportBoardIdRef.current = null
    setBoardViewportRequest({ boardId, viewport })
  }, [])

  const { record, undo, redo, clear } = useHistory({ maxHistory: 20 })

  useLayoutEffect(() => {
    nodesRef.current = nodes
    edgesRef.current = edges
  }, [nodes, edges])
  useEffect(() => {
    if (isDraggingNode) return
    spatialIndexRef.current = createCanvasSpatialIndex(nodes.filter(n => !isFoldedMember(n)))
  }, [nodes, isDraggingNode])
  useLayoutEffect(() => {
    const presenceStore = useCanvasPresenceStore.getState()
    if (!activeBoardId) {
      presenceBoardIdRef.current = null
      presenceStore.clearCanvasPresence()
      return
    }

    if (presenceBoardIdRef.current !== activeBoardId) {
      presenceBoardIdRef.current = activeBoardId
      presenceStore.clearCanvasPresence()
      return
    }

    const cardIds = new Set<string>()
    for (const node of nodes) {
      if (node.type !== 'card') continue
      const cardId = (node.data as Record<string, unknown>)?.cardId
      if (typeof cardId === 'string' && cardId) cardIds.add(cardId)
    }
    presenceStore.setCanvasPresence(activeBoardId, cardIds)
  }, [activeBoardId, nodes])

  useEffect(() => () => {
    useCanvasPresenceStore.getState().clearCanvasPresence()
  }, [])

  useLayoutEffect(() => () => {
    // 切板或离开画布时取消旧会话，避免同一张卡在新画板上自动获得焦点。
    const view = useViewStore.getState()
    if (view.canvasEditingCardId) view.closeCardEditor()
    if (view.autoEditCardId) view.setAutoEditCardId(null)
  }, [activeBoardId])

  useWorkspaceLifecycle({
    setNodes,
    setEdges,
    nodesRef,
    edgesRef,
    viewportRef: canvasViewportRef,
    onBoardLoaded: handleBoardLoaded,
  })
  const saveViewport = useBoardSync({ nodes, edges, viewportRef: canvasViewportRef })
  useFrameSync({ nodes, setNodes })
  useCanvasPaste({ reactFlowInstance, setNodes, lastMousePosRef })

  const canvasRef = useRef<HTMLDivElement>(null)
  const visualViewportRef = useRef<BoardViewport | null>(null)
  // 滚轮手势期间视口走合成层位图，逐帧改描边会强制整层重栅格；停手后统一补一次。
  const wheelZoomRef = useRef(false)
  const handleZoomGestureStart = useCallback(() => {
    wheelZoomRef.current = true
  }, [])
  const handleZoomGestureEnd = useCallback(() => {
    wheelZoomRef.current = false
  }, [])

  const applyCardInverseZoom = useCallback((zoom: number) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const value = String(1 / zoom)
    for (const element of canvas.querySelectorAll<HTMLElement>(".card-node-default")) {
      element.style.setProperty('--card-inv-zoom', value)
    }
  }, [])
  // 新挂载的卡片默认描边是 1px（未乘逆缩放），挂载后按当前缩放补一次。
  useEffect(() => {
    applyCardInverseZoom(useLibraryStore.getState().zoom)
  }, [applyCardInverseZoom, nodes.length])

  const backgroundFrameSchedulerRef = useRef<(() => void) | null>(null)
  const syncPreviewVisibility = useCallback((zoom: number, settled: boolean) => {
    // 缩放动画进行中保持当前渲染形态，停手后再切换正文/缩略图。
    // 中途往复装卸会让卡片文字在标题、正文之间跳变，看起来像文字抖动。
    if (!settled) return
    const library = useLibraryStore.getState()
    const visible = zoom <= previewZoomThreshold
    const canvas = canvasRef.current
    if (canvas && canvas.dataset.zoomPreviewVisible !== String(visible)) {
      canvas.dataset.zoomPreviewVisible = String(visible)
    }
    if (library.isZoomPreviewVisible === visible) return
    if (visible) {
      // 先提交正在输入的内容，再卸载编辑器和批注输入框。
      const active = document.activeElement
      if (active instanceof HTMLInputElement && active.closest('.annotation-anchor, .row-face-annotation')) {
        active.blur()
      }
      const view = useViewStore.getState()
      if (view.canvasEditingCardId) {
        emit('flush-card-editors', undefined)
        view.closeCardEditor()
      }
    }
    library.setZoomPreviewVisible(visible)
  }, [previewZoomThreshold])

  const updateVisualViewport = useCallback((viewport: BoardViewport, settled = false) => {
    const previous = visualViewportRef.current
    visualViewportRef.current = viewport

    if (settled || previous?.zoom !== viewport.zoom) syncPreviewVisibility(viewport.zoom, settled)
    // 触控板和快捷键走 React Flow 原生视口，和滚轮一样只在停止后重绘描边。
    if (canvasRef.current && !wheelZoomRef.current) {
      if (settled) delete canvasRef.current.dataset.scaling
      else if (previous && previous.zoom !== viewport.zoom && !canvasRef.current.dataset.scaling) {
        canvasRef.current.dataset.scaling = 'true'
      }
    }
    if (previous?.x !== viewport.x || previous.y !== viewport.y || previous.zoom !== viewport.zoom) {
      // 保留同一变换中的小数位移与缩放，避免鼠标锚点在相邻像素之间来回跳动。
      backgroundFrameSchedulerRef.current?.()
    }
  }, [syncPreviewVisibility])

  const settleVisualViewport = useCallback((viewport: BoardViewport) => {
    updateVisualViewport(viewport, true)
    const { x, y, zoom } = viewport
    setSettledViewport(previous => previous?.x === x && previous.y === y && previous.zoom === zoom ? previous : viewport)
    const library = useLibraryStore.getState()
    if (library.zoom !== zoom && canvasRef.current) applyInverseZoom(canvasRef.current, zoom)
    applyCardInverseZoom(zoom)
    const [tx, ty, scale] = library.transform
    if (tx !== x || ty !== y || scale !== zoom || library.zoom !== zoom) {
      useLibraryStore.setState({ transform: [x, y, zoom], zoom })
    }
    saveViewport(viewport)
  }, [applyCardInverseZoom, saveViewport, updateVisualViewport])
  useCanvasZoom({
    panOnScroll,
    canvasRef,
    reactFlowInstance,
    onViewportChange: updateVisualViewport,
    onViewportSettled: settleVisualViewport,
    onGestureStart: handleZoomGestureStart,
    onGestureEnd: handleZoomGestureEnd,
  })

  useEvent('focus-card', (detail) => {
    const node = nodesRef.current.find(n => (n.data as Record<string, unknown>)?.cardId === detail.cardId)
    if (node) {
      reactFlowInstance.current?.fitView({ nodes: [node], duration: 300, padding: 0.3 })
    }
  })
  // 主题栏成果定位：按节点 id 聚焦（卡片或 frame）
  useEvent('focus-node', (detail) => {
    const node = nodesRef.current.find(n => n.id === detail.nodeId)
    if (node) {
      reactFlowInstance.current?.fitView({ nodes: [node], duration: 300, padding: 0.35, maxZoom: 1.15 })
    }
  })
  const { onConnect, onReconnect } = useCanvasConnection({ setEdges })
  const { onNodeDrag, onNodeDragStart: snapDragStart, onNodeDragStop: originalOnNodeDragStop } = useCanvasDrag({
    reactFlowInstance,
    spatialIndexRef,
    setEdges,
    setNodes,
  })
  const capture = useCallback(() => ({
    nodes: nodesRef.current.map(node => ({ ...node })),
    edges: edgesRef.current.map(edge => ({ ...edge })),
  }), [])
  const snapshotNow = useCallback(() => record(capture()), [record, capture])
  const annotationActions = useMemo(() => ({ snapshotNow, setNodes }), [snapshotNow, setNodes])
  useLayoutEffect(() => clear(), [activeBoardId, clear])
  useCanvasKeyboard({
    undo, redo, setNodes, setEdges, clear, capture, snapshotNow,
    getNodes: () => nodesRef.current, reactFlowInstance, canvasRef, lastMousePosRef,
  })

  // Bug1: 拖拽 Frame 时禁用 backdrop-filter 避免遮盖卡片
  // 拖拽开始前立即记录当前状态（无 debounce），确保 undo 能回到拖拽前位置
  const onNodeDragStart = useCallback((event: React.MouseEvent, node: Node) => {
    setIsDraggingNode(true)
    snapDragStart(event, node)
    snapshotNow()
    if (node.type === 'frame') {
      const el = document.querySelector(`[data-id="${node.id}"]`)
      if (el) el.classList.add('frame-dragging')
    }
  }, [snapDragStart, snapshotNow])

  const onNodeDragStopWithCleanup = useCallback((_event: React.MouseEvent, _node: Node, _nodes: Node[]) => {
    setIsDraggingNode(false)
    // Bug1: 拖拽结束后恢复 backdrop-filter
    document.querySelectorAll('.frame-dragging').forEach((el) => el.classList.remove('frame-dragging'))

    originalOnNodeDragStop(_event, _node)
  }, [originalOnNodeDragStop])

  const { handleDoubleClick, handleMouseDown: handleDoubleClickMouseDown } = useCanvasDoubleClick({ setNodes, reactFlowInstance, snapshotNow })

  // 隐藏 ReactFlow 默认框选矩形（使用自定义框选 UI）
  useEffect(() => {
    const id = 'rf-hide-selection-rect'
    if (document.getElementById(id)) return
    const style = document.createElement('style')
    style.id = id
    style.textContent = '.react-flow__nodesselection-rect{display:none!important}'
    document.head.appendChild(style)
  }, [])

  const { handleDragOver, handleDrop } = useDropHandler({ reactFlowInstance, setNodes })

  useEvent('add-card-node', (detail) => {
    const { cardId, color, anchorCardId, width = DEFAULT_CARD_WIDTH, height = DEFAULT_CARD_HEIGHT } = detail
    const instance = reactFlowInstance.current
    if (!instance) return
    snapshotNow()
    const center = instance.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    })
    setNodes((nds) => {
      const anchor = anchorCardId ? nds.find((node) => node.id === anchorCardId) : undefined
      const anchorWidth = anchor
        ? anchor.width ?? ((anchor.data as Record<string, unknown>).width as number | undefined) ?? DEFAULT_CARD_WIDTH
        : 0
      const position = anchor
        ? { x: anchor.position.x + anchorWidth + 48, y: anchor.position.y }
        : center
      return [
        ...nds,
        {
          id: cardId,
          type: 'card',
          position,
          data: { cardId, color, width, height },
          zIndex: 10,
        },
      ]
    })
  }, [setNodes, snapshotNow])

  // 框选模式：鼠标拖拽创建 Frame
  const lassoStartRef = useRef<{ x: number; y: number } | null>(null)
  const lassoActiveRef = useRef(false)

  useEffect(() => {
    if (!isLassoMode) {
      lassoStartRef.current = null
      lassoActiveRef.current = false
      return
    }

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return
      const instance = reactFlowInstance.current
      if (!instance) return
      const flowPos = instance.screenToFlowPosition({ x: e.clientX, y: e.clientY })
      lassoStartRef.current = { x: flowPos.x, y: flowPos.y }
      lassoActiveRef.current = true
      setLassoRect({ x: flowPos.x, y: flowPos.y, width: 0, height: 0 })
      setLassoSelectedCardIds(new Set())
    }

    const handleMouseMove = (e: MouseEvent) => {
      if (!lassoActiveRef.current || !lassoStartRef.current) return
      const instance = reactFlowInstance.current
      if (!instance) return
      const flowPos = instance.screenToFlowPosition({ x: e.clientX, y: e.clientY })
      const start = lassoStartRef.current
      const x = Math.min(start.x, flowPos.x)
      const y = Math.min(start.y, flowPos.y)
      const width = Math.abs(flowPos.x - start.x)
      const height = Math.abs(flowPos.y - start.y)
      setLassoRect({ x, y, width, height })

      const selected = new Set<string>()
      const rect = { x, y, width, height }
      const candidates = spatialIndexRef.current.queryRect(rect)
      for (const item of candidates) {
        if (item.type !== 'card') continue
        if (isBoundsCenterInsideRect(item, rect)) {
          selected.add(item.id)
        }
      }
      setLassoSelectedCardIds(selected)
    }

    const handleMouseUp = () => {
      if (!lassoActiveRef.current) return
      lassoActiveRef.current = false

      const state = useFrameInteraction.getState()
      const rect = state.lassoRect
      const selectedCardIds = state.lassoSelectedCardIds

      if (!rect || (rect.width < 30 && rect.height < 30)) {
        exitLassoMode()
        return
      }

      snapshotNow()

      const padding = 40
      const frameX = rect.x - padding
      const frameY = rect.y - padding
      const frameW = rect.width + padding * 2
      const frameH = rect.height + padding * 2

      const frameId = crypto.randomUUID()

      setNodes((nds) => {
        const updatedNodes = nds.map((n) => {
          if (!selectedCardIds.has(n.id)) return n
          const localX = n.position.x - frameX
          const localY = n.position.y - frameY
          const cardData = n.data as CardNodeData
          return {
            ...n,
            data: {
              ...n.data,
              frameId,
              frameLayout: 'free',
              localX,
              localY,
              layoutSnapshots: {
                ...cardData.layoutSnapshots,
                free: { localX, localY, width: cardData.width, height: cardData.height },
              },
            },
          }
        })

        return [
          ...updatedNodes,
          {
            id: frameId,
            type: 'frame',
            position: { x: frameX, y: frameY },
            data: {
              name: 'Frame',
              layout: 'free',
              width: frameW,
              height: frameH,
              childCardIds: [],
            },
            zIndex: -10,
            dragHandle: '.frame-drag-handle',
          },
        ]
      })

      exitLassoMode()
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exitLassoMode()
    }

    window.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isLassoMode, setNodes, snapshotNow])

  useEvent('remove-card-from-board', () => {
    snapshotNow()
    const view = useViewStore.getState()
    if (view.canvasEditingCardId) view.closeCardEditor()
  }, [snapshotNow])
  const onBeforeDelete = useCallback(async () => {
    snapshotNow()
    return true
  }, [snapshotNow])

  const applyBoardViewport = useCallback(() => {
    const request = boardViewportRequest
    if (!request || request.boardId !== activeBoardId) return
    if (appliedViewportBoardIdRef.current === request.boardId) return
    if (!request.viewport && nodesRef.current.length === 0) return

    const instance = reactFlowInstance.current
    if (!instance) return

    const scheduled = scheduledViewportRef.current
    if (scheduled?.boardId === request.boardId) return

    const raf = requestAnimationFrame(() => {
      if (scheduledViewportRef.current?.raf === raf) scheduledViewportRef.current = null
      if (useBoardStore.getState().activeBoardId !== request.boardId) return
      if (!request.viewport && nodesRef.current.length === 0) return

      const saveCurrentViewport = () => {
        if (useBoardStore.getState().activeBoardId === request.boardId) {
          const viewport = instance.getViewport()
          settleVisualViewport(viewport)
        }
      }

      appliedViewportBoardIdRef.current = request.boardId
      if (request.viewport) {
        canvasViewportRef.current = request.viewport
        void instance.setViewport(request.viewport, { duration: 0 }).then(saveCurrentViewport)
      } else {
        void instance.fitView({ duration: 0, padding: 0.2 }).then(saveCurrentViewport)
      }
    })
    scheduledViewportRef.current = { boardId: request.boardId, raf }
  }, [activeBoardId, boardViewportRequest, settleVisualViewport])

  const onInit = useCallback((instance: ReactFlowInstance) => {
    reactFlowInstance.current = instance
    const viewport = instance.getViewport()
    updateVisualViewport(viewport)
    applyBoardViewport()
  }, [applyBoardViewport, updateVisualViewport])

  useEffect(() => {
    syncPreviewVisibility(visualViewportRef.current?.zoom ?? useLibraryStore.getState().zoom, true)
  }, [syncPreviewVisibility])

  // Restore a saved board viewport, or fit new content once when no viewport exists.
  useEffect(() => {
    applyBoardViewport()
  }, [activeBoardId, applyBoardViewport, boardViewportRequest, nodes.length])

  const onMove = useCallback(
    (() => {
      let lastTransformCall = 0
      return (_event: MouseEvent | TouchEvent | null, viewport: { x: number; y: number; zoom: number }) => {
        saveViewport(viewport)
        // 背景和预览跟随视觉视口，持久化状态单独节流。
        updateVisualViewport(viewport)
        // transform 三元组驱动较重的订阅（library、panels），100ms 节流
        const now = performance.now()
        if (now - lastTransformCall < 100) return
        lastTransformCall = now
        useLibraryStore.setState({ transform: [viewport.x, viewport.y, viewport.zoom] })
      }
    })(),
    [saveViewport, updateVisualViewport],
  )
  const onMoveEnd = useCallback(
    (_event: MouseEvent | TouchEvent | null, viewport: BoardViewport) => {
      settleVisualViewport(viewport)
    },
    [settleVisualViewport],
  )

  const finishPendingAutoEditCard = useCallback(() => {
    const viewState = useViewStore.getState()
    const cardId = viewState.autoEditCardId
    if (!cardId) return

    const shouldDelete = !viewState.autoEditCardHasUserInput
    viewState.setAutoEditCardId(null)
    if (!shouldDelete) return

    const cardData = useCardStore.getState().cards[cardId]
    if (cardData) {
      useCardStore.getState().deleteCard(cardId)
    }
    setNodes(nds => nds.filter(node => node.id !== cardId))
    setEdges(eds => eds.filter(edge => edge.source !== cardId && edge.target !== cardId))
  }, [setEdges, setNodes])

  useEffect(() => {
    if (!pendingAutoEditCardId) return

    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const targetNode = target.closest('.react-flow__node')
      if (target.closest('.card-block-overlay')) return
      if (targetNode?.getAttribute('data-id') === pendingAutoEditCardId) return
      finishPendingAutoEditCard()
    }

    // Capture runs before React Flow can prevent focus changes. It also covers
    // clicks on another card or side panel, not only clicks on the pane.
    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
  }, [finishPendingAutoEditCard, pendingAutoEditCardId])

  const onPaneClick = useCallback((event: React.MouseEvent) => {
    if (event.button !== 0) return

    // 文本注释工具：点击空白处放置一个文本注释节点并自动进入编辑
    if (isTextToolMode) {
      const instance = reactFlowInstance.current
      if (!instance) return
      snapshotNow()
      const position = instance.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      const annoId = crypto.randomUUID()
      setNodes((nds) => [
        ...nds,
        {
          id: annoId,
          type: 'text',
          width: DEFAULT_ANNOTATION_WIDTH,
          initialHeight: DEFAULT_ANNOTATION_HEIGHT,
          position,
          data: {
            content: DEFAULT_ANNOTATION_CONTENT,
            fontSize: 'md',
            align: 'left',
            color: 'white',
            width: DEFAULT_ANNOTATION_WIDTH,
            height: DEFAULT_ANNOTATION_HEIGHT,
          },
          zIndex: 10,
        },
      ])
      exitTextToolMode()
      setAutoEditAnnoId(annoId)
      return
    }

    const pending = connectionMediator.getPending()
    const instance = reactFlowInstance.current
    if (pending && instance) {
      const candidate = resolveConnectionSnap(
        spatialIndexRef.current,
        instance,
        { x: event.clientX, y: event.clientY },
        pending.sourceNodeId,
      )
      if (candidate?.isNearTargetHandle) {
        connectionMediator.setPreviewCandidate(candidate)
        connectionMediator.complete(candidate.targetNodeId, candidate.targetHandleId)
        return
      }
    }
    connectionMediator.clear()
    kanbanDragPreview.clear()
    setSelectionForAlignment({ nodes: [], edges: [] })

    setNodes(nds => nds.some(n => n.selected)
      ? nds.map(n => n.selected ? { ...n, selected: false } : n)
      : nds)

    editingNodeIdRef.current = null
    useViewStore.getState().setEditingCardId(null)
    useLibraryStore.getState().exitRelatedSort()

    // Clicking canvas blank area should deselect left panel tabs (boardLibrary/cards → board)
    const currentViewMode = useViewStore.getState().viewMode
    if (currentViewMode !== 'board') {
      useViewStore.getState().setViewMode('board')
    }
  }, [setNodes, setEdges, isTextToolMode, snapshotNow])

  const handleActivateCardEditor = useCallback((cardId: string) => {
    if (useLibraryStore.getState().isZoomPreviewVisible) return
    const viewState = useViewStore.getState()
    if (viewState.editingCardId !== cardId) {
      viewState.setEditingCardId(cardId)
    }
  }, [])

  const onSelectionChange = useCallback(({ nodes: selectedNodes, edges: selectedEdges }: { nodes: Node[]; edges: Edge[] }) => {
    if (selectedNodes.length > 0 && selectedEdges.length > 0) {
      const selectedEdgeIds = new Set(selectedEdges.map(e => e.id))
      setEdges(eds => eds.map(e => (
        selectedEdgeIds.has(e.id) ? { ...e, selected: false } : e
      )))
      setSelectionForAlignment({ nodes: selectedNodes, edges: [] })
    } else {
      setSelectionForAlignment({ nodes: selectedNodes, edges: selectedEdges })
    }

    const card = selectedNodes.find(n => n.type === 'card')
    if (card) {
      const cardId = (card.data as Record<string, unknown>)?.cardId as string | undefined
      if (cardId) handleActivateCardEditor(cardId)
    }
  }, [handleActivateCardEditor, setEdges])

  const onNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
        editingNodeIdRef.current = node.id
      if (node.type === 'card') {
        const cardId = (node.data as Record<string, unknown>)?.cardId as string | undefined
        if (cardId) handleActivateCardEditor(cardId)
      }
    },
    [handleActivateCardEditor],
  )

  const onMouseMove = useCallback((event: React.MouseEvent) => {
    lastMousePosRef.current = { x: event.clientX, y: event.clientY }
  }, [])

  const connectionLineComponent = useCallback(
    (props: Parameters<typeof CustomConnectionLine>[0]) => (
      <CustomConnectionLine {...props} />
    ),
    [],
  )

  const isValidConnection: IsValidConnection = useCallback((connection) => {
    if ('source' in connection && 'target' in connection) {
      return (connection as Connection).source !== (connection as Connection).target
    }
    return true
  }, [])

  const editingCardId = useViewStore(s => s.editingCardId)
  const canvasEditingCardId = useViewStore(s => s.canvasEditingCardId)
  useLayoutEffect(() => {
    if (isDraggingNode || !nodes.some(n => n.data.row)) return
    const normalized = normalizeRows(nodes)
    const editing = canvasEditingCardId && normalized.find(n =>
      n.data.cardId === canvasEditingCardId && isFoldedMember(n))
    if (editing) {
      setNodes(prev => setRowCollapsed(normalizeRows(prev), editing.id, false))
    } else if (normalized !== nodes) {
      setNodes(normalizeRows)
    }
  }, [nodes, isDraggingNode, canvasEditingCardId, setNodes])
  useLayoutEffect(() => {
    if (isDraggingNode || !nodes.some(node => node.data.stack !== undefined)) return
    const next = normalizeStacks(nodes)
    if (next !== nodes) setNodes(normalizeStacks)
  }, [nodes, isDraggingNode, setNodes])
  const stackSelection = useMemo(() => {
    if (isDraggingNode) return
    const selected = nodes.filter(n => n.selected)
    if (selected.length === 1 && canStack(selected[0])) return selected[0]
    if (!selected.length && canvasEditingCardId) {
      return nodes.find(n => canStack(n) && n.data.cardId === canvasEditingCardId)
    }
  }, [nodes, isDraggingNode, canvasEditingCardId])
  // 显示层级与拖动区域只影响 React Flow，不写回画板历史或触发保存。
  // React Flow 也通过 zIndex 控制层级（frame=-10, card=10），数组顺序作为额外保障。
  const sortedNodes = useMemo(() => {
    const frames: Node[] = []
    const others: Node[] = []
    for (const node of nodes) {
      if (isFoldedMember(node)) {
        others.push({ ...node, hidden: true, selected: false })
      } else if (node.type === 'frame') {
        frames.push(node)
      } else if (node.type === 'text' && (node.width == null || node.height != null)) {
        // 旧画板可能只保存 data.width。文本高度始终由当前行数决定。
        others.push({ ...node, width: node.width ?? (Number(node.data.width) || DEFAULT_ANNOTATION_WIDTH), height: undefined })
      } else if (node.type === 'card' && stackOf(node)) {
        const editing = canvasEditingCardId === node.data.cardId
        others.push({
          ...node, width: undefined, height: undefined,
          zIndex: editing || node.dragging ? 1000 : 15 - stackOf(node)!.index,
          dragHandle: editing ? '.card-drag-handle' : undefined,
        })
      } else if (node.type === 'card' && node.data.cardId === editingCardId) {
        others.push({
          ...node, zIndex: 1000,
          dragHandle: canvasEditingCardId === editingCardId ? '.card-drag-handle' : undefined,
        })
      } else {
        others.push(node)
      }
    }
    return [...frames, ...others]
  }, [nodes, editingCardId, canvasEditingCardId])

  const selectedNodesForAlignment = useMemo(() => {
    if (isDraggingNode) return []
    const selectedIds = new Set(selectionForAlignment.nodes.map(n => n.id))
    return nodes.filter(n => selectedIds.has(n.id))
  }, [isDraggingNode, nodes, selectionForAlignment.nodes])
  const selectedEdgesForAlignment = useMemo(() => {
    if (isDraggingNode) return []
    const edgeIds = new Set(edges.map(e => e.id))
    return selectionForAlignment.edges.filter(e => edgeIds.has(e.id))
  }, [edges, isDraggingNode, selectionForAlignment.edges])

  const onApplyAlignment = useCallback((updates: Map<string, { x: number; y: number }>) => {
    snapshotNow()
    const nextNodes = nodesRef.current.map((n) => {
      const pos = updates.get(n.id)
      if (!pos) return n
      return { ...n, position: { x: pos.x, y: pos.y } }
    })

    setNodes(nextNodes)
  }, [setNodes, snapshotNow])

  const onApplyScale = useCallback((updates: Map<string, { x: number; y: number; width: number; height: number }>) => {
    snapshotNow()
    const nextNodes = nodesRef.current.map((n) => {
      const pos = updates.get(n.id)
      if (!pos) return n
      return { ...n, position: { x: pos.x, y: pos.y }, width: pos.width, height: pos.height }
    })

    setNodes(nextNodes)
  }, [setNodes, snapshotNow])

  // 看板 Frame 内的卡片之间隐藏连接线
  const rowSelection = isMultiSelected && nodes.some(n => n.selected && n.data.row)
  const visibleEdges = useMemo(() => {
    const visible = getVisibleCanvasEdges(nodes, edges)
    const folded = new Set(nodes.filter(isFoldedMember).map(n => n.id))
    return folded.size ? visible.filter(e => !folded.has(e.source) && !folded.has(e.target)) : visible
  }, [nodes, edges])
  const suggestedCards = useMemo(() => {
    const boardCardIds = new Set(
      nodes
        .map(node => (node.data as Record<string, unknown>)?.cardId)
        .filter((cardId): cardId is string => typeof cardId === 'string'),
    )

    return Object.values(allCards)
      .filter(card => !card.deletedAt && !boardCardIds.has(card.id))
      .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
      .slice(0, 5)
  }, [nodes, allCards])

  const fanCardsVisible = isFanView && suggestedCards.length > 0

  const suggestedCardIdsRef = useRef<string[]>([])
  useEffect(() => {
    const ids = suggestedCards.map(card => card.id)
    if (
      ids.length === suggestedCardIdsRef.current.length &&
      ids.every((id, index) => id === suggestedCardIdsRef.current[index])
    ) {
      return
    }

    suggestedCardIdsRef.current = ids
    const missing = suggestedCards
      .filter(card => !card.previewHTML && card.content)
      .map(card => card.id)

    if (missing.length === 0) return

    const scheduleIdle = window.requestIdleCallback ?? ((callback: IdleRequestCallback) => {
      const id = window.setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 0 }), 1)
      return id as unknown as number
    })
    const cancelIdle = window.cancelIdleCallback ?? window.clearTimeout
    const idleId = scheduleIdle(() => {
      useCardStore.getState().ensurePreviewHTMLBatch(missing)
    })

    return () => cancelIdle(idleId)
  }, [suggestedCards])

  return (
    <ErrorBoundary>
		    <div
          className={`canvas-root w-full h-full overflow-clip bg-surface-app ${isLassoMode ? 'lasso-mode' : ''} ${isTextToolMode ? 'text-tool-mode' : ''}`}
          ref={canvasRef}
          onMouseDown={handleDoubleClickMouseDown}
          onDoubleClick={handleDoubleClick}
          onContextMenu={(e) => e.preventDefault()}
        >
	      <MultiSelectContext.Provider value={isMultiSelected}>
        <AnnotationContext.Provider value={annotationActions}>
        <ReactFlow
          nodes={sortedNodes}
          edges={visibleEdges}
          // 滚轮动画只在结束时提交视口。常规画板保持节点挂载，避免缩小时新露出的卡片空白。
          onlyRenderVisibleElements={sortedNodes.length > 100}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onBeforeDelete={onBeforeDelete}
        onConnect={onConnect}
        onInit={onInit}
        onPaneClick={onPaneClick}
        onNodeClick={onNodeClick}
        onSelectionChange={onSelectionChange}
        onMouseMove={onMouseMove}
        onNodeDrag={onNodeDrag}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStopWithCleanup}
        onReconnect={onReconnect}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        edgesReconnectable
        reconnectRadius={12}
        connectionMode={ConnectionMode.Loose}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        connectionLineComponent={connectionLineComponent}
        isValidConnection={isValidConnection}
        autoPanOnNodeDrag={false}
        panOnDrag={isLassoMode ? false : fanCardsVisible ? false : [2]}
        selectionOnDrag={!isLassoMode}
        selectionMode={SelectionMode.Partial}
        panActivationKeyCode="Space"
        onMove={onMove}
        onMoveEnd={onMoveEnd}
        elevateNodesOnSelect={false}
        panOnScroll={panOnScroll}
        zoomOnScroll={!panOnScroll}
        zoomOnPinch={true}
        zoomOnDoubleClick={false}
        minZoom={0.1}
        maxZoom={4}
        nodeDragThreshold={3}
        >
        <EdgeReconnectSnap />
        <AdaptiveBackground
          color={isDarkMode ? '#ffffff' : '#18181b'}
          pattern={gridPattern}
          visualViewportRef={visualViewportRef}
          frameSchedulerRef={backgroundFrameSchedulerRef}
        />
        <MiniMap
          className="canvas-minimap"
          position="bottom-right"
          pannable
          zoomable
          nodeStrokeWidth={0}
          nodeBorderRadius={3}
          nodeColor={(node) => (node.type === 'frame' ? 'transparent' : 'var(--fg-quaternary)')}
          maskColor={isDarkMode ? 'rgba(9, 10, 12, 0.55)' : 'rgba(238, 236, 231, 0.6)'}
        />
        {!rowSelection && <AlignmentToolbar
          selectedNodes={selectedNodesForAlignment}
          selectedEdges={selectedEdgesForAlignment}
          reactFlowInstance={reactFlowInstance}
          viewport={settledViewport}
          onApplyAlignment={onApplyAlignment}
          onApplyScale={onApplyScale}
          isDraggingNode={isDraggingNode}
        />}
        {stackSelection && stackOf(stackSelection) && <CardStackTools nodes={nodes} selected={stackSelection} setNodes={setNodes} snapshot={snapshotNow} />}
        <CardRowTools nodes={nodes} setNodes={setNodes} snapshot={snapshotNow} dragging={isDraggingNode} />
        <MultiSelectWatcher onChange={handleMultiSelectChange} />
        {!rowSelection && <MultiSelectionScaler onScaleStart={snapshotNow} />}
        </ReactFlow>
        </AnnotationContext.Provider>
      </MultiSelectContext.Provider>
      <ConnectionPreview spatialIndexRef={spatialIndexRef} reactFlowInstance={reactFlowInstance} lastMousePosRef={lastMousePosRef} />

      {boards.length === 0 && (
        <div className="absolute inset-0 flex flex-col items-center justify-center select-none pointer-events-none" style={{ zIndex: 5 }}>
          <svg width="320" height="200" viewBox="0 0 320 200" fill="none" className="mb-6 opacity-40" style={{ filter: 'drop-shadow(0 4px 12px rgba(0,0,0,0.06))' }} aria-hidden>
            <rect x="20" y="50" width="100" height="80" rx="10" fill="var(--surface-card)" stroke="var(--line-default)" strokeWidth="1.5" />
            <rect x="34" y="64" width="48" height="6" rx="3" fill="var(--fg-tertiary)" opacity="0.4" />
            <rect x="34" y="78" width="72" height="4" rx="2" fill="var(--fg-quaternary)" opacity="0.25" />
            <rect x="34" y="88" width="56" height="4" rx="2" fill="var(--fg-quaternary)" opacity="0.25" />
            <path d="M120 90 C145 70, 155 70, 180 90" stroke="var(--line-default)" strokeWidth="1.5" fill="none" strokeDasharray="4 3" opacity="0.5" />
            <circle cx="180" cy="90" r="3" fill="var(--brand)" opacity="0.5" />
            <rect x="185" y="50" width="100" height="80" rx="10" fill="var(--surface-card)" stroke="var(--line-default)" strokeWidth="1.5" />
            <rect x="199" y="64" width="60" height="6" rx="3" fill="var(--fg-tertiary)" opacity="0.4" />
            <rect x="199" y="78" width="72" height="4" rx="2" fill="var(--fg-quaternary)" opacity="0.25" />
            <path d="M285 90 C300 120, 70 140, 55 160" stroke="var(--line-default)" strokeWidth="1.5" fill="none" strokeDasharray="4 3" opacity="0.5" />
            <circle cx="55" cy="160" r="3" fill="var(--brand)" opacity="0.5" />
            <rect x="10" y="145" width="90" height="50" rx="10" fill="var(--surface-card)" stroke="var(--line-default)" strokeWidth="1.5" />
            <rect x="24" y="159" width="40" height="5" rx="2.5" fill="var(--fg-tertiary)" opacity="0.4" />
          </svg>
          <h3 className="text-base font-medium text-fg-secondary mb-1.5">开始你的知识探索</h3>
          <p className="text-xs text-fg-tertiary mb-5 max-w-[280px] text-center leading-relaxed">
            创建不同的画布来组织你的主题，<br />在画布上建立卡片和连接
          </p>
          <button
            className="pointer-events-auto px-4 py-2 rounded-lg text-sm font-medium bg-brand text-white hover:brightness-110 active:brightness-95 transition-all"
            onClick={() => {
              const boardStore = useBoardStore.getState()
              const newBoard = {
                id: crypto.randomUUID(),
                name: '新画布',
                createdAt: Date.now(),
                updatedAt: Date.now(),
              }
              boardStore.addBoard(newBoard)
              boardStore.saveBoardData(newBoard.id, { nodes: [], edges: [] })
              emit('switch-board', { boardId: newBoard.id })
            }}
          >
            + 新建画布
          </button>
        </div>
      )}

      {fanCardsVisible && (
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none" style={{ zIndex: 1 }}>
          <p className="text-xs text-fg-secondary mb-5">拖拽或点击卡片添加到画布</p>
          <div className="flex items-end justify-center pointer-events-auto" style={{ perspective: '800px' }}>
            {suggestedCards.map((card, index) => {
              const total = suggestedCards.length
              const offset = index - (total - 1) / 2
              const fanRotation = total <= 4 ? 9 : 7
              const previewHTML = card.previewHTML || useCardStore.getState().getPreviewHTML(card.id) || ''
              const sanitizedHTML = DOMPurify.sanitize(previewHTML, {
                ALLOWED_URI_REGEXP: /^(?:(?:hepta-media|https?|mailto|tel|data):|[^a-zA-Z]|[^a-zA-Z]javascript:)/i,
                ADD_URI_SAFE_ATTR: ['type'],
              }).replace(/<img[^>]*>/gi, '')
              const isFloating = floatingCardId === card.id
              const isHovered = hoveredCardId === card.id
              const fanTransform = `rotate(${offset * fanRotation}deg) translateY(${Math.abs(offset) * 10}px)`
              const hoverTransform = `rotate(${offset * 2}deg) translateY(-8px) translateX(${offset * 6}px) scale(1.06)`

              return (
                <div
                  key={card.id}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData('application/json', JSON.stringify({
                      type: 'card',
                      cardId: card.id,
                      isNewInstance: event.altKey,
                    }))
                    event.dataTransfer.effectAllowed = 'copy'
                    setFloatingCardId(card.id)
                  }}
                  onDragEnd={() => setFloatingCardId(null)}
                  onMouseEnter={() => { if (!floatingCardId) setHoveredCardId(card.id) }}
                  onMouseLeave={() => setHoveredCardId(null)}
                  onClick={() => {
                    const instance = reactFlowInstance.current
                    if (!instance) return
                    snapshotNow()
                    const center = instance.screenToFlowPosition({
                      x: window.innerWidth / 2,
                      y: window.innerHeight / 2,
                    })
                    setNodes(currentNodes => [
                      ...currentNodes,
                      {
                        id: card.id,
                        type: 'card',
                        position: {
                          x: center.x - DEFAULT_CARD_WIDTH / 2,
                          y: center.y - DEFAULT_CARD_HEIGHT / 2,
                        },
                        data: {
                          cardId: card.id,
                          color: card.color || 'white',
                          width: DEFAULT_CARD_WIDTH,
                          height: DEFAULT_CARD_HEIGHT,
                        },
                        zIndex: 10,
                        className: 'card-node-landing',
                      },
                    ])
                  }}
                  aria-label={`将卡片「${card.title || '无标题'}」添加到画布`}
                  className={`suggested-card group flex flex-col bg-surface-card border border-line-default rounded-xl cursor-pointer overflow-hidden ${isFloating ? 'suggested-card-floating' : ''}`}
                  style={{
                    '--fan-index': index,
                    width: 130,
                    aspectRatio: '3/4',
                    marginLeft: index === 0 ? 0 : -(130 * 0.03),
                    ...(isFloating ? {} : {
                      transform: isHovered ? hoverTransform : fanTransform,
                      transformOrigin: 'bottom center',
                      zIndex: isHovered ? 999 : total - Math.abs(Math.round(offset)),
                      boxShadow: isHovered
                        ? 'var(--shadow-lg), 0 0 0 1px color-mix(in srgb, var(--brand) 18%, transparent)'
                        : 'var(--shadow-md)',
                    }),
                  } as React.CSSProperties}
                >
                  <div className="p-2.5 flex flex-col flex-1 min-h-0 overflow-hidden">
                    <div className="text-[11px] font-medium text-fg-primary truncate mb-1">{card.title || '无标题'}</div>
                    <div
                      className="min-h-0 flex-1 overflow-hidden text-[10px] leading-relaxed text-fg-secondary"
                      style={{ WebkitMaskImage: 'linear-gradient(to bottom, black 40%, transparent 100%)', maskImage: 'linear-gradient(to bottom, black 40%, transparent 100%)' }}
                      dangerouslySetInnerHTML={{ __html: sanitizedHTML || '无内容' }}
                    />
                  </div>
                  <div className={`absolute inset-0 rounded-xl transition-opacity duration-200 pointer-events-none flex items-center justify-center bg-surface-hover ${isHovered ? 'opacity-100' : 'opacity-0'}`}>
                    <span className="text-[10px] text-fg-secondary bg-surface-panel/90 px-2 py-0.5 rounded shadow-sm">拖拽或点击放置</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* 框选矩形 */}
      {isLassoMode && lassoRect && lassoRect.width > 0 && lassoRect.height > 0 && (() => {
        const rf = reactFlowInstance.current
        if (!rf) return null
        const topLeft = rf.flowToScreenPosition({ x: lassoRect.x, y: lassoRect.y })
        const bottomRight = rf.flowToScreenPosition({ x: lassoRect.x + lassoRect.width, y: lassoRect.y + lassoRect.height })
        const screenW = bottomRight.x - topLeft.x
        const screenH = bottomRight.y - topLeft.y
        return (
          <div
            style={{
              position: 'fixed',
              left: topLeft.x,
              top: topLeft.y,
              width: screenW,
              height: screenH,
              border: '2px dashed rgba(99,102,241,0.6)',
              background: 'rgba(99,102,241,0.08)',
              borderRadius: 8,
              pointerEvents: 'none',
              zIndex: 9998,
            }}
          />
        )
      })()}

      {/* Bug4: 看板视图下点击 MiniCard 唤起居中编辑弹窗 */}
      {kanbanEditDialogCardId && createPortal(
        <Suspense fallback={null}>
          <CardEditDialog
            cardId={kanbanEditDialogCardId}
            sourceRect={kanbanEditDialogSourceRect}
            onClose={closeKanbanEditDialog}
          />
        </Suspense>,
        document.body,
      )}

    </div>
    </ErrorBoundary>
  )
}
