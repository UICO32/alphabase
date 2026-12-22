import { memo, useContext, useMemo, useState, useCallback, useRef, useEffect, useSyncExternalStore } from 'react'
import { useReactFlow, type NodeProps } from '@xyflow/react'
import type { Node, OnResize } from '@xyflow/react'
import { useStore } from 'zustand'
import { useCardStore, useCard } from '../../stores/cardStore'
import { useViewStore } from '../../stores/viewStore'
import { useLibraryStore } from '../../stores/libraryStore'
import { usePanelStore } from '../../stores/panelStore'
import { getCardTextColor } from './utils/cardStyles'
import { connectionMediator } from './utils/connectionMediator'
import type { CardNodeData } from '../../types/card'
import {
  CARD_LAYOUTS,
  DEFAULT_CARD_WIDTH,
  DEFAULT_CARD_HEIGHT,
  MAX_AUTO_CARD_HEIGHT,
} from '../../types/card'
import { useIsDarkMode } from '../../hooks/useIsDarkMode'
import { useFrameInteraction } from './utils/frameInteraction'
import { useAIStore } from '../../stores/aiStore'
import { CardNodeChrome } from './card/CardNodeChrome'
import { CardContent } from './card/CardContent'
import { CollapsedContent } from './card/CollapsedContent'
import { extractCollapsedCardText } from './card/collapsedCardText'
import { AnnotationContext } from './card/annotationContext'
import { fitCollapsedCard } from './utils/cardNodeSize'
import { MiniCard } from './card/MiniCard'
import { ZoomPreview } from './card/ZoomPreview'
import { createHeightBatcher } from './heightBatcher'
import type { FrameNodeData } from './FrameNode'
import { computeLayout, type FrameLayout } from './utils/frameLayouts'
import { useCardNodeActions } from './useCardNodeActions'
import { useCardNodeEditing } from './useCardNodeEditing'
import { captureSideCaret, isBelowEditorContent } from '../../utils/caretScan'
import { useBoardStore } from '../../stores/boardStore'
import { useProjectStore } from '../../stores/projectStore'
import { embeddingStore } from '../../stores/embeddingStore'
import { emit } from '../../stores/eventBus'
import { getCardLayout, getVideoEmbedUrl, inferContentKind } from '../../utils/clipCards'
import { stackSize } from './utils/cardStack'
import { useStackCardPresentation } from './card/stackCardPresentation'
import { StackCard } from './card/StackCard'
import { AnnotationStrip } from './card/AnnotationStrip'
import { RowFace } from './card/RowFace'

type CardNodeType = Node<CardNodeData, 'card'>


function isLightText(blocks: readonly { type: string }[]) {
  return Array.isArray(blocks) && blocks.length <= 2 &&
    blocks.every(block => block.type === 'heading' || block.type === 'paragraph')
}

