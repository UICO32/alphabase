import { useLayoutEffect, useState, useMemo, useEffect, useRef, useCallback, memo } from 'react'
import { createPortal } from 'react-dom'
import { useFloating, useClick, useDismiss, useInteractions, autoUpdate, offset, flip, shift, FloatingPortal } from '@floating-ui/react'
import { squareRowTop, useLibraryGrid, useLibraryMasonry } from './cardLibraryGrid'
import { libraryPage, libraryTile, libraryTitle, libraryMeta } from './libraryStyles'
import { orderedCards, filterCardsByTags } from './cardLibraryIndex'
import { useCardStore } from '../../stores/cardStore'
import { useBoardStore } from '../../stores/boardStore'
import { useCanvasPresenceStore } from '../../stores/canvasPresenceStore'
import { useLibraryStore, type SortBy, type SearchMode } from '../../stores/libraryStore'
import { useViewStore } from '../../stores/viewStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { useEmbeddingStore, type SearchResult } from '../../stores/embeddingStore'
import { keywordHit, useContentIndex } from '../../stores/contentIndex'
import { LazyImageOcrDialog } from './LazyImageOcrDialog'
import { useTagStore } from '../../stores/tagStore'
import { useAutoTagStore } from '../../stores/autoTagStore'
import { EmptyState } from './SharedUI'
import { CardEditDialog } from './CardEditDialog'
import { useCardLibraryAutoTags } from './useCardLibraryAutoTags'
import { buildCardPreviewSemantics } from './cardPreview/previewSemantics'
import { NativeCardPreview } from '../editor/NativeCardPreview'
import { emit } from '../../stores/eventBus'
import { GalleryVerticalEnd, Loader2, ChevronDown, X, LayoutGrid, LayoutDashboard, FilePenLine, Globe, CirclePlay, Image, FileText, Paperclip, Menu, Check, Search, ScanSearch, History, CalendarDays, ArrowDownAZ, SquareCheck, Tags } from 'lucide-react'
import type { GlobalCard } from '../../stores/cardStore'
import { resolveMediaUrlForDisplay } from '../../media/resolveMediaUrl'
import { LibraryCapture } from './LibraryCapture'
import { LibraryReference, LibraryDetail } from './LibraryReferences'
import { getAssetKind } from './libraryAssets'
import { useLibrarySelection } from './useLibrarySelection'
import { LibraryTags } from './LibraryTags'
import './cardLibraryControls.css'

const views = [
  { id: 'grid', name: '网格视图', Icon: LayoutGrid },
  { id: 'masonry', name: '瀑布流视图', Icon: LayoutDashboard },
] as const

interface CardLibraryViewProps {
  onOpenSettings?: () => void
  compact?: boolean
}

// 卡片库由整张卡响应点击和拖动，正文内的链接、复选框不单独接收焦点。
function makePreviewInert(element: HTMLDivElement | null) {
  if (element) element.inert = true
}

const menuPosition = {
  strategy: 'fixed' as const,
  placement: 'bottom-start' as const,
  whileElementsMounted: autoUpdate,
  middleware: [offset(4), flip(), shift({ padding: 8 })],
}
let hasStartedInitialCardReveal = false

type OrdinarySortBy = Exclude<SortBy, 'related'>

const SORT_OPTIONS = [
  { value: 'updatedAt', label: '最近修改', Icon: History },
  { value: 'createdAt', label: '创建时间', Icon: CalendarDays },
  { value: 'title', label: '标题', Icon: ArrowDownAZ },
] satisfies { value: OrdinarySortBy; label: string; Icon: typeof History }[]

function extractImages(html: string): string[] {
  if (!/<img\b/i.test(html)) return []
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')
    const imgs = doc.querySelectorAll('img')
    return Array.from(imgs).map((img) => img.src).filter(Boolean)
  } catch {
    return []
  }
}

function stripImages(html: string): string {
  return html.replace(/<img[^>]*>/gi, '')
}

function formatRelativeTime(timestamp?: number): string {
  if (!timestamp) return ''
  const diff = Date.now() - timestamp
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes}分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}天前`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}个月前`
  return `${Math.floor(months / 12)}年前`
}

