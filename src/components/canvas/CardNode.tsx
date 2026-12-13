import { memo, useState, useCallback, useRef, useEffect, useSyncExternalStore } from 'react'
import { useReactFlow, type NodeProps } from '@xyflow/react'
import type { Node } from '@xyflow/react'
import { useStore } from 'zustand'
import { useCardStore, useCard } from '../../stores/cardStore'
import { useViewStore } from '../../stores/viewStore'
import { useLibraryStore } from '../../stores/libraryStore'
import { getCardTextColor } from './utils/cardStyles'
import { connectionMediator } from './utils/connectionMediator'
import type { CardNodeData } from '../../types/card'
import { COLLAPSED_CARD_HEIGHT, DEFAULT_CARD_WIDTH, DEFAULT_CARD_HEIGHT } from '../../types/card'
import { useIsDarkMode } from '../../hooks/useIsDarkMode'
import { useFrameInteraction } from './utils/frameInteraction'
import { useAIStore } from '../../stores/aiStore'
import { CardNodeChrome } from './card/CardNodeChrome'
import { CardContent } from './card/CardContent'
import { CollapsedContent } from './card/CollapsedContent'
import { extractCollapsedCardText } from './card/collapsedCardText'
import { MiniCard } from './card/MiniCard'
import { ZoomPreview } from './card/ZoomPreview'
import { createHeightBatcher } from './heightBatcher'
import type { FrameNodeData } from './FrameNode'
import { computeLayout, type FrameLayout } from './utils/frameLayouts'
import { useCardNodeActions } from './useCardNodeActions'
import { useCardNodeEditing } from './useCardNodeEditing'
import { isBelowEditorContent } from '../../utils/caretScan'
import { useBoardStore } from '../../stores/boardStore'
import { useProjectStore } from '../../stores/projectStore'
import { embeddingStore } from '../../stores/embeddingStore'

type CardNodeType = Node<CardNodeData, 'card'>

const EMPTY_COLLAPSED_TEXT = { title: '', body: '' }

