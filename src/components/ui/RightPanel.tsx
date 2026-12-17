import { useCallback, useEffect, useRef, Suspense, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { useViewStore } from '../../stores/viewStore'
import { SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN, usePanelStore, type RightPanelCardMode } from '../../stores/panelStore'
import { useLibraryStore } from '../../stores/libraryStore'
import { useCardStore, useCard } from '../../stores/cardStore'
import { emit } from '../../stores/eventBus'
import { useIsDarkMode } from '../../hooks/useIsDarkMode'
import { CollapseButton } from './SharedUI'
import { GalleryVerticalEnd, FileText, ArrowLeftToLine, Globe, Loader2, Pencil } from 'lucide-react'
import { WebviewPanel } from './WebviewPanel'
import { CardEditorEntry } from '../editor/CardEditorEntry'
import type { BlockNoteEditorHandle } from '../editor/BlockNoteEditor'
import { LazyCardLibraryView } from './lazyCardLibraryView'
import { CardLibrarySkeleton } from './CardLibrarySkeleton'
import { ResponsiveSidePanel } from './ResponsiveSidePanel'
import type { WorkspaceLayoutMode } from '../../hooks/workspaceLayout'
import { useClipTaskStore } from '../../stores/clipTaskStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { convertWebCardToArticle } from '../../services/clipCardService'
import { getHostname, getVideoEmbedUrl, inferContentKind } from '../../utils/clipCards'


interface RightPanelProps {
  integratedSurface?: boolean
  mode?: WorkspaceLayoutMode
  open?: boolean
  onOpen?: () => void
  onClose?: () => void
  onOpenSettings?: () => void
}

interface BeginRightPanelResizeOptions {
  startX: number
  startWidth: number
  panel: HTMLElement
  onWidthChange: (width: number) => void
  onEnd?: () => void
}

const RESIZING_CHROME_SELECTOR = [
  '.workspace-chrome-strip',
  '.workspace-chrome-corner',
  '.workspace-canvas-aperture',
].join(', ')

const clampRightPanelWidth = (width: number) => Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, width))

export function beginRightPanelResize({ startX, startWidth, panel, onWidthChange, onEnd }: BeginRightPanelResizeOptions) {
  let active = true
  let frameId: number | null = null
  let latestWidth = startWidth
  const chromeSurface = document.querySelector<HTMLElement>('.workspace-chrome-surface')
  const panelContent = panel.querySelector<HTMLElement>('[data-right-panel-content]')
  const initialChromeRight = chromeSurface
    ? Number.parseFloat(getComputedStyle(chromeSurface).getPropertyValue('--workspace-chrome-right'))
    : Number.NaN
  const transitionElements = [panel, ...Array.from(document.querySelectorAll<HTMLElement>(RESIZING_CHROME_SELECTOR))]
  const previousTransitions = transitionElements.map((element) => element.style.transition)

  document.documentElement.dataset.rightPanelResizing = 'true'
  panel.dataset.rightPanelResizing = 'true'
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  transitionElements.forEach((element) => { element.style.transition = 'none' })
  if (panelContent) {
    panelContent.style.width = `${startWidth}px`
    panelContent.style.marginLeft = 'auto'
    panelContent.style.contain = 'layout paint'
  }

  const previewWidth = () => {
    frameId = null
    if (!active) return
    panel.style.width = `${latestWidth}px`
    if (chromeSurface && Number.isFinite(initialChromeRight)) {
      chromeSurface.style.setProperty(
        '--workspace-chrome-right',
        `${initialChromeRight + latestWidth - startWidth}px`,
      )
    }
  }

  const onMove = (event: PointerEvent) => {
    if (!active) return
    latestWidth = clampRightPanelWidth(startWidth + startX - event.clientX)
    if (frameId === null) frameId = requestAnimationFrame(previewWidth)
  }

  const finish = () => {
    if (!active) return
    if (frameId !== null) {
      cancelAnimationFrame(frameId)
      frameId = null
      previewWidth()
    }
    active = false
    onWidthChange(latestWidth)
    document.removeEventListener('pointermove', onMove)
    document.removeEventListener('pointerup', finish)
    document.removeEventListener('pointercancel', finish)
    transitionElements.forEach((element, index) => { element.style.transition = previousTransitions[index] })
    if (panelContent) {
      panelContent.style.width = ''
      panelContent.style.marginLeft = ''
      panelContent.style.contain = ''
    }
    delete document.documentElement.dataset.rightPanelResizing
    delete panel.dataset.rightPanelResizing
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    onEnd?.()
  }

  document.addEventListener('pointermove', onMove)
  document.addEventListener('pointerup', finish)
  document.addEventListener('pointercancel', finish)
  return finish
}