export const CardNode = memo(({ id, data, selected, dragging, width }: NodeProps<CardNodeType>) => {
  const isInFrame = !!data.frameId
  const stack = isInFrame ? undefined : data.stack
  const isLassoSelected = useFrameInteraction(s => s.lassoSelectedCardIds.has(data.cardId))
  const isRelatedDragTarget = useStore(
    embeddingStore,
    (state) => state.dragRelatedScores[data.cardId] !== undefined,
  )

  const [isHovered, setIsHovered] = useState(false)
  const { setNodes, setEdges, getNode, getEdges } = useReactFlow()
  const canvasActions = useContext(AnnotationContext)
  const resizingLightRef = useRef(false)
  const isDarkMode = useIsDarkMode()
  const card = useCard(data.cardId)
  const overview = useLibraryStore(s => s.isZoomPreviewVisible)
  const contentKind = card ? inferContentKind(card) : null
  const isClipVisual = contentKind === 'web' || contentKind === 'video'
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
  const thought = !stack && !isClipVisual ? data.thought : undefined
  const folded = data.collapsed === true
  const auto = thought === 'auto' && !folded
  const savedLight = useMemo(() => {
    if (!auto || !card?.content) return auto
    try { return isLightText(JSON.parse(card.content)) } catch { return false }
  }, [auto, card?.content])
  // 编辑器延迟保存，换段时直接用当前文档判断，避免等用户停笔才切换。
  const [liveLight, setLiveLight] = useState<boolean>()
  if (!isEditing && liveLight !== undefined) setLiveLight(undefined)
  const onBlockLayout = useCallback((light: boolean, hasThreeBlocks: boolean) => {
    setLiveLight(light)
    // 立即记录首次进入第三段，即使保存防抖期间又退格，也保留入库状态。
    if (hasThreeBlocks && useCardStore.getState().cards[data.cardId]?.boardOnly) {
      updateCard(data.cardId, { boardOnly: undefined })
    }
  }, [data.cardId, updateCard])
  const lightThought = auto && (isEditing ? liveLight ?? savedLight : savedLight)
  const thoughtView = folded ? 'folded' : lightThought ? 'light' : thought ? 'full' : undefined
  const compact = folded || lightThought
  const collapsedWeb = folded && (isClipVisual || (card?.viewMode === 'web' && !!card.sourceUrl))
  useEffect(() => {
    if (compact) usePanelStore.getState().clearRightPanelContent(data.cardId)
  }, [compact, data.cardId])
  const stackPresentation = useStackCardPresentation(stack?.id, id, isHovered, isEditing, dragging)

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
    const node = folded && getNode(id)
    if (!node || fitCollapsedCard(node) === node) return
    setNodes(nds => nds.map(n => n.id === id && n.data.collapsed ? fitCollapsedCard(n) : n))
  }, [folded, id, getNode, setNodes])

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
    const target = e.target as Element
    const inText = !!target.closest('[contenteditable="true"]')
    mouseDownPointRef.current = { x: e.clientX, y: e.clientY, inText }
    if (!isEditing || inText || e.button !== 0 || e.ctrlKey || e.metaKey) return

    const editor = target.closest('.card-body-text')?.querySelector<HTMLElement>('.ProseMirror')
    if (editor && captureSideCaret(editor, e.clientX, e.clientY)) {
      // 侧边距默认会使正文失焦，须留住编辑器让 click 完成光标定位。
      e.preventDefault()
    }
  }, [isEditing])

  const handleResize = useCallback<OnResize>((_event, params) => {
    if (lightThought) {
      if (!resizingLightRef.current) {
        canvasActions?.snapshotNow()
        resizingLightRef.current = true
      }
      setNodes(nds => nds.map(n => n.id === id
        ? { ...n, data: { ...n.data, lightWidth: params.width } }
        : n))
      return
    }
    if (!data.fixedHeight && useCardStore.getState().cards[data.cardId]?.autoHeight) {
      useCardStore.getState().updateCard(data.cardId, { autoHeight: false })
    }
    const latestCard = useCardStore.getState().cards[data.cardId]
    const keepFit = data.heightBeforeShrink != null && params.direction[1] === 0
    const lockedHeight = keepFit ? undefined : latestCard && isClipVisual
      ? CARD_LAYOUTS[getCardLayout(latestCard)].height
      : params.height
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
              data: { ...n.data, width: params.width, height: lockedHeight,
                heightBeforeShrink: keepFit ? n.data.heightBeforeShrink : undefined },
              width: params.width,
              height: lockedHeight,
            }
          : n,
      ),
    )
  }, [canvasActions, data.cardId, data.fixedHeight, data.heightBeforeShrink, id, isClipVisual, lightThought, setNodes])

  const handleLightResizeEnd = useCallback(() => {
    resizingLightRef.current = false
    setNodes(nds => nds.map(n => n.id === id && n.width !== n.data.width
      ? { ...n, width: (n.data as CardNodeData).width }
      : n))
  }, [id, setNodes])

  const handleToggleHeight = useCallback(() => {
    canvasActions?.snapshotNow()
    setNodes(nds => nds.map(n => {
      if (n.id !== id) return n
      const current = n.data as CardNodeData
      const height = current.heightBeforeShrink
      const heightBeforeShrink = current.heightBeforeShrink == null
        ? current.height ?? DEFAULT_CARD_HEIGHT : undefined
      return { ...n, height, data: { ...current, height, heightBeforeShrink } }
    }))
  }, [canvasActions, id, setNodes])

  const clipLayoutHeight = isClipVisual && card ? CARD_LAYOUTS[getCardLayout(card)].height : null
  useEffect(() => {
    if (stack || clipLayoutHeight == null || folded) return
    if (Math.abs((data.height ?? DEFAULT_CARD_HEIGHT) - clipLayoutHeight) <= 1) return
    setNodes((nds) => nds.map((node) =>
      node.id === id
        ? { ...node, height: clipLayoutHeight, data: { ...node.data, height: clipLayoutHeight } }
        : node,
    ))
  }, [stack, clipLayoutHeight, data.height, id, folded, setNodes])

  const dataHeightRef = useRef<number>((data.height ?? DEFAULT_CARD_HEIGHT) as number)
  dataHeightRef.current = (data.height ?? DEFAULT_CARD_HEIGHT) as number
  const handleAutoHeight = useCallback((contentHeight: number) => {
    if (!card?.autoHeight || data.heightBeforeShrink != null) return
    const target = Math.round(Math.min(MAX_AUTO_CARD_HEIGHT, Math.max(DEFAULT_CARD_HEIGHT, contentHeight + 52)))
    if (Math.abs(target - dataHeightRef.current) <= 2) return
    setNodes((nds) => nds.map((node) =>
      node.id === id && !node.data.collapsed
        ? { ...node, height: target, data: { ...node.data, height: target } }
        : node,
    ))
  }, [card?.autoHeight, data.heightBeforeShrink, id, setNodes])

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
      if (e.ctrlKey || e.metaKey || useLibraryStore.getState().isZoomPreviewVisible) return
      if (folded && (!thought || collapsedWeb)) return
      if (target.closest('.react-flow__resize-control, button')) return
      // 点击划词工具栏、图片工具栏等编辑器浮层时，不要把光标移到点击坐标——
      // 这些按钮有自己的行为，focusAtCoords 会破坏当前选区并把光标插到按钮下方。
      if (target.closest('.bn-formatting-toolbar, .bn-link-toolbar, .bn-suggestion-menu, .bn-ui-container, .image-toolbar')) return
      // 右侧正在展示某张卡片时，点击另一张卡片让面板跟随切换，而不是继续锚定在原卡。
      const panel = usePanelStore.getState()
      if (!compact && !panel.rightPanelCollapsed && panel.rightPanelActiveTab === 'card' && panel.rightPanelCard) {
        const currentMode = panel.rightPanelCard.mode
        const clickedKind = card ? inferContentKind(card) : null
        const clickedWebOnly = clickedKind === 'web' || clickedKind === 'video'
        const nextMode = clickedWebOnly
          ? 'web' as const
          : currentMode === 'web'
            ? (card?.sourceUrl ? 'web' as const : 'read' as const)
            : currentMode
        // 同一张卡片的点击仍交给下面的画布内编辑逻辑。
        if (panel.rightPanelCard.cardId !== data.cardId) {
          emit('flush-card-editors', undefined)
          panel.openRightPanelCard(data.cardId, nextMode)
          if (nextMode === 'web' && card?.sourceUrl) {
            const kind = inferContentKind(card)
            useLibraryStore.getState().setWebviewUrl(
              kind === 'video' ? getVideoEmbedUrl(card.sourceUrl) : card.sourceUrl,
              data.cardId,
            )
          } else if (nextMode !== 'web') {
            useLibraryStore.getState().setWebviewUrl(null)
          }
          return
        }
      }
      // 网页/视频卡片主体是封面与操作区，不进入正文编辑。
      if (isClipVisual) return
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
        const anchor = documentRoot && !appendParagraph
          ? captureSideCaret(documentRoot, e.clientX, e.clientY)
          : undefined
        editorRef.current?.focusAtCoords({ x: e.clientX, y: e.clientY, anchor, appendParagraph })
        return
      }
      if (card) {
        // 在预览被编辑态替换前，同步取得点击对应的文本位置。
        beginEditingAt({
          x: e.clientX,
          y: e.clientY,
          appendParagraph,
          previewElement: documentRoot ?? undefined,
        })
      }
    },
    [isConnectionTarget, isNearbyTarget, data.cardId, card, isEditing, folded, thought, collapsedWeb, compact, isClipVisual, beginEditingAt, editorRef],
  )

  const {
    handleToggleCollapse,
    handleColorChange,
    handleRemoveFromBoard,
    handleMoveToBoard,
  } = useCardNodeActions({
    cardId: data.cardId,
    nodeId: id,
    isCollapsed: folded,
    thoughtView,
    snapshotNow: canvasActions?.snapshotNow,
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

  const textColor = getCardTextColor(data.color, isDarkMode, lightThought)
  const nodeHeight = clipLayoutHeight ?? data.height ?? DEFAULT_CARD_HEIGHT
  const stackedSize = stack ? stackSize({
    id,
    data,
    position: { x: 0, y: 0 },
    measured: isEditing ? { width } : undefined,
  }) : undefined
  const isStackBack = !!stack && stack.index > 0
  const stackAutoHeight = !!stack && !isStackBack
    && (compact || isEditing || (!isClipVisual && card.viewMode !== 'web'))
  const stackAutoWidth = stackAutoHeight && !isEditing
  const fitContent = data.heightBeforeShrink != null && !folded && !isClipVisual && !stack
  const thoughtAutoHeight = compact || (!!thought && data.height == null) || fitContent
  const cardWidth = isStackBack ? 360 : stackAutoWidth || folded ? 'fit-content'
    : lightThought ? data.lightWidth ?? 'fit-content' : stackedSize?.width ?? data.width ?? DEFAULT_CARD_WIDTH
  const legacyPreview = folded && card.previewHTML && !card.previewHTML.includes('bn-block-outer')
  const collapsedSummary = collapsedWeb
    ? { title: card.title || '', body: card.excerpt || '' }
    : legacyPreview ? extractCollapsedCardText(card.content, card.previewHTML || '') : undefined

  const chrome = (
    <CardNodeChrome
      cardId={data.cardId}
      thoughtView={thoughtView}
      color={data.color}
      collapsed={folded}
      collapsedTitle={collapsedSummary?.title || ''}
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
      width={cardWidth}
      height={isStackBack ? 360 : stackAutoHeight || thoughtAutoHeight ? 'auto' : stackedSize?.height ?? nodeHeight}
      minHeight={clipLayoutHeight ?? (data.heightBeforeShrink == null && (card.autoHeight || (contentKind === 'article' && !!card.sourceUrl)) ? DEFAULT_CARD_HEIGHT : undefined)}
      maxHeight={clipLayoutHeight ?? undefined}
      resizeAxis={isClipVisual || lightThought ? 'x' : 'both'}
      resizeEnabled={!stack}
      overview={overview}
      floatingActions={isClipVisual && !folded}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseDownCapture={handleMouseDownCapture}
      onClick={handleCardClick}
      onResize={handleResize}
      onResizeEnd={lightThought ? handleLightResizeEnd : undefined}
      fitContent={fitContent}
      onToggleHeight={!isClipVisual && card.viewMode !== 'web' ? handleToggleHeight : undefined}
      onToggleCollapse={handleToggleCollapse}
      onRemoveFromBoard={handleRemoveFromBoard}
      onMoveToBoard={handleMoveToBoard}
      onColorChange={handleColorChange}
    >
      {collapsedSummary ? (
        <CollapsedContent
          body={collapsedSummary.body}
          isEmpty={!collapsedSummary.title && !collapsedSummary.body}
          textColor={textColor}
          thumbnailUrl={isClipVisual ? card.coverImage : undefined}
          thumbnailFallback={
            isClipVisual
              ? (card.siteName || card.title || '').slice(0, 1).toUpperCase() || undefined
              : undefined
          }
        />
      ) : (
        <>
          <CardContent
            isEditing={!overview && isEditing}
            isSelected={!overview && (!!selected || stackPresentation.active)}
            cardId={data.cardId}
            content={card.content}
            previewHTML={card.previewHTML}
            enforceInitialHeading={card.enforceInitialHeading}
            onChange={handleContentChange}
            onUserInput={handleUserInput}
            onBlockLayout={thought ? onBlockLayout : undefined}
            onRevealOverflow={folded ? handleToggleCollapse : undefined}
            onFocus={handleEditorFocus}
            onBlur={handleEditorBlur}
            onCanvasMount={handleCanvasMount}
            editorRef={editorRef}
            textColor={textColor}
            maxTextHeight={lightThought && !fitContent ? DEFAULT_CARD_HEIGHT : undefined}
            onNavigateToCard={handleNavigateToCard}
            onTagClick={handleTagClick}
            onAutoHeight={!stack && !folded && !data.fixedHeight && card.autoHeight && contentKind === 'article' ? handleAutoHeight : undefined}
          />
          {!compact && !isClipVisual && !(stack && (stackPresentation.active || isEditing)) && (
            <ZoomPreview
              cardId={data.cardId}
              content={card.content}
              previewHTML={card.previewHTML}
            />
          )}
        </>
      )}
    </CardNodeChrome>
  )

  if (!stack || !stackedSize) {
    return <>
      {chrome}
      {!isInFrame && data.row?.index === 0 &&
        <RowFace nodeId={id} row={data.row} color={data.color} darkMode={isDarkMode} dragging={dragging} />}
      {!isInFrame && data.detachedRowAnnotation &&
        <RowFace nodeId={id} row={{ id: 'detached:' + id, index: 0, collapsed: false, annotation: data.detachedRowAnnotation }}
          color={data.color} darkMode={isDarkMode} dragging={dragging} />}
      {!compact && !isInFrame && (selected || data.annotationText || isEditing) &&
        <AnnotationStrip nodeId={id} text={data.annotationText} dragging={dragging}
          color={data.color} darkMode={isDarkMode} editing={isEditing} overview={overview} />}
    </>
  }

  return (
    <StackCard
      nodeId={id}
      index={stack.index}
      width={stackedSize.width}
      height={stackedSize.height}
      active={stackPresentation.active}
      muted={stackPresentation.muted}
      autoHeight={stackAutoHeight}
      autoWidth={stackAutoWidth}
    >
      {chrome}
    </StackCard>
  )
})