export const CardNode = memo(({ id, data, selected }: NodeProps<CardNodeType>) => {
  const isCollapsed = data.collapsed ?? false
  const isInFrame = !!data.frameId
  const isLassoSelected = useFrameInteraction(s => s.lassoSelectedCardIds.has(data.cardId))
  const isRelatedDragTarget = useStore(
    embeddingStore,
    (state) => state.dragRelatedScores[data.cardId] !== undefined,
  )

  const [isHovered, setIsHovered] = useState(false)
  const { setNodes, setEdges, getNode, getEdges } = useReactFlow()
  const isDarkMode = useIsDarkMode()
  const card = useCard(data.cardId)
  const updateCard = useCardStore((s) => s.updateCard)
  const hasSummaryBubble = useAIStore(s => s.streamingCardId === data.cardId && (s.isStreaming || !!s.streamingText))
  // 主题成果状态：当前画布为主题且该卡片被标记为成果
  const activeBoardId = useBoardStore((s) => s.activeBoardId)
  const isOutcome = useProjectStore((s) =>
    activeBoardId ? (s.projects[activeBoardId]?.outcomes.some((o) => o.nodeId === data.cardId) ?? false) : false
  )
  const {
    isEditing,
    editorRef,
    beginEditingAt,
    handleCanvasMount,
    handleContentChange,
    handleUserInput,
    handleEditorFocus,
    handleEditorBlur,
  } = useCardNodeEditing({
    cardId: data.cardId,
    updateCard,
    setNodes,
  })

  // 直接读取下沉到 card data 的 frameLayout，避免每次 render 调用 getNode(frameId)
  // —— useReactFlow().getNode 订阅整个 nodes store，会让所有卡片在任何节点变化时重渲染。
  // frameLayout 由 FrameNode.handleLayoutChange 维护并写入子卡 data。
  const frameLayout: FrameLayout = data.frameLayout ?? 'free'
  const showMiniCard = isInFrame && frameLayout === 'kanban' && !isEditing

  const miniCardRef = useRef<HTMLDivElement>(null)
  const measuredHeightRef = useRef<number>(0)

  useEffect(() => {
    if (!showMiniCard || !miniCardRef.current || !data.frameId) return
    const el = miniCardRef.current
    measuredHeightRef.current = data.height ?? 0
    // 看板高度抖动可能在一帧内回调多次：合并成每帧一次 store 更新，避免反复生成新的根数组。
    const heightBatcher = createHeightBatcher({
      initialHeight: measuredHeightRef.current,
      threshold: 0,
      onCommit: (measuredH) => {
        setNodes(nds => {
          const frameNode = nds.find(n => n.id === data.frameId)
          if (!frameNode) return nds
          const fd = frameNode.data as FrameNodeData
          if (fd.layout !== 'kanban') return nds

          const updated = nds.map(n =>
            n.id === data.cardId
              ? { ...n, data: { ...n.data, height: measuredH } }
              : n
          )

          const uf = updated.find(n => n.id === data.frameId)!
          const children = updated.filter(n => {
            const nd = n.data as Record<string, unknown>
            return nd.frameId === data.frameId && n.id !== data.frameId
          })
          const result = computeLayout(uf, children, 'kanban')

          return updated.map(n => {
            if (n.id === data.frameId) return n
            const pos = result.positions[n.id]
            if (pos) {
              return {
                ...n,
                position: { x: uf.position.x + pos.x, y: uf.position.y + pos.y },
                data: {
                  ...n.data,
                  localX: pos.x,
                  localY: pos.y,
                  ...(pos.width ? { width: pos.width } : {}),
                },
              }
            }
            return n
          })
        })
      },
    })
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const measuredH = Math.round(entry.contentRect.height)
        if (measuredH < 10) return
        const currentH = measuredHeightRef.current
        if (Math.abs(measuredH - currentH) <= 5) continue
        measuredHeightRef.current = measuredH
        heightBatcher.schedule(measuredH)
      }
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      heightBatcher.dispose()
    }
  }, [showMiniCard, data.frameId, data.cardId, setNodes])

  useEffect(() => {
    if (!isCollapsed || getNode(id)?.height === COLLAPSED_CARD_HEIGHT) return
    setNodes(nds => nds.map(n => n.id === id ? { ...n, height: COLLAPSED_CARD_HEIGHT } : n))
  }, [isCollapsed, id, getNode, setNodes])

  const isConnecting = useSyncExternalStore(
    connectionMediator.subscribe.bind(connectionMediator),
    connectionMediator.isConnecting.bind(connectionMediator),
  )
  const isConnectingSource = useSyncExternalStore(
    (fn) => connectionMediator.subscribeCard(data.cardId, fn),
    () => connectionMediator.isConnectingFrom(data.cardId),
  )
  const isConnectionTarget = isConnecting && !isConnectingSource
  const isNearbyTarget = useSyncExternalStore(
    (fn) => connectionMediator.subscribeCard(data.cardId, fn),
    () => connectionMediator.getNearbyTarget() === data.cardId,
  )

  const handleMouseEnter = useCallback(() => setIsHovered(true), [])
  const handleMouseLeave = useCallback(() => setIsHovered(false), [])

  // 记录按下点用于区分「拖动选区」与「普通点击」：一次文本选区手势的 mousedown
  // 落在正文里，mouseup 却经常落在正文外的卡片内边距上（往段落头部反向选时尤其容易），
  // 此时浏览器的 click 目标是内边距。若照常 focusAtCoords，刚选中的文本会被清成光标。
  const mouseDownPointRef = useRef<{ x: number; y: number; inText: boolean } | null>(null)
  const handleMouseDownCapture = useCallback((e: React.MouseEvent) => {
    mouseDownPointRef.current = {
      x: e.clientX, y: e.clientY,
      inText: !!(e.target as Element).closest('[contenteditable="true"]'),
    }
  }, [])

  const handleResize = useCallback((params: { width: number; height: number; x?: number; y?: number }) => {
    setNodes((nds) =>
      nds.map((n) =>
        n.id === id
          ? {
              ...n,
              // 拖 nw/ne/sw 角时 React Flow 会给出新 position（对角固定）；
              // 若不应用，节点会以左上角为锚点缩放（左上角不动，形状错位）
              ...(params.x !== undefined && params.y !== undefined
                ? { position: { x: params.x, y: params.y } }
                : {}),
              data: { ...n.data, width: params.width, height: params.height },
              width: params.width,
              height: params.height,
            }
          : n,
      ),
    )
  }, [id, setNodes])

  const handleNavigateToCard = useCallback((targetCardId: string) => {
    useViewStore.getState().openCardEditor(targetCardId)
  }, [])

  const handleTagClick = useCallback((tagName: string) => {
    useLibraryStore.getState().setTagFilter(tagName)
    useViewStore.getState().setViewMode('cards')
  }, [])

  const handleCardClick = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target as HTMLElement
      // 菜单通过 Portal 渲染，点击仍沿 React 树冒泡，不能重新激活刚移除的卡片。
      if (!e.currentTarget.contains(target)) {
        e.stopPropagation()
        return
      }
      if (isConnectionTarget || isNearbyTarget) {
        e.stopPropagation()
        const preview = connectionMediator.getPreviewCandidate()
        if (preview?.targetNodeId === data.cardId) {
          connectionMediator.complete(data.cardId, preview.targetHandleId)
        }
        return
      }
      // Ctrl/Cmd+点击是多选手势：交给 React Flow 只做选中，不进入卡片编辑。
      // 否则编辑态聚焦会清掉其他卡片的选中，多选和后续对齐操作无法进行。
      if (e.ctrlKey || e.metaKey) return
      if (isCollapsed) return
      if (target.closest('.react-flow__resize-control, button')) return
      // 点击划词工具栏、图片工具栏等编辑器浮层时，不要把光标移到点击坐标——
      // 这些按钮有自己的行为，focusAtCoords 会破坏当前选区并把光标插到按钮下方。
      if (target.closest('.bn-formatting-toolbar, .bn-link-toolbar, .bn-suggestion-menu, .bn-ui-container, .image-toolbar')) return
      const body = target.closest('.card-body')
      const documentRoot = body?.querySelector<HTMLElement>(isEditing ? '.ProseMirror' : '.card-preview-native')
      const appendParagraph = !!documentRoot && isBelowEditorContent(documentRoot, e.clientY)
      // 正文内的普通点击仍由原生编辑器处理。
      if (!appendParagraph && target.closest('[contenteditable="true"]')) return
      if (isEditing) {
        const down = mouseDownPointRef.current
        mouseDownPointRef.current = null
        // 短距离反拖也能形成选区。正文外的下一次普通点击仍可收起选区。
        if (down?.inText && window.getSelection()?.type === 'Range') return
        // 拖动过的点击（选区手势收尾）不重定位光标，保留用户刚做出的选区。
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return
        editorRef.current?.focusAtCoords({ x: e.clientX, y: e.clientY, appendParagraph })
        return
      }
      if (card) {
        const preview = target.closest<HTMLElement>('.card-preview-native')
        // 在 preview 被编辑态替换前，用浏览器原生命中测试同步取得文本位置。
        beginEditingAt({
          x: e.clientX,
          y: e.clientY,
          appendParagraph,
          previewElement: preview ?? undefined,
        })
      }
    },
    [isConnectionTarget, isNearbyTarget, data.cardId, card, isEditing, isCollapsed, beginEditingAt, editorRef],
  )

  const {
    handleToggleCollapse,
    handleColorChange,
    handleRemoveFromBoard,
    handleMoveToBoard,
  } = useCardNodeActions({
    cardId: data.cardId,
    isCollapsed,
    updateCard,
    setNodes,
    setEdges,
    getNode,
    getEdges,
  })

  // SummaryButton/SummaryBubble 通过 zustand selector 直接读 cardStore，
  // 不需要全局缓存。之前残留的 __cardDataCache 全局对象已废弃。

  if (!card) {
    return (
      <div
        className="rounded-xl border-2 border-dashed border-line-default flex items-center justify-center"
        style={{
          width: (data.width ?? DEFAULT_CARD_WIDTH) as number,
          height: (data.height ?? DEFAULT_CARD_HEIGHT) as number,
        }}
      >
        <span className="text-fg-tertiary text-sm">Card not found</span>
      </div>
    )
  }

  if (showMiniCard) {
    return (
      <div ref={miniCardRef} style={{ width: '100%', height: 'auto' }}>
        <MiniCard
          cardId={data.cardId}
          width={data.width}
          height={undefined}
        />
      </div>
    )
  }

  const textColor = getCardTextColor(data.color, isDarkMode)
  const nodeHeight = isCollapsed ? COLLAPSED_CARD_HEIGHT : (data.height ?? DEFAULT_CARD_HEIGHT) as number
  // 折叠态才需要正文摘要：展开的卡片不需要 previewHTML 渲染和整段 content 解析，
  // 编辑时每次落盘提交都会重渲染本节点，这里省掉的是随正文规模线性增长的开销。
  const collapsedText = isCollapsed
    ? extractCollapsedCardText(
        card.content,
        card.previewHTML || useCardStore.getState().getPreviewHTML(data.cardId) || '',
      )
    : EMPTY_COLLAPSED_TEXT

  return (
    <CardNodeChrome
      cardId={data.cardId}
      color={data.color}
      collapsed={isCollapsed}
      collapsedTitle={isCollapsed ? collapsedText.title : ''}
      selected={!!selected}
      editing={isEditing}
      hovered={isHovered}
      hasSummaryBubble={hasSummaryBubble}
      connecting={isConnecting}
      connectingSource={isConnectingSource}
      connectionTarget={isConnectionTarget}
      nearbyTarget={isNearbyTarget}
      lassoSelected={isLassoSelected}
      darkMode={isDarkMode}
      isOutcome={isOutcome}
      relatedDragTarget={isRelatedDragTarget}
      width={(data.width ?? DEFAULT_CARD_WIDTH) as number}
      height={nodeHeight}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseDownCapture={handleMouseDownCapture}
      onClick={handleCardClick}
      onResize={handleResize}
      onToggleCollapse={handleToggleCollapse}
      onRemoveFromBoard={handleRemoveFromBoard}
      onMoveToBoard={handleMoveToBoard}
      onColorChange={handleColorChange}
    >
      {isCollapsed ? (
        <CollapsedContent
          body={collapsedText.body}
          isEmpty={!collapsedText.title && !collapsedText.body}
          textColor={textColor}
        />
      ) : (
        <>
          <CardContent
            isEditing={isEditing}
            isSelected={!!selected}
            cardId={data.cardId}
            content={card.content}
            previewHTML={card.previewHTML}
            enforceInitialHeading={card.enforceInitialHeading}
            onChange={handleContentChange}
            onUserInput={handleUserInput}
            onFocus={handleEditorFocus}
            onBlur={handleEditorBlur}
            onCanvasMount={handleCanvasMount}
            editorRef={editorRef}
            textColor={textColor}
            onNavigateToCard={handleNavigateToCard}
            onTagClick={handleTagClick}
          />
          <ZoomPreview
            cardId={data.cardId}
            content={card.content}
            previewHTML={card.previewHTML}
          />
        </>
      )}
    </CardNodeChrome>
  )
})