export function RightPanel({ integratedSurface = false, mode = 'wide', open, onOpen, onClose, onOpenSettings }: RightPanelProps) {
  const rightPanelCollapsed = usePanelStore(s => s.rightPanelCollapsed)
  const setRightPanelCollapsed = usePanelStore(s => s.setRightPanelCollapsed)
  const rightPanelActiveTab = usePanelStore(s => s.rightPanelActiveTab)
  const setRightPanelActiveTab = usePanelStore(s => s.setRightPanelActiveTab)
  const rightPanelCard = usePanelStore(s => s.rightPanelCard)
  const rightPanelWidth = usePanelStore(s => s.rightPanelWidth)
  const setRightPanelWidth = usePanelStore(s => s.setRightPanelWidth)
  const viewMode = useViewStore(s => s.viewMode)
  const webviewUrl = useLibraryStore(s => s.webviewUrl)
  const webviewSourceCardId = useLibraryStore(s => s.webviewSourceCardId)
  const setWebviewUrl = useLibraryStore(s => s.setWebviewUrl)
  const cardId = rightPanelCard?.cardId
  const card = useCard(cardId ?? '')
  const panelOpen = open ?? !rightPanelCollapsed
  const openPanel = onOpen ?? (() => setRightPanelCollapsed(false))
  const closePanel = onClose ?? (() => setRightPanelCollapsed(true))

  const isDragging = useRef(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const expandButtonRef = useRef<HTMLButtonElement>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => () => resizeCleanupRef.current?.(), [])

  useEffect(() => {
    if (cardId && (!card || card.deletedAt != null)) {
      usePanelStore.getState().clearRightPanelContent(cardId)
    }
  }, [cardId, card])

  const handleResizeStart = useCallback((e: React.PointerEvent) => {
    e.preventDefault()
    if (mode === 'narrow' || !panelRef.current) return
    resizeCleanupRef.current?.()
    isDragging.current = true
    resizeCleanupRef.current = beginRightPanelResize({
      startX: e.clientX,
      startWidth: rightPanelWidth,
      panel: panelRef.current,
      onWidthChange: setRightPanelWidth,
      onEnd: () => {
        isDragging.current = false
        resizeCleanupRef.current = null
      },
    })
  }, [mode, rightPanelWidth, setRightPanelWidth])

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.stopPropagation()
  }, [])

  if (viewMode !== 'board') return null

  const activeTab = rightPanelActiveTab === 'card' && rightPanelCard ? 'card' : 'library'
  const tabCount = 1 + Number(!!rightPanelCard)
  const activeTabIndex = activeTab === 'card' ? 1 : 0
  const tabWidth = tabCount === 2 ? 'w-[68px] px-1' : 'w-[84px]'
  const cardWebviewUrl = webviewSourceCardId === cardId ? webviewUrl : null

  return (
    <>
      <ResponsiveSidePanel
        side="right"
        mode={mode}
        open={panelOpen}
        width={rightPanelWidth}
        label="右侧工作区面板"
        triggerRef={expandButtonRef}
        panelRef={panelRef}
        className={`flex flex-col ${integratedSurface ? 'workspace-integrated-panel' : 'glass-panel-large'}`}
        style={{ transition: isDragging.current ? 'none' : 'transform 0.2s cubic-bezier(0.4, 0, 0.2, 1)' }}
        onOpenChange={(nextOpen) => nextOpen ? openPanel() : closePanel()}
        onWheel={handleWheel}
      >
        {mode !== 'narrow' && <div
          className="right-panel-resize-handle absolute -left-2 top-0 bottom-0 z-30 w-4 cursor-col-resize"
          onPointerDown={handleResizeStart}
          role="separator"
          aria-orientation="vertical"
          aria-label="调整右侧面板宽度"
        />}

      <div data-right-panel-content className="flex h-full flex-col overflow-hidden rounded-[inherit]">
      <div className="flex items-center justify-between px-3 py-2.5 transition-theme">
	        <div
	          className="segmented"
              role="tablist"
              aria-label="右侧面板内容"
	          style={{
	            '--active-index': activeTabIndex,
	            '--seg-count': tabCount,
	          } as React.CSSProperties}
	        >
	          <button
	            onClick={() => setRightPanelActiveTab('library')}
                role="tab"
                aria-selected={activeTab === 'library'}
	            className={`segmented-item ${tabWidth} justify-center whitespace-nowrap ${activeTab === 'library' ? 'segmented-item-active' : ''}`}
	          >
	            <GalleryVerticalEnd size={14} />
	            卡片库
	          </button>
	          {rightPanelCard && (
	            <button
	              onClick={() => setRightPanelActiveTab('card')}
	              role="tab"
	              aria-selected={activeTab === 'card'}
	              className={`segmented-item ${tabWidth} justify-center whitespace-nowrap ${activeTab === 'card' ? 'segmented-item-active' : ''}`}
	            >
	              <FileText size={14} />
	              卡片
	            </button>
	          )}
	        </div>
        <CollapseButton direction="right" onClick={closePanel} />
	      </div>

      <div className="flex-1 overflow-y-auto">
        {activeTab === 'library' ? (
          panelOpen && (
            <Suspense fallback={<CardLibrarySkeleton compact />}>
              <LazyCardLibraryView onOpenSettings={onOpenSettings} compact />
            </Suspense>
          )
        ) : panelOpen && rightPanelCard && (
          <div className="h-full">
            <ClipCardPanel
              key={rightPanelCard.cardId}
              cardId={rightPanelCard.cardId}
              mode={rightPanelCard.mode}
              webviewUrl={cardWebviewUrl}
              setWebviewUrl={setWebviewUrl}
            />
          </div>
        )}
      </div>
      </div>
    </ResponsiveSidePanel>

    {!panelOpen && (
      <button
        ref={expandButtonRef}
        onClick={openPanel}
        aria-label="打开右侧面板"
        className="action-icon-btn workspace-panel-expand-button fixed top-9 right-3 z-50 rounded-lg"
      >
        <ArrowLeftToLine size={16} />
      </button>
    )}
    </>
  )
}