const CardItem = memo(function CardItem({
  masonry,
  compact,
  card,
  score,
  match,
  autoTags,
  isOnCanvas,
  onDragStart,
  onClick,
  onMatchClick,
  onIgnoreAutoTag,
  selected, selecting, onSelect, onOpen, onRelated,
}: {
  masonry: boolean
  compact: boolean
  card: GlobalCard
  selected: boolean
  selecting: boolean
  onSelect: (id: string, range: boolean) => void
  onOpen: (id: string, focusId?: string) => void
  onRelated: (id: string) => void
  score: number | undefined
  match?: NonNullable<SearchResult['matches']>[number]
  autoTags?: string[]
  isOnCanvas: boolean
  onDragStart: (e: React.DragEvent, cardId: string) => void
  onClick: (e: React.MouseEvent, cardId: string, isOnCanvas: boolean) => void
  onMatchClick: (e: React.MouseEvent<HTMLButtonElement>, cardId: string, blockId: string) => void
  onIgnoreAutoTag: (cardId: string, tag: string) => void
}) {
  const previewHTML = card.previewHTML || useCardStore.getState().getPreviewHTML(card.id) || ''
  const [failedImages, setFailedImages] = useState<Set<number>>(new Set())
  const preview = useMemo(
    () => buildCardPreviewSemantics({
      content: card.content,
      title: card.title,
      previewHTML,
    }),
    [card.content, card.title, previewHTML],
  )
  const images = useMemo(() => extractImages(preview.bodyHTML), [preview.bodyHTML])
  const textHTML = useMemo(() => stripImages(preview.bodyHTML), [preview.bodyHTML])
  const relativeTime = formatRelativeTime(card.updatedAt ?? card.createdAt)
  const visibleImages = images.slice(0, 3).map((src, index) => ({ src, index }))
    .filter(({ index }) => !failedImages.has(index))
  const kind = getAssetKind(card)
  const Icon = kind ? { image: Image, file: Paperclip, pdf: FileText, video: CirclePlay, web: Globe }[kind] : FilePenLine
  const path = useWorkspaceStore(s => s.currentWorkspace?.path)
  const cover = card.coverImage || (kind === 'image' ? card.assetUrl : undefined)
  const image = kind === 'image' && cover && !failedImages.has(-1)
  const title = card.title || preview.title || card.sourceUrl
  const onTag = useLibraryStore(s => s.toggleTagFilter)
  const reveal = 'transition-opacity duration-200 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'

  return (
    <div
      data-on-canvas={isOnCanvas ? 'true' : 'false'}
      aria-disabled={isOnCanvas && !match}
      draggable={!isOnCanvas}
      title={isOnCanvas ? '已置入画布，点击定位' : undefined}
      onDragStart={(e) => {
        if (isOnCanvas) return
        onDragStart(e, card.id)
        document.documentElement.dataset.cardLibraryDragging = 'true'
        // 先 clone 再加虚线类，避免 ghost 复制到虚线样式
        const rect = e.currentTarget.getBoundingClientRect()
        const ghost = e.currentTarget.cloneNode(true) as HTMLElement
        // wrapper 提供阴影空间
        const PAD = 32
        const wrapper = document.createElement('div')
        wrapper.style.position = 'fixed'
        wrapper.style.left = `${rect.left - PAD}px`
        wrapper.style.top = `${rect.top - PAD}px`
        wrapper.style.width = `${rect.width + PAD * 2}px`
        wrapper.style.height = `${rect.height + PAD * 2}px`
        wrapper.style.padding = `${PAD}px`
        wrapper.style.margin = '0'
        wrapper.style.boxSizing = 'border-box'
        wrapper.style.pointerEvents = 'none'
        wrapper.style.background = 'transparent'
        // ghost 本体：实色、overflow visible、transition none
        ghost.style.position = 'relative'
        ghost.style.left = '0'
        ghost.style.top = '0'
        ghost.style.width = `${rect.width}px`
        ghost.style.height = `${rect.height}px`
        ghost.style.margin = '0'
        ghost.style.transform = 'none'
        ghost.style.transition = 'none'
        ghost.style.opacity = '1'
        ghost.style.borderStyle = 'solid'
        ghost.style.overflow = 'visible'
        ghost.style.boxShadow = '0 24px 60px rgba(0,0,0,0.08)'
        ghost.style.pointerEvents = 'none'
        wrapper.appendChild(ghost)
        document.body.appendChild(wrapper)
        const offsetX = Math.min(Math.max(e.clientX - rect.left, 0), rect.width) + PAD
        const offsetY = Math.min(Math.max(e.clientY - rect.top, 0), rect.height) + PAD
        e.dataTransfer.setDragImage(wrapper, offsetX, offsetY)
        requestAnimationFrame(() => document.body.removeChild(wrapper))
        // clone 完成后再让源卡片显示为虚线占位框
        ;(e.currentTarget as HTMLElement).classList.add('card-item-floating')
      }}
      onDragEnd={(e) => {
        if (isOnCanvas) return
        delete document.documentElement.dataset.cardLibraryDragging
        const el = e.currentTarget as HTMLElement
        el.classList.remove('card-item-floating')
        el.classList.add('card-item-returning')
        el.addEventListener('animationend', () => el.classList.remove('card-item-returning'), { once: true })
      }}
      data-library-id={card.id}
      tabIndex={0}
      onKeyDown={event => {
        if (event.target === event.currentTarget && event.key === 'Enter') {
          event.stopPropagation()
          event.currentTarget.click()
        }
      }}
      onClick={event => onClick(event, card.id, isOnCanvas)}
      className={`${libraryTile} flex flex-col overflow-hidden ${selected ? 'ring-2 ring-inset ring-accent-blue !border-accent-blue' : ''} ${image ? '!p-0' : compact ? '!p-2.5' : ''} ${
        isOnCanvas
          ? 'cursor-default opacity-[0.48] grayscale-[0.55] hover:border-line-default'
          : 'library-hover-card hover:border-line-hover active:cursor-grabbing'
      }`}
      style={masonry ? { minHeight: 96 } : { aspectRatio: '1/1' }}
    >
      {image && (
        <img src={resolveMediaUrlForDisplay(cover, path ?? null)} alt={title ?? ''}
          className={masonry ? 'max-h-[440px] min-h-32 w-full object-cover' : 'absolute inset-0 size-full object-cover'}
          onError={() => setFailedImages(prev => new Set(prev).add(-1))} />
      )}
      <div className={`flex shrink-0 items-center gap-1.5 text-[11px] ${image ? 'absolute inset-x-0 top-0 bg-gradient-to-b from-black/55 to-transparent p-3 pb-6 text-white ' + (selecting ? '' : reveal) : 'mb-2 ' + libraryMeta}`}>
        <Icon size={14} className="shrink-0" />
        <span className="truncate">{relativeTime}</span>
        {score !== undefined && <span>{(score * 100).toFixed(0)}%</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button type="button" className={reveal} title="寻找相似卡片" aria-label="寻找相似卡片"
            onClick={e => { e.stopPropagation(); onRelated(card.id) }}><ScanSearch size={15} /></button>
          {selecting && !compact && <input type="checkbox" aria-label="选择卡片" className="size-4 cursor-pointer accent-current"
            checked={selected} readOnly onClick={e => { e.stopPropagation(); onSelect(card.id, e.shiftKey) }} />}
        </div>
      </div>
      {!image && <>
      {kind && cover && !failedImages.has(-1) && (
        <img src={resolveMediaUrlForDisplay(cover, path ?? null)} alt="" loading="lazy"
          className="mb-2 min-h-0 max-h-40 w-full rounded-md object-cover"
          onError={() => setFailedImages(prev => new Set(prev).add(-1))} />
      )}
      {(kind ? title : preview.title) && (
        <span className={`${libraryTitle} mb-1 shrink-0 break-words ${masonry ? 'line-clamp-2' : 'truncate'}`}>{kind ? title : preview.title}</span>
      )}
      {kind && (card.siteName || card.sourceUrl) && <span className={`${libraryMeta} truncate`}>{card.siteName || card.sourceUrl}</span>}
      {match && (
        <button
          type="button"
          title={match.blockId.startsWith('ocr:') ? '查看图片文字' : '定位正文'}
          aria-label={`${match.blockId.startsWith('ocr:') ? '查看图片文字' : '定位正文'}：${match.text}`}
          className="mb-2 flex shrink-0 items-baseline gap-1.5 rounded border-l-2 border-accent-blue/50 bg-surface-panel/60 px-1.5 py-1 text-left text-[11px] text-fg-secondary hover:text-fg-primary"
          onClick={event => onMatchClick(event, card.id, match.blockId)}
        >
          <span className="shrink-0">{match.blockId.startsWith('ocr:') ? '图片文字' : '正文'}</span>
          <span className="min-w-0 line-clamp-2 break-words">{match.text}</span>
        </button>
      )}

      <div
        ref={makePreviewInert}
        className={`card-body-text min-h-0 overflow-hidden break-words text-fg-primary ${masonry ? 'max-h-[200px]' : 'flex-1'}`}
        style={{
          fontSize: 'var(--content-font-size, 14px)',
          lineHeight: 'var(--content-line-height, 1.6)',
          ...(!masonry && {
            WebkitMaskImage: 'linear-gradient(to bottom, black 50%, transparent 100%)',
            maskImage: 'linear-gradient(to bottom, black 50%, transparent 100%)',
          }),
        }}
      >
        {kind ? card.excerpt : textHTML ? <NativeCardPreview sanitizedHTML={textHTML} /> : !visibleImages.length && !preview.title && '无内容'}
      </div>

      {/* Images — horizontal row, spread across width */}
      {!kind && visibleImages.length > 0 && (
        <div className="mt-2 grid shrink-0 grid-flow-col auto-cols-fr gap-1">
          {visibleImages.map(({ src, index }) => (
            <img
              key={index}
              src={src}
              alt=""
              width={200}
              height={200}
              loading="lazy"
              className="h-auto w-full rounded-md object-cover"
              onError={() => setFailedImages(prev => new Set(prev).add(index))}
              style={{
                maxHeight: masonry ? 170 : compact ? 52 : 88,
                aspectRatio: visibleImages.length === 1 ? '16/10' : '1/1',
              }}
            />
          ))}
        </div>
      )}

      {card.referenceId && <LibraryReference card={card} onOpen={onOpen} />}
      </>}
      {Boolean(card.tags?.length || autoTags?.length) && <div className={`flex shrink-0 items-center gap-1 text-[11px] ${image ? 'absolute inset-x-0 bottom-0 p-2 text-white' : 'mt-2 text-fg-tertiary'}`}>
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {card.tags?.map(tag => (
            <button type="button" key={tag} className={`max-w-32 shrink-0 truncate rounded px-1.5 py-0.5 ${image ? 'bg-black/35' : 'bg-surface-panel text-fg-secondary'}`}
              onClick={e => { e.stopPropagation(); onTag(tag) }}>#{tag}</button>
          ))}
          {autoTags?.map(tag => (
            <button
              key={tag}
              type="button"
              className={`flex max-w-28 shrink-0 items-center gap-1 rounded border border-dashed border-line-default px-1 ${image ? 'bg-black/40' : 'hover:text-fg-primary'}`}
              title={`忽略自动标签 #${tag}`}
              aria-label={`忽略自动标签 #${tag}`}
              onClick={event => {
                event.stopPropagation()
                onIgnoreAutoTag(card.id, tag)
              }}
            >
              <span className="truncate">#{tag}</span>
              <X className="shrink-0" size={9} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>}
    </div>
  )
})

export function CardLibraryView({ onOpenSettings, compact = false }: CardLibraryViewProps) {
  const cards = useCardStore(s => s.cards)
  const workspacePath = useWorkspaceStore(s => s.currentWorkspace?.path)
  const activeBoardId = useBoardStore(s => s.activeBoardId)
  const presenceBoardId = useCanvasPresenceStore(s => s.boardId)
  const canvasCardIds = useCanvasPresenceStore(s => s.cardIds)

  const sortBy = useLibraryStore(s => s.sortBy)
  const setSortBy = useLibraryStore(s => s.setSortBy)
  const activateRelatedSort = useLibraryStore(s => s.activateRelatedSort)
  const exitRelatedSort = useLibraryStore(s => s.exitRelatedSort)
  const relatedSourceCardId = useLibraryStore(s => s.relatedSourceCardId)
  const editingCardId = useViewStore(s => s.editingCardId)
  const activeRelatedCardId = relatedSourceCardId ?? editingCardId
  const searchMode = useLibraryStore(s => s.searchMode)
  const setSearchMode = useLibraryStore(s => s.setSearchMode)
  const tagFilters = useLibraryStore(s => s.tagFilters)
  const setTagFilter = useLibraryStore(s => s.setTagFilter)

  const tagStoreTags = useTagStore(s => s.tags)
  const getTagsSortedByUsage = useTagStore(s => s.getTagsSortedByUsage)
  const showAutoTags = useAutoTagStore(s => s.showAutoTags)
  const setShowAutoTags = useAutoTagStore(s => s.setShowAutoTags)
  const ignoredAutoTags = useAutoTagStore(s => workspacePath ? s.ignoredByWorkspace[workspacePath] : undefined)
  const handleIgnoreAutoTag = useCallback((cardId: string, tag: string) => {
    if (workspacePath) useAutoTagStore.getState().ignoreAutoTag(workspacePath, cardId, tag)
  }, [workspacePath])

  const {
    indexed,
    vectorRevision,
    searchScores: relatedScores,
    searchRelated,
    searchByText,
    clearResults,
  } = useEmbeddingStore()

  const [searchQuery, setSearchQuery] = useState('')
  const [imageHit, setImageHit] = useState<{ media: string; path?: string; query: string } | null>(null)
  const { revision, pending: ocrPending, failed: ocrFailed } = useContentIndex()
  const [textSearch, setTextSearch] = useState<{
    query: string
    mode: SearchMode
    workspacePath: string | undefined
    results: SearchResult[] | null
  } | null>(null)
  const [editingResultId, setEditingResultId] = useState<string | null>(null)
  const [resultLocation, setResultLocation] = useState<{ blockId: string; search: typeof textSearch } | null>(null)
  const [sourceRect, setSourceRect] = useState<DOMRect | null>(null)
  const [modeMenuOpen, setModeMenuOpen] = useState(false)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [headerHost, setHeaderHost] = useState<HTMLDivElement | null>(null)
  const [kind, setKind] = useState<'笔记' | '素材' | null>('笔记')
  const [details, setDetails] = useState<{id: string; focusId?: string}[]>([])
  const detail = details[details.length - 1]
  const noteId = detail && cards[detail.id] && !getAssetKind(cards[detail.id]) ? detail.id : null
  const editorId = editingResultId ?? noteId
  const [batch, setBatch] = useState<Set<string> | null>(null)
  const [manualOrder, setManualOrder] = useState(false)
  const savedBrowse = useRef<{
    kind: typeof kind; tagFilters: typeof tagFilters; searchQuery: string; sortBy: SortBy
    relatedSourceCardId: string | null; searchMode: SearchMode; top: number; manualOrder: boolean
    textSearch: typeof textSearch; previousQuery: string; sortBeforeRelated: OrdinarySortBy
  } | null>(null)
  const restoreTop = useRef<number | null>(null)
  const previousQuery = useRef('')
  const openDetail = useCallback((id: string, focusId?: string) => {
    setDetails(stack => {
      const index = stack.findIndex(entry => entry.id === id)
      return [...(index < 0 ? stack : stack.slice(0, index)), { id, focusId }]
    })
  }, [])
  const viewCard = useCallback((id: string) => {
    const card = useCardStore.getState().cards[id]
    if (!card || card.deletedAt) return
    setResultLocation(null)
    openDetail(id)
  }, [openDetail])
  const [isInitialReveal, setIsInitialReveal] = useState(() => !hasStartedInitialCardReveal)
  const [compactHeader, setCompactHeader] = useState(false)
  const [sidebarSearchOpen, setSidebarSearchOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (sidebarSearchOpen) searchInputRef.current?.focus()
  }, [sidebarSearchOpen])
  const identityRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const identity = identityRef.current
    const heading = identity?.parentElement
    if (!compact || !identity || !heading) return
    const measure = () => heading.style.setProperty('--library-identity-width', `${identity.offsetWidth}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(identity)
    return () => observer.disconnect()
  }, [compact])
  const scrollRootRef = useRef<HTMLDivElement>(null)
  const scrollFrameRef = useRef<number | null>(null)
  const lastRelatedId = useRef<string | null>(null)

  const searchModeLabels: Record<SearchMode, string> = {
    hybrid: '混合',
    keyword: '关键词',
    semantic: '语义',
  }

  const modeFloating = useFloating({
    open: modeMenuOpen,
    onOpenChange: setModeMenuOpen,
    ...menuPosition,
  })
  const modeClick = useClick(modeFloating.context)
  const modeDismiss = useDismiss(modeFloating.context)
  const modeInteractions = useInteractions([modeClick, modeDismiss])

  const sortFloating = useFloating({
    open: sortMenuOpen,
    onOpenChange: setSortMenuOpen,
    ...menuPosition,
    placement: 'bottom-end',
  })
  const sortClick = useClick(sortFloating.context)
  const sortDismiss = useDismiss(sortFloating.context)
  const sortInteractions = useInteractions([sortClick, sortDismiss])

  const showRelated = useCallback((id?: string) => {
    if (useLibraryStore.getState().sortBy !== 'related') previousQuery.current = searchQuery
    setSearchQuery('')
    activateRelatedSort(id)
  }, [activateRelatedSort, searchQuery])
  function leaveRelated() {
    exitRelatedSort()
    setSearchQuery(previousQuery.current)
    previousQuery.current = ''
  }
  function clearFilters() {
    exitRelatedSort()
    previousQuery.current = ''
    setSearchQuery('')
    setTagFilter(null)
    setManualOrder(false)
  }
  function showBatch(ids: string[]) {
    savedBrowse.current ??= {
      kind, tagFilters, searchQuery, sortBy, relatedSourceCardId, searchMode, manualOrder, textSearch,
      top: scrollRootRef.current?.scrollTop ?? 0, previousQuery: previousQuery.current,
      sortBeforeRelated: useLibraryStore.getState().sortBeforeRelated,
    }
    clearFilters()
    setKind(null)
    setBatch(new Set(ids))
  }
  function returnFromBatch() {
    const state = savedBrowse.current
    if (!state) return
    const { sortBy, sortBeforeRelated, relatedSourceCardId, tagFilters, searchMode } = state
    useLibraryStore.setState({ sortBy, sortBeforeRelated, relatedSourceCardId, tagFilters, searchMode })
    previousQuery.current = state.previousQuery
    setKind(state.kind)
    setSearchQuery(state.searchQuery)
    setManualOrder(state.manualOrder)
    setTextSearch(state.textSearch)
    restoreTop.current = state.top
    savedBrowse.current = null
    setBatch(null)
  }
  useEffect(() => {
    savedBrowse.current = null
    setBatch(null)
    setDetails([])
    setEditingResultId(null)
    setKind('笔记')
    setSearchQuery('')
  }, [workspacePath])

  const relatedSource = sortBy === 'related' && activeRelatedCardId ? cards[activeRelatedCardId] : null
  useEffect(() => {
    if (sortBy === 'related') {
      if (!activeRelatedCardId) {
        exitRelatedSort()
        return
      }
      if (!indexed) {
        lastRelatedId.current = null
        clearResults()
        return
      }
      // 源卡片已删除（如 persist 恢复后指向已删卡片）：清除引用并回退排序，避免空查询
      if (!relatedSource || relatedSource.deletedAt) {
        exitRelatedSort()
        return
      }
      if (lastRelatedId.current === activeRelatedCardId) return
      lastRelatedId.current = activeRelatedCardId
      // 类型、标签和导入范围在库内求交集，不能先截断到全库前 20 条。
      searchRelated(activeRelatedCardId, Object.keys(useCardStore.getState().cards).length)
    } else {
      lastRelatedId.current = null
      clearResults()
    }
  }, [sortBy, activeRelatedCardId, relatedSource, indexed, searchRelated, clearResults, exitRelatedSort])

  useEffect(() => {
    setTextSearch(current => indexed && current?.mode === searchMode && current.workspacePath === workspacePath && current.query === searchQuery.trim() ? current : null)
  }, [searchQuery, searchMode, indexed, workspacePath])

  useEffect(() => {
    if (!isInitialReveal) return
    hasStartedInitialCardReveal = true
    const timer = window.setTimeout(() => setIsInitialReveal(false), 240)
    return () => window.clearTimeout(timer)
  }, [isInitialReveal])

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  const query = searchQuery.trim()
  const usesTextSearch = query.length > 0 && searchMode !== 'keyword'
  const currentTextSearch = indexed && usesTextSearch && textSearch?.query === query &&
    textSearch.mode === searchMode && textSearch.workspacePath === workspacePath
    ? textSearch : null
  const textResults = useMemo(() => new Map(currentTextSearch?.results?.map(result => [result.cardId, result])), [currentTextSearch])
  const keywordMatches = useMemo(() => {
    void revision
    const hits = new Map<string, { blockId: string; text: string; score: number }>()
    if (!query || searchMode === 'semantic') return hits
    const keyword = query.toLowerCase()
    for (const card of Object.values(cards)) {
      if (card.deletedAt) continue
      const hit = keywordHit(card, keyword, workspacePath)
      const source = card.referenceId ? cards[card.referenceId]?.title || card.referenceTitle : undefined
      if (!hit && !card.title?.toLowerCase().includes(keyword) &&
          !source?.toLowerCase().includes(keyword) && !card.sourceUrl?.toLowerCase().includes(keyword) &&
          !card.tags?.some(tag => tag.toLowerCase().includes(keyword))) continue
      const start = Math.max(0, (hit?.text.toLowerCase().indexOf(keyword) ?? 0) - 18)
      hits.set(card.id, { blockId: hit?.blockId ?? '', text: hit?.text.slice(start, start + 120) ?? '', score: 1 })
    }
    return hits
  }, [cards, query, searchMode, workspacePath, revision])
  const visibleCards = useMemo(() => {
    const keyword = query.toLowerCase()
    const byScore = (usesTextSearch && !manualOrder) || sortBy === 'related'
    let filtered = orderedCards(cards, byScore ? 'related' : sortBy)
    if (batch) filtered = filtered.filter(card => batch.has(card.id))
    if (kind) filtered = filtered.filter(card => !!getAssetKind(card) === (kind === '素材'))
    filtered = filterCardsByTags(filtered, tagFilters)
    if (keyword) {
      filtered = filtered.filter(card => textResults.has(card.id) || keywordMatches.has(card.id))
    }
    if (usesTextSearch && !manualOrder) {
      return filtered.sort((a, b) => Number(keywordMatches.has(b.id)) - Number(keywordMatches.has(a.id)) ||
        (textResults.get(b.id)?.score ?? -1) - (textResults.get(a.id)?.score ?? -1))
    }
    if (sortBy !== 'related') return filtered
    return filtered.filter(card => card.id !== activeRelatedCardId && relatedScores[card.id] !== undefined)
      .sort((a, b) => relatedScores[b.id] - relatedScores[a.id])
  }, [cards, query, sortBy, relatedScores, keywordMatches, tagFilters, textResults, usesTextSearch, kind, batch, manualOrder, activeRelatedCardId])
  const selection = useLibrarySelection(visibleCards, workspacePath, !!detail || !!editingResultId)

  const viewKey = compact ? 'cardLibrary.panelView' : 'cardLibrary.view'
  const [masonry, setMasonry] = useState(() => {
    try { return localStorage.getItem(viewKey) === 'masonry' } catch { return false }
  })
  const square = useLibraryGrid(scrollRootRef, visibleCards.length, compact, !masonry)
  const waterfall = useLibraryMasonry(scrollRootRef, visibleCards, compact, masonry)
  const { grid, style: gridStyle, measure } = masonry ? waterfall : square
  const layoutAnchor = useRef<{ index: number; offset: number } | null>(null)
  function changeLayout(id: 'grid' | 'masonry') {
    if (masonry === (id === 'masonry')) return
    const root = scrollRootRef.current
    if (root && root.scrollTop > 0) {
      const top = root.getBoundingClientRect().top
      const first = Array.from(root.querySelectorAll<HTMLElement>('[data-library-id]'))
        .find(node => node.getBoundingClientRect().bottom > top)
      const index = visibleCards.findIndex(card => card.id === first?.dataset.libraryId)
      if (first && index >= 0) layoutAnchor.current = { index, offset: first.getBoundingClientRect().top - top }
    }
    setMasonry(id === 'masonry')
    try { localStorage.setItem(viewKey, id) } catch { /* 本次仍可切换 */ }
  }
  useLayoutEffect(() => {
    const anchor = layoutAnchor.current
    const root = scrollRootRef.current
    const element = grid.current
    if (!anchor || !root || !element) return
    const top = masonry ? waterfall.positions[anchor.index]?.top : squareRowTop(compact, element.clientWidth, anchor.index)
    if (top == null) return
    root.scrollTop += element.getBoundingClientRect().top - root.getBoundingClientRect().top + top - anchor.offset
    measure()
    const frame = requestAnimationFrame(() => { layoutAnchor.current = null })
    return () => cancelAnimationFrame(frame)
  }, [compact, grid, masonry, measure, waterfall.positions])
  const items = masonry ? waterfall.items : visibleCards.slice(square.from, square.to).map((_, offset) => ({
    index: square.from + offset, style: undefined, ref: undefined,
  }))
  const autoTagsByCardId = useCardLibraryAutoTags(
    workspacePath, cards, items.map(({ index }) => visibleCards[index].id),
    vectorRevision, indexed && showAutoTags,
  )
  const displayedAutoTags = useMemo(() => {
    if (!ignoredAutoTags) return autoTagsByCardId
    return Object.fromEntries(Object.entries(autoTagsByCardId).map(([cardId, tags]) => [
      cardId, tags.filter(tag => !ignoredAutoTags[cardId]?.includes(tag)),
    ]))
  }, [autoTagsByCardId, ignoredAutoTags])

  const relatedKey = sortBy === 'related' ? activeRelatedCardId : null
  useLayoutEffect(() => {
    const top = restoreTop.current ?? 0
    restoreTop.current = null
    if (scrollRootRef.current) scrollRootRef.current.scrollTop = top
    setCompactHeader(top > 40)
  }, [tagFilters, searchQuery, searchMode, sortBy, relatedKey, kind, batch])

  useLayoutEffect(() => {
    measure()
  }, [measure, tagFilters, searchQuery, searchMode, sortBy, relatedKey, expanded])

  const handleLibraryScroll = useCallback(() => {
    if (scrollFrameRef.current !== null) return
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null
      const root = scrollRootRef.current
      if (!root) return
      const top = root.scrollTop
      if (window.getSelection()?.isCollapsed && !document.documentElement.dataset.cardLibraryDragging) {
        setCompactHeader(current => top > (current ? 8 : 40))
      }
      measure()
    })
  }, [measure])

  const handleSearchSubmit = useCallback(async () => {
    if (!usesTextSearch || !indexed) return
    const pending = { query, mode: searchMode, workspacePath, results: null }
    setTextSearch(pending)
    const results = await searchByText(query, Object.keys(useCardStore.getState().cards).length, workspacePath)
    setTextSearch(current => current === pending ? { ...pending, results } : current)
  }, [query, searchMode, usesTextSearch, indexed, searchByText, workspacePath])

  useEffect(() => {
    if (!indexed || !query || searchMode !== 'hybrid' || editorId) return
    const timer = setTimeout(handleSearchSubmit, 350)
    return () => clearTimeout(timer)
  }, [indexed, query, searchMode, vectorRevision, handleSearchSubmit, editorId])

  const tagCloud = useMemo(() => {
    void tagStoreTags
    return getTagsSortedByUsage().filter(t => t.count > 0)
  }, [getTagsSortedByUsage, tagStoreTags, cards])
  useLayoutEffect(measure, [measure, expanded, tagCloud, tagFilters, searchQuery, searchMode, sortBy, relatedKey])
  const handleDragStart = useCallback((e: React.DragEvent, cardId: string) => {
    const isAltPressed = e.altKey
    const dragData = { type: 'card', cardId, isNewInstance: isAltPressed }
    e.dataTransfer.setData('application/json', JSON.stringify(dragData))
    e.dataTransfer.effectAllowed = 'copy'
  }, [])

  const handleClick = useCallback((e: React.MouseEvent, cardId: string, isOnCanvas: boolean) => {
    if (isOnCanvas) {
      emit('focus-card', { cardId })
      return
    }
    setSourceRect(e.currentTarget.getBoundingClientRect())
    viewCard(cardId)
  }, [viewCard])

  const handleMatchClick = useCallback((e: React.MouseEvent<HTMLButtonElement>, cardId: string, blockId: string) => {
    e.stopPropagation()
    if (blockId.startsWith('ocr:')) {
      setImageHit({ media: blockId.slice(4), path: workspacePath, query })
      return
    }
    setSourceRect(e.currentTarget.getBoundingClientRect())
    setEditingResultId(cardId)
    setResultLocation({ blockId, search: currentTextSearch })
  }, [currentTextSearch, workspacePath, query])

  const hasCurrentCanvasPresence = activeBoardId !== null && presenceBoardId === activeBoardId
  return (
    <div className={`library-surface relative h-full w-full overflow-hidden ${compact ? '' : 'bg-surface-panel/50'}`}>
      <style>{`
        .card-item-floating {
          opacity: 0.5;
          border-style: dashed !important;
          border-color: rgba(120,120,120,0.35) !important;
          border-width: 1.5px !important;
          box-shadow: none !important;
          background: transparent !important;
          transition: opacity 0.15s ease-out, border-style 0.15s ease-out, background 0.15s ease-out;
        }
        .card-item-floating > * {
          opacity: 0.3;
          filter: grayscale(0.6);
        }
        @keyframes card-return-settle {
          from { transform: translateY(4px); opacity: 0.72; }
          to { transform: translateY(0); opacity: 1; }
        }
        .card-item-returning {
          animation: card-return-settle 180ms var(--ease-out) both;
        }
        @media (prefers-reduced-motion: reduce) {
          .card-item-returning { animation: none; transform: none; }
        }
        .library-surface { container-type: inline-size; }
      `}</style>
      <div className={`flex h-full flex-col ${compact ? 'px-3' : libraryPage + ' pt-1'}`}>
        <div data-testid="card-library-header" data-compact={compactHeader} data-sidebar={compact} data-search-open={sidebarSearchOpen}
          className="library-heading relative flex shrink-0 flex-wrap items-center gap-2 py-2">
          <div ref={identityRef} className="library-identity flex shrink-0 items-center gap-2 whitespace-nowrap">
            <h1 className="text-lg font-semibold text-fg-primary">卡片库</h1>
            <div className="library-heading-meta flex items-center gap-2">
              <div className="segmented library-kinds" data-kind={kind ?? undefined} role="group" aria-label="卡片类型">
                {(['笔记', '素材'] as const).map(value => (
                  <button key={value} type="button" aria-pressed={kind === value}
                    className={`segmented-item flex-1 whitespace-nowrap ${kind === value ? 'segmented-item-active' : ''}`}
                    onClick={() => setKind(value)}>{value}</button>
                ))}
              </div>
              {!compact && <span data-testid="card-library-count" className="text-xs tabular-nums text-fg-tertiary">{visibleCards.length} 张</span>}
            </div>
          </div>
          <div
            data-testid="card-library-search"
            className="library-query flex min-w-0 flex-1 items-center rounded-lg border border-line-default bg-surface-card px-2"
            onBlur={event => {
              if (!sidebarSearchOpen) return
              const next = event.relatedTarget
              if (event.currentTarget.contains(next) || modeFloating.refs.floating.current?.contains(next)) return
              setSidebarSearchOpen(false)
            }}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && searchMode !== 'keyword') {
                handleSearchSubmit()
              }
            }}
          >
            {compact && <button type="button" className="library-search-trigger items-center justify-center rounded-lg text-fg-secondary hover:text-fg-primary"
              aria-label="展开搜索" onClick={() => setSidebarSearchOpen(true)}>
              <Search size={16} aria-hidden="true" />
            </button>}
            <div className="library-search-mode relative shrink-0">
            <button
              ref={modeFloating.refs.setReference}
              {...modeInteractions.getReferenceProps()}
              className="flex items-center gap-0.5 px-1.5 py-1 rounded text-[11px] font-medium text-fg-secondary hover:bg-surface-panel"
              title="切换搜索模式"
              aria-label={`切换搜索模式 · ${searchModeLabels[searchMode]}`}
            >
              <span className="library-search-mode-label">{searchModeLabels[searchMode]}</span>
              <ChevronDown size={10} className="text-fg-secondary" />
            </button>
            {modeMenuOpen && (
              <FloatingPortal>
                <div
                  ref={modeFloating.refs.setFloating}
                  {...modeInteractions.getFloatingProps()}
                  className="floating-menu library-popover z-[1000]"
                  style={modeFloating.floatingStyles}
                >
                  {(Object.keys(searchModeLabels) as SearchMode[]).map((mode) => (
                    <button
                      key={mode}
                      aria-pressed={searchMode === mode}
                      onClick={() => {
                        setSearchMode(mode)
                        setModeMenuOpen(false)
                        if (sidebarSearchOpen) searchInputRef.current?.focus()
                      }}
                      className={`floating-menu-item ${searchMode === mode ? 'floating-menu-item-active' : ''}`}
                    >
                      {searchModeLabels[mode]}
                    </button>
                  ))}
                </div>
              </FloatingPortal>
            )}
            </div>
	          <div className="library-search-divider w-px h-4 mx-2 bg-line-default shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                if (e.target.value.trim() !== query) setTextSearch(null)
                if (sortBy === 'related') exitRelatedSort()
                setManualOrder(false)
                setSearchQuery(e.target.value)
              }}
              placeholder={searchMode === 'semantic' ? '输入语义搜索内容，按回车触发...' : '搜索卡片...'}
              className="min-w-0 flex-1 bg-transparent py-2 text-sm text-fg-primary outline-none"
            />
          </div>
          {!compact && <div ref={setHeaderHost} className="library-actions ml-auto flex items-center gap-1.5 whitespace-nowrap" />}
        </div>
        {!compact && <LibraryCapture folded={compactHeader} headerHost={headerHost} onOpenSettings={onOpenSettings}
          listRef={scrollRootRef} onView={viewCard} onBatch={showBatch} />}
        <div role="toolbar" aria-label="卡片库控制" className="my-3 flex shrink-0 items-start gap-2 whitespace-nowrap text-xs text-fg-secondary">
          <div data-testid="card-library-control-track" className="library-controls flex min-w-0 flex-1 items-start gap-2">
            <LibraryTags tags={tagCloud} selected={tagFilters} expanded={expanded} onExpand={setExpanded} />
            <div role="group" aria-label="卡片排列方式" className="library-layout flex shrink-0 gap-0.5 rounded-lg border border-line-default bg-surface-card p-0.5">
              {views.map(({ id, name, Icon }) => (
                <button
                  key={id}
                  type="button"
                  title={name}
                  aria-label={name}
                  aria-pressed={masonry === (id === 'masonry')}
                  className="flex size-7 items-center justify-center rounded-md text-fg-secondary hover:text-fg-primary aria-pressed:bg-surface-card-active aria-pressed:text-fg-primary"
                  onClick={() => changeLayout(id)}
                >
                  <Icon size={16} aria-hidden />
                </button>
              ))}
            </div>
            <div className="relative shrink-0">
              <button ref={sortFloating.refs.setReference} {...sortInteractions.getReferenceProps()}
                aria-expanded={sortMenuOpen} aria-label="筛选与排序" title="筛选与排序"
                className="library-menu-trigger flex size-8 items-center justify-center rounded-lg">
                <Menu size={18} />
              </button>
              {sortMenuOpen && (
                <FloatingPortal>
                  <div ref={sortFloating.refs.setFloating} {...sortInteractions.getFloatingProps()}
                    className="library-popover library-options z-[1000] w-44 overflow-y-auto rounded-xl p-1.5"
                    style={sortFloating.floatingStyles}>
                    {SORT_OPTIONS.map(({value, label, Icon}) => (
                      <button key={value} aria-pressed={sortBy === value} onClick={() => {
                        if (sortBy === 'related') leaveRelated()
                        setManualOrder(true)
                        setSortBy(value)
                        setSortMenuOpen(false)
                      }}>
                        <Icon size={15} aria-hidden="true" />
                        {label}{sortBy === value && <Check size={14} aria-hidden="true" />}
                      </button>
                    ))}
                    <hr className="my-1 border-line-default" />
                    {!compact && <button aria-pressed={!!selection.selected} onClick={() => {
                      selection.switchMode()
                      setSortMenuOpen(false)
                    }}>
                      <SquareCheck size={15} aria-hidden="true" />
                      {selection.selected ? '退出多选' : '多选'}{selection.selected && <Check size={14} aria-hidden="true" />}
                    </button>}
                    {!compact && <hr className="my-1 border-line-default" />}
                    <button aria-pressed={showAutoTags} onClick={() => setShowAutoTags(!showAutoTags)}>
                      <Tags size={15} aria-hidden="true" />
                      显示自动标签{showAutoTags && <Check size={14} aria-hidden="true" />}
                    </button>
                  </div>
                </FloatingPortal>
              )}
            </div>
          </div>
        </div>
        {(batch || relatedSource || tagFilters.length > 0 || query) && (
          <div className="mb-2 flex shrink-0 items-center gap-3 text-xs text-fg-secondary">
            {batch && <><span>本次导入 · {batch.size} 张</span><button onClick={returnFromBatch}>返回原列表</button></>}
            {relatedSource && <button className="truncate" onClick={leaveRelated}>与「{relatedSource.title || '当前卡片'}」相关 ×</button>}
            {(relatedSource || tagFilters.length > 0 || query) && <button className="shrink-0" onClick={clearFilters}>清除全部条件</button>}
          </div>
        )}
        <div
          ref={scrollRootRef} tabIndex={0}
          data-testid="card-library-scroll-root"
          className={`min-h-0 flex-1 overflow-y-auto ${selection.selected ? 'pb-24' : compact ? 'pb-3' : 'pb-6'}`}
          onScroll={handleLibraryScroll}
        >


        {/* Info bars */}
        {query && (ocrPending > 0 || ocrFailed > 0) && (
          <div className="mb-2 text-xs text-fg-secondary">
            {ocrPending > 0 && `正在识别 ${ocrPending} 张图片 `}
            {ocrFailed > 0 && `${ocrFailed} 张图片未识别，可在图片上重试`}
          </div>
        )}
        {usesTextSearch && !indexed && searchMode === 'semantic' && (
          <div className="mb-3 flex items-center gap-2 text-xs text-fg-secondary">
            语义索引暂不可用
            <button className="text-accent-blue" onClick={() => setSearchMode('keyword')}>改用关键词</button>
          </div>
        )}
        {currentTextSearch && (
          <div className="mb-3 px-3 py-2 rounded-lg text-xs flex items-center gap-2 bg-surface-card text-fg-secondary">
            {currentTextSearch?.results === null ? (
              <><Loader2 size={14} className="animate-spin" /> 语义搜索中...</>
            ) : (
              <>
                {textResults.size > 0
                  ? `语义搜索完成 · ${visibleCards.filter(card => textResults.has(card.id)).length} 条结果`
                  : '未找到语义相关卡片'}
              </>
            )}
          </div>
        )}

        {usesTextSearch && searchMode === 'semantic' && !currentTextSearch?.results ? (
          indexed && !currentTextSearch && <div className="text-xs text-fg-secondary">按回车开始语义搜索</div>
        ) : visibleCards.length === 0 ? (
          <EmptyState
            icon={<GalleryVerticalEnd size={24} />}
            text={
              tagFilters.length > 0
                ? `没有带 #${tagFilters.join('、#')} 标签的卡片`
                : sortBy === 'related' && !activeRelatedCardId
                  ? '请先选中一张卡片'
                  : sortBy === 'related' && !indexed
                    ? '请先在设置中向量化卡片'
                    : sortBy === 'related'
                      ? '未找到相似卡片'
                  : (searchQuery ? '未找到匹配的卡片' : '暂无卡片')
            }
          />
        ) : (
          <div ref={grid} className={masonry ? undefined : 'grid'} style={gridStyle} data-testid="card-library-grid">
            {items.map(({ index, ref, style }) => {
              const card = visibleCards[index]
              const isOnCanvas = compact && hasCurrentCanvasPresence && canvasCardIds.has(card.id)
              return (
              <div
                key={card.id}
                ref={ref}
                className={isInitialReveal && index < 12 ? 'card-library-card-reveal' : undefined}
                style={isInitialReveal && index < 12 ? { ...style, animationDelay: `${index * 6}ms` } : style}
              >
                <CardItem
                  masonry={masonry}
                  compact={compact}
                  card={card}
                  onOpen={openDetail}
                  onRelated={showRelated}
                  selecting={!!selection.selected}
                  selected={selection.selected?.has(card.id) ?? false}
                  onSelect={selection.toggle}
                  score={usesTextSearch ? textResults.get(card.id)?.score : relatedScores[card.id]}
                  match={keywordMatches.get(card.id)?.blockId ? keywordMatches.get(card.id) : textResults.get(card.id)?.matches?.[0]}
                  autoTags={displayedAutoTags[card.id]}
                  isOnCanvas={isOnCanvas}
                  onDragStart={handleDragStart}
                  onClick={handleClick}
                  onMatchClick={handleMatchClick}
                  onIgnoreAutoTag={handleIgnoreAutoTag}
                />
              </div>
              )
            })}
          </div>
        )}


        {compact && <div className="px-3 py-2 text-center text-[10px] text-fg-secondary">
          拖拽到画布创建引用 · 按住 Alt 拖拽创建新实例
        </div>}
        </div>
      </div>
      {!compact && selection.bar}
      {detail && !editorId && cards[detail.id] && (
        <LibraryDetail key={detail.id} card={cards[detail.id]} focusId={detail.focusId}
          onClose={() => setDetails(stack => stack.slice(0, -1))}
          onOpen={openDetail} onEdit={viewCard} />
      )}

      {imageHit && imageHit.path === workspacePath && (
        <LazyImageOcrDialog key={imageHit.media} media={imageHit.media} initialQuery={imageHit.query} onClose={() => setImageHit(null)} />
      )}
      {editorId && (!resultLocation || resultLocation.search === currentTextSearch) && createPortal(
        <CardEditDialog key={editorId}
          cardId={editorId}
          libraryAnnotations={{ onEdit: viewCard, onOpen: openDetail, focusId: detail?.focusId }}
          sourceRect={sourceRect}
          revealBlockId={resultLocation?.blockId}
          onClose={() => {
            if (!editingResultId) setDetails(stack => stack.slice(0, -1))
            setEditingResultId(null)
            setSourceRect(null)
            setResultLocation(null)
          }}
        />,
        document.body
      )}
    </div>
  )
}