function ClipCardPanel({ cardId, mode, webviewUrl, setWebviewUrl }: {
  cardId: string
  mode: RightPanelCardMode
  webviewUrl: string | null
  setWebviewUrl: (url: string | null, cardId?: string | null) => void
}) {
  const card = useCardStore(s => s.cards[cardId])
  const updateCard = useCardStore(s => s.updateCard)
  const converting = useClipTaskStore(s => !!s.converting[cardId])
  const readerFontSize = useLibraryStore(s => s.readerFontSize)
  const readerLineHeight = useLibraryStore(s => s.readerLineHeight)
  const isDarkMode = useIsDarkMode()
  const editorRef = useRef<BlockNoteEditorHandle>(null)
  const contentKind = card ? inferContentKind(card) : null
  const workspacePath = useWorkspaceStore(s => s.currentWorkspace?.path)
  const isWebOnly = contentKind === 'web' || contentKind === 'video'
  const sourceUrl = card?.sourceUrl
  const effectiveMode: RightPanelCardMode = isWebOnly
    ? 'web'
    : mode === 'web' && !sourceUrl
      ? 'read'
      : mode
  const editable = effectiveMode === 'edit'

  const handleChange = useCallback((content: string) => {
    updateCard(cardId, { content })
  }, [cardId, updateCard])

  const flushCanvasEditor = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target
    if (!editable || event.button !== 0 || !(target instanceof Element) || !target.closest('.ProseMirror')) return
    if (useViewStore.getState().canvasEditingCardId !== cardId) return

    // 画布与侧栏交接时先同步正文，让浏览器在最新内容中定位光标。
    flushSync(() => emit('flush-card-editors', undefined))
    if (!target.isConnected) {
      event.preventDefault()
      event.stopPropagation()
      editorRef.current?.focusAtCoords({ x: event.clientX, y: event.clientY })
    }
  }, [cardId, editable])

  const changeMode = (nextMode: RightPanelCardMode) => {
    emit('flush-card-editors', undefined)
    usePanelStore.getState().setRightPanelCardMode(nextMode)
    if (nextMode === 'web' && sourceUrl) {
      setWebviewUrl(
        contentKind === 'video' ? getVideoEmbedUrl(sourceUrl) : sourceUrl,
        cardId,
      )
    } else {
      setWebviewUrl(null)
    }
  }

  if (!card) {
    return (
      <div className="flex flex-col items-center justify-center h-full animate-fadeIn text-fg-secondary">
        <p className="text-sm">卡片不存在或已被删除</p>
      </div>
    )
  }

  const webviewTarget = webviewUrl
    || (sourceUrl ? (contentKind === 'video' ? getVideoEmbedUrl(sourceUrl) : sourceUrl) : null)
  const showTextModes = !isWebOnly
  const showWebMode = showTextModes && !!sourceUrl
  const modeButtonClass = (active: boolean) =>
    `segmented-item flex items-center gap-1 px-2.5 text-[11px] cursor-pointer ${active ? 'segmented-item-active' : ''}`
  const hasHeader = showTextModes || contentKind === 'web'

  return (
    <div className="flex flex-col h-full">
      {hasHeader && (
        <div className="flex flex-col gap-2.5 border-b border-line-default px-4 py-3">
          {showTextModes && (
            <div className="flex items-center justify-between gap-2">
              <div className="segmented" role="tablist" aria-label="卡片视图">
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveMode === 'read'}
                  onClick={() => changeMode('read')}
                  className={modeButtonClass(effectiveMode === 'read')}
                >
                  <FileText size={11} />
                  阅读
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveMode === 'edit'}
                  onClick={() => changeMode('edit')}
                  className={modeButtonClass(effectiveMode === 'edit')}
                >
                  <Pencil size={11} />
                  编辑
                </button>
                {showWebMode && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveMode === 'web'}
                    onClick={() => changeMode('web')}
                    className={modeButtonClass(effectiveMode === 'web')}
                  >
                    <Globe size={11} />
                    网页
                  </button>
                )}
              </div>
            </div>
          )}
          {contentKind === 'web' && (
            <>
              <div className="flex items-center gap-2 text-xs text-fg-secondary">
                <Globe size={12} className="shrink-0" />
                <span className="min-w-0 truncate">{card.siteName || getHostname(sourceUrl || '')}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={converting}
                  onClick={() => { void convertWebCardToArticle(cardId, workspacePath) }}
                  className="flex items-center justify-center gap-1 rounded-md border border-line-default px-2 py-1.5 text-[11px] text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary disabled:opacity-50"
                >
                  {converting && <Loader2 size={11} className="animate-spin" />}
                  {converting ? '抽取文章中…' : '转为文章'}
                </button>
                <button
                  type="button"
                  onClick={() => updateCard(cardId, { embedded: !card.embedded })}
                  className="flex items-center justify-center rounded-md border border-line-default px-2 py-1.5 text-[11px] text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary"
                >
                  {card.embedded ? '退出嵌入' : '嵌入网页'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <div
        className={`right-panel-reader flex-1 ${effectiveMode === 'web' ? 'overflow-hidden p-0' : 'overflow-auto px-5 py-5'}`}
        style={{
          '--editor-font-size': `${readerFontSize}px`,
          '--editor-line-height': String(readerLineHeight),
        } as CSSProperties}
        onPointerDownCapture={flushCanvasEditor}
      >
        {effectiveMode === 'web' && webviewTarget ? (
          <WebviewPanel url={webviewTarget} embedded />
        ) : (
          <CardEditorEntry
            key={`${cardId}-${editable ? 'edit' : 'read'}`}
            entryKey={cardId}
            cardId={cardId}
            editorRef={editorRef}
            content={card.content}
            previewHTML={card.previewHTML}
            onChange={handleChange}
            editable={editable}
            theme={isDarkMode ? 'dark' : 'light'}
          />
        )}
      </div>
    </div>
  )
}
