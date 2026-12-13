import { useLayoutEffect, useState, useMemo, useEffect, useRef, useCallback, memo } from 'react'
import { createPortal } from 'react-dom'
import { useFloating, useClick, useDismiss, useInteractions, autoUpdate, offset, flip, shift, FloatingPortal } from '@floating-ui/react'
import { useLibraryGrid } from './cardLibraryGrid'
import { orderedCards } from './cardLibraryIndex'
import { useCardStore } from '../../stores/cardStore'
import { useBoardStore } from '../../stores/boardStore'
import { useCanvasPresenceStore } from '../../stores/canvasPresenceStore'
import { useLibraryStore, type SortBy, type SearchMode } from '../../stores/libraryStore'
import { useViewStore } from '../../stores/viewStore'
import { useEmbeddingStore } from '../../stores/embeddingStore'
import { useTagStore } from '../../stores/tagStore'
import { useFlomoSyncStore } from '../../sync/flomoSync'
import { EmptyState } from './SharedUI'
import { CardEditDialog } from './CardEditDialog'
import { CardLibraryRelevanceButton } from './CardLibraryRelevanceButton'
import { buildCardPreviewSemantics } from './cardPreview/previewSemantics'
import { emit } from '../../stores/eventBus'
import { GalleryVerticalEnd, RefreshCw, Loader2, ChevronDown, X } from 'lucide-react'

interface CardLibraryViewProps {
  onOpenSettings?: () => void
  compact?: boolean
}

const TAG_PAGE = 24
const menuPosition = {
  strategy: 'fixed' as const,
  placement: 'bottom-start' as const,
  whileElementsMounted: autoUpdate,
  middleware: [offset(4), flip(), shift({ padding: 8 })],
}
let hasStartedInitialCardReveal = false

type OrdinarySortBy = Exclude<SortBy, 'related'>

const SORT_OPTIONS: { value: OrdinarySortBy; label: string }[] = [
  { value: 'updatedAt', label: '最近修改' },
  { value: 'createdAt', label: '创建时间' },
  { value: 'title', label: '标题' },
]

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

const IMAGE_ROTATIONS = [0, -6, 6]

const CardItem = memo(function CardItem({
  card,
  score,
  isOnCanvas,
  onDragStart,
  onClick,
}: {
  card: { id: string; content: string; title?: string; previewHTML?: string; updatedAt?: number; createdAt: number }
  score: number | undefined
  isOnCanvas: boolean
  onDragStart: (e: React.DragEvent, cardId: string) => void
  onClick: (e: React.MouseEvent, cardId: string, isOnCanvas: boolean) => void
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
  const visibleImages = images.slice(0, 3).filter((_, i) => !failedImages.has(i))

  return (
    <div
      data-on-canvas={isOnCanvas ? 'true' : 'false'}
      aria-disabled={isOnCanvas}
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
      onClick={event => onClick(event, card.id, isOnCanvas)}
      className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-lg border border-line-default bg-surface-card p-2.5 transition-all duration-200 ${
        isOnCanvas
          ? 'cursor-default opacity-[0.48] grayscale-[0.55] hover:border-line-default'
          : 'hover:-translate-y-0.5 hover:border-line-hover active:translate-y-px active:cursor-grabbing'
      }`}
      style={{ aspectRatio: '1/1' }}
    >
      {/* Title row — truncate with ellipsis, time right */}
      {(preview.title || relativeTime) && (
        <div className="flex items-baseline justify-between gap-2 mb-0.5">
          {preview.title && (
            <span className="text-sm font-medium text-fg-primary leading-snug truncate">{preview.title}</span>
          )}
          {relativeTime && (
            <span className="text-[10px] shrink-0 text-fg-tertiary">{relativeTime}</span>
          )}
        </div>
      )}

      {/* Text body — fade via mask, self-adaptive */}
      <div
        className="min-h-0 flex-1 overflow-hidden card-library-preview text-xs leading-relaxed text-fg-secondary"
        style={{
          WebkitMaskImage: 'linear-gradient(to bottom, black 50%, transparent 100%)',
          maskImage: 'linear-gradient(to bottom, black 50%, transparent 100%)',
        }}
        dangerouslySetInnerHTML={{ __html: textHTML || '无内容' }}
      />

      {/* Images — horizontal row, spread across width */}
      {visibleImages.length > 0 && (
        <div className="flex shrink-0 mt-2">
          {visibleImages.map((src, i) => (
            <img
              key={i}
              src={src}
              alt=""
              width={200}
              height={200}
              loading="lazy"
              className="rounded-sm"
              onLoad={() => {}}
              onError={() => setFailedImages(prev => new Set(prev).add(i))}
	              style={{
	                width: 0,
	                flex: '1 1 0%',
	                aspectRatio: '1/1',
	                objectFit: 'cover',
	                transform: `rotate(${IMAGE_ROTATIONS[i % 3]}deg)`,
	                marginLeft: i === 0 ? 0 : -5,
	                zIndex: 3 - i,
	                backfaceVisibility: 'hidden',
	              }}
            />
          ))}
        </div>
      )}

      {/* Score badge */}
      {score !== undefined && (
        <div className="absolute top-2 right-2">
          <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-surface-panel">
            {(score * 100).toFixed(0)}%
          </span>
        </div>
      )}
    </div>
  )
})

export function CardLibraryView({ onOpenSettings, compact = false }: CardLibraryViewProps) {
  const cards = useCardStore(s => s.cards)
  const activeBoardId = useBoardStore(s => s.activeBoardId)
  const presenceBoardId = useCanvasPresenceStore(s => s.boardId)
  const canvasCardIds = useCanvasPresenceStore(s => s.cardIds)
  const syncing = useFlomoSyncStore(s => s.syncing)
  const accessToken = useFlomoSyncStore(s => s.accessToken)
  const sync = useFlomoSyncStore(s => s.sync)

  const sortBy = useLibraryStore(s => s.sortBy)
  const setSortBy = useLibraryStore(s => s.setSortBy)
  const activateRelatedSort = useLibraryStore(s => s.activateRelatedSort)
  const exitRelatedSort = useLibraryStore(s => s.exitRelatedSort)
  const relatedSourceCardId = useLibraryStore(s => s.relatedSourceCardId)
  const editingCardId = useViewStore(s => s.editingCardId)
  const activeRelatedCardId = relatedSourceCardId ?? editingCardId
  const searchMode = useLibraryStore(s => s.searchMode)
  const setSearchMode = useLibraryStore(s => s.setSearchMode)
  const tagFilter = useLibraryStore(s => s.tagFilter)
  const setTagFilter = useLibraryStore(s => s.setTagFilter)

  const tagStoreTags = useTagStore(s => s.tags)
  const getTagsSortedByUsage = useTagStore(s => s.getTagsSortedByUsage)

  const {
    indexed,
    indexing,
    progress,
    total,
    indexError,
    searching,
    searchScores,
    searchRelated,
    searchByText,
    clearResults,
  } = useEmbeddingStore()

  const [searchQuery, setSearchQuery] = useState('')
  const [editingResultId, setEditingResultId] = useState<string | null>(null)
  const [sourceRect, setSourceRect] = useState<DOMRect | null>(null)
  const [modeMenuOpen, setModeMenuOpen] = useState(false)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [tagMenuOpen, setTagMenuOpen] = useState(false)
  const [tagLimit, setTagLimit] = useState(8)
  const [menuLimit, setMenuLimit] = useState(TAG_PAGE)
  const [tagQuery, setTagQuery] = useState('')
  const [isInitialReveal, setIsInitialReveal] = useState(() => !hasStartedInitialCardReveal)
  const [compactHeader, setCompactHeader] = useState(false)
  const scrollRootRef = useRef<HTMLDivElement>(null)
  const scrollFrameRef = useRef<number | null>(null)
  const lastRelatedId = useRef<string | null>(null)

  const searchModeLabels: Record<SearchMode, string> = {
    hybrid: '混合',
    keyword: '关键词',
    semantic: '语义',
  }

  const sortLabels: Record<SortBy, string> = {
    updatedAt: '最近修改',
    createdAt: '创建时间',
    title: '标题',
    related: '相关性',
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
  })
  const sortClick = useClick(sortFloating.context)
  const sortDismiss = useDismiss(sortFloating.context)
  const sortInteractions = useInteractions([sortClick, sortDismiss])

  const tagFloating = useFloating({
    open: tagMenuOpen,
    onOpenChange: setTagMenuOpen,
    ...menuPosition,
  })
  const tagClick = useClick(tagFloating.context)
  const tagDismiss = useDismiss(tagFloating.context)
  const tagInteractions = useInteractions([tagClick, tagDismiss])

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
      searchRelated(activeRelatedCardId)
    } else {
      lastRelatedId.current = null
      clearResults()
    }
  }, [sortBy, activeRelatedCardId, relatedSource, indexed, searchRelated, clearResults, exitRelatedSort])

  useEffect(() => {
    if (searchMode === 'keyword') {
      clearResults()
    }
  }, [searchMode, clearResults])

  useEffect(() => {
    if (!isInitialReveal) return
    hasStartedInitialCardReveal = true
    const timer = window.setTimeout(() => setIsInitialReveal(false), 240)
    return () => window.clearTimeout(timer)
  }, [isInitialReveal])

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  const visibleCards = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const byScore = sortBy === 'related' || (query.length > 0 && searchMode !== 'keyword')
    let filtered = orderedCards(cards, byScore ? 'related' : sortBy)
    if (tagFilter) filtered = filtered.filter(card => card.tags?.includes(tagFilter))
    if (query) {
      filtered = filtered.filter(card =>
        card.title?.toLowerCase().includes(query) ||
        card.content?.toLowerCase().includes(query) ||
        card.tags?.some(tag => tag.toLowerCase().includes(query)))
    }
    if (!byScore) return filtered
    const scored = filtered.filter(card => searchScores[card.id] !== undefined)
    if (!scored.length && sortBy !== 'related') return filtered
    return scored.sort((a, b) => searchScores[b.id] - searchScores[a.id])
  }, [cards, searchQuery, sortBy, searchScores, searchMode, tagFilter])

  const { grid, from, to, style: gridStyle, measure } = useLibraryGrid(scrollRootRef, visibleCards.length, compact)

  const relatedKey = sortBy === 'related' ? activeRelatedCardId : null
  useLayoutEffect(() => {
    if (scrollRootRef.current) scrollRootRef.current.scrollTop = 0
    setCompactHeader(false)
  }, [tagFilter, searchQuery, searchMode, sortBy, relatedKey])

  const handleLibraryScroll = useCallback(() => {
    if (scrollFrameRef.current !== null) return
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null
      const root = scrollRootRef.current
      if (!root) return
      const top = root.scrollTop
      setCompactHeader(current => top > (current ? 8 : 40))
      measure()
    })
  }, [measure])

  const handleSearchSubmit = useCallback(() => {
    const trimmed = searchQuery.trim()
    if (!trimmed) {
      clearResults()
      return
    }
    if (searchMode === 'semantic' || searchMode === 'hybrid') {
      if (!indexed) return
      searchByText(trimmed)
    }
  }, [searchQuery, searchMode, indexed, searchByText, clearResults])

  const tagCloud = useMemo(() => {
    void tagStoreTags
    return getTagsSortedByUsage().filter(t => t.count > 0)
  }, [getTagsSortedByUsage, tagStoreTags, cards])
  useLayoutEffect(measure, [measure, tagLimit, tagCloud, tagFilter, searchQuery, searchMode, sortBy, relatedKey])
  const menuTags = useMemo(() => {
    const query = tagQuery.trim().toLowerCase()
    return query ? tagCloud.filter(tag => tag.name.toLowerCase().includes(query)) : tagCloud
  }, [tagCloud, tagQuery])

  useEffect(() => {
    if (!tagMenuOpen) {
      setTagQuery('')
      setMenuLimit(TAG_PAGE)
    }
  }, [tagMenuOpen])

  const handleDragStart = useCallback((e: React.DragEvent, cardId: string) => {
    const isAltPressed = e.altKey
    const dragData = { type: 'card', cardId, isNewInstance: isAltPressed }
    e.dataTransfer.setData('application/json', JSON.stringify(dragData))
    e.dataTransfer.effectAllowed = 'copy'
  }, [])

  const handleSyncClick = () => {
    if (!accessToken) {
      onOpenSettings?.()
      return
    }
    sync()
  }

  const handleClick = useCallback((e: React.MouseEvent, cardId: string, isOnCanvas: boolean) => {
    if (isOnCanvas) {
      emit('focus-card', { cardId })
      return
    }
    setSourceRect(e.currentTarget.getBoundingClientRect())
    setEditingResultId(cardId)
  }, [])

  const hasCurrentCanvasPresence = activeBoardId !== null && presenceBoardId === activeBoardId

  return (
    <div className="h-full w-full overflow-hidden">
      <style>{`
        .card-library-preview h1,
        .card-library-preview h2,
        .card-library-preview h3 {
          font-size: 1em !important;
          font-weight: 600 !important;
          margin: 0 !important;
          line-height: 1.4 !important;
        }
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
      `}</style>
      <div className={`mx-auto flex h-full max-w-3xl flex-col ${compact ? 'px-3' : 'px-6'}`}>
        <div
          data-testid="card-library-header"
          data-compact={compactHeader ? 'true' : 'false'}
          className={`relative z-10 shrink-0 transition-[height] duration-200 ease-out motion-reduce:transition-none ${
            compactHeader ? 'h-[52px]' : 'h-[92px]'
          }`}
        >
          <h1 className={`${compact ? 'text-lg' : 'text-xl'} absolute left-0 top-3 whitespace-nowrap font-semibold text-fg-primary`}>卡片库</h1>
          {/* Search bar with mode switch */}
          <div
            data-testid="card-library-search"
            className={`absolute right-0 flex min-w-0 items-center gap-0 rounded-lg border border-line-default bg-surface-card px-2 transition-[left,top] duration-200 ease-out motion-reduce:transition-none ${
              compactHeader ? 'left-[72px] top-2' : 'left-0 top-12'
            }`}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchMode !== 'keyword') {
                handleSearchSubmit()
              }
            }}
          >
            <div className="relative shrink-0">
            <button
              ref={modeFloating.refs.setReference}
              {...modeInteractions.getReferenceProps()}
              className="flex items-center gap-0.5 px-1.5 py-1 rounded text-[11px] font-medium text-fg-secondary hover:bg-surface-panel"
              title="切换搜索模式"
            >
              {searchModeLabels[searchMode]}
              <ChevronDown size={10} className="text-fg-secondary" />
            </button>
            {modeMenuOpen && (
              <FloatingPortal>
                <div
                  ref={modeFloating.refs.setFloating}
                  {...modeInteractions.getFloatingProps()}
                  className="floating-menu z-[1000]"
                  style={modeFloating.floatingStyles}
                >
                  {(Object.keys(searchModeLabels) as SearchMode[]).map((mode) => (
                    <button
                      key={mode}
                      aria-pressed={searchMode === mode}
                      onClick={() => {
                        setSearchMode(mode)
                        setModeMenuOpen(false)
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
	          <div className="w-px h-4 mx-2 bg-line-default shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={searchMode === 'semantic' ? '输入语义搜索内容，按回车触发...' : '搜索卡片...'}
              className="min-w-0 flex-1 bg-transparent py-2 text-sm text-fg-primary outline-none"
            />
          </div>

        </div>

        <div
          ref={scrollRootRef}
          data-testid="card-library-scroll-root"
          className={`min-h-0 flex-1 overflow-y-auto ${compact ? 'pb-3' : 'pb-6'}`}
          onScroll={handleLibraryScroll}
        >

        {tagCloud.length > 0 && !compact && (
          <div className="mb-3">
            <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto" aria-label="常用标签">
              {tagCloud.slice(0, tagLimit).map((t) => {
                const active = tagFilter === t.name
                return (
                  <button
                    key={t.name}
                    aria-pressed={active}
                    onClick={() => setTagFilter(active ? null : t.name)}
                    className={`max-w-full truncate px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors ${
                      active
                        ? 'bg-brand text-fg-inverse border-transparent'
                        : 'bg-surface-card text-fg-secondary border-line-default hover:bg-surface-card-hover hover:text-fg-primary'
                    }`}
                    title={`${t.count} 张卡片${t.flomoSynced ? ' · flomo' : ''}`}
                  >
                    #{t.name}
                    <span className={`ml-1 ${active ? 'text-white/70' : 'text-fg-tertiary'}`}>
                      {t.count}
                    </span>
                    {t.flomoSynced && (
                      <span className={`ml-1 text-[9px] ${active ? 'text-white/70' : 'text-fg-tertiary'}`}>
                        flomo
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            {tagCloud.length > 8 && (
              <div className="mt-1 flex items-center gap-2 text-xs">
                {tagLimit < tagCloud.length && (
                  <button className="rounded-md px-2 py-1 text-brand hover:bg-surface-card"
                    onClick={() => setTagLimit(limit => limit + TAG_PAGE)}>
                    {tagLimit === 8 ? '展开' : '显示更多'} · 还有 {tagCloud.length - tagLimit} 个标签
                  </button>
                )}
                {tagLimit > 8 && (
                  <button className="rounded-md px-2 py-1 text-fg-secondary hover:bg-surface-card"
                    onClick={() => setTagLimit(8)}>收起标签</button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Library controls */}
        <div
          role="toolbar"
          aria-label="卡片库控制"
          className={`${compact ? 'mb-3' : 'mb-4'} flex min-w-0 items-center gap-2`}
        >
          <div
            data-testid="card-library-control-track"
            className="flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto"
          >
          <div className="relative shrink-0">
            <button
              ref={sortFloating.refs.setReference}
              {...sortInteractions.getReferenceProps()}
              aria-expanded={sortMenuOpen}
              className="flex shrink-0 items-center gap-1 whitespace-nowrap px-2 py-1.5 rounded-lg text-xs text-fg-secondary bg-surface-card border border-line-default hover:bg-surface-panel"
            >
              {sortBy === 'related' ? '排序' : sortLabels[sortBy]}
              <ChevronDown size={10} />
            </button>
            {sortMenuOpen && (
              <FloatingPortal>
                <div
                  ref={sortFloating.refs.setFloating}
                  {...sortInteractions.getFloatingProps()}
                  className="floating-menu z-[1000]"
                  style={sortFloating.floatingStyles}
                >
                  {SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      aria-pressed={sortBy === opt.value}
                      onClick={() => {
                        setSortBy(opt.value)
                        setSortMenuOpen(false)
                      }}
                      className={`floating-menu-item ${sortBy === opt.value ? 'floating-menu-item-active' : ''}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </FloatingPortal>
            )}
          </div>

          <div className="relative shrink-0">
            <button
                ref={tagFloating.refs.setReference}
              aria-expanded={tagMenuOpen}
                {...tagInteractions.getReferenceProps()}
                className="flex max-w-[120px] items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-fg-secondary bg-surface-card border border-line-default hover:bg-surface-panel"
                title="筛选标签"
              >
                <span className="truncate">{tagFilter ? `#${tagFilter}` : '全部标签'}</span>
                <ChevronDown size={10} className="shrink-0" />
              </button>
            {tagMenuOpen && (
              <FloatingPortal>
                <div
                  ref={tagFloating.refs.setFloating}
                  {...tagInteractions.getFloatingProps()}
                  className="floating-menu z-[1000] max-w-[min(280px,90vw)] max-h-72 overflow-y-auto"
                  style={tagFloating.floatingStyles}
                >
                  {tagCloud.length > TAG_PAGE && (
                    <input className="mx-2 mb-1 w-44 rounded-md bg-surface-panel px-2 py-1 text-xs text-fg-primary"
                      aria-label="搜索标签" placeholder="搜索标签" value={tagQuery}
                      onChange={event => {
                        setTagQuery(event.target.value)
                        setMenuLimit(TAG_PAGE)
                      }} />
                  )}
                  <button
                    aria-pressed={!tagFilter}
                    onClick={() => {
                      setTagFilter(null)
                      setTagMenuOpen(false)
                    }}
                    className={`floating-menu-item ${!tagFilter ? 'floating-menu-item-active' : ''}`}
                  >
                    全部标签
                  </button>
                  {menuTags.slice(0, menuLimit).map((t) => (
                    <button
                      key={t.name}
                      aria-pressed={tagFilter === t.name}
                      onClick={() => {
                        setTagFilter(t.name)
                        setTagMenuOpen(false)
                      }}
                      className={`floating-menu-item ${tagFilter === t.name ? 'floating-menu-item-active' : ''}`}
                    >
                      <span className="truncate">#{t.name}</span>
                      <span className="ml-1 text-fg-tertiary">{t.count}</span>
                    </button>
                  ))}
                  {menuTags.length > menuLimit && (
                    <button className="floating-menu-item" onClick={() => setMenuLimit(limit => limit + TAG_PAGE)}>
                      显示更多标签
                    </button>
                  )}
                  {!menuTags.length && <div className="px-3 py-2 text-xs text-fg-tertiary">没有匹配的标签</div>}
                </div>
              </FloatingPortal>
            )}
          </div>

          <CardLibraryRelevanceButton
            active={sortBy === 'related'}
            indexed={indexed}
            indexing={indexing}
            progress={progress}
            total={total}
            indexError={indexError}
            editingCardId={activeRelatedCardId}
            onActivate={sortBy === 'related' ? exitRelatedSort : activateRelatedSort}
          />
          </div>
          <button
            type="button"
            data-testid="card-library-flomo-sync"
            aria-label={accessToken ? '同步 Flomo' : '连接 Flomo'}
            title={accessToken ? '同步 Flomo' : '连接 Flomo'}
            onClick={handleSyncClick}
            disabled={syncing}
            className="btn-base flex size-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-line-default bg-surface-card text-fg-secondary hover:bg-surface-card-hover disabled:opacity-50"
          >
            <RefreshCw size={14} aria-hidden="true" className={syncing ? 'animate-spin' : ''} />
          </button>
        </div>

        {tagFilter && (
          <div className="mb-3 px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 bg-surface-card text-fg-secondary border border-brand/30">
            <span className="flex items-center gap-1.5">
              按标签过滤：<span className="font-medium text-brand">#{tagFilter}</span>
              <span className="text-fg-tertiary">· {visibleCards.length} 条结果</span>
            </span>
            <button
              onClick={() => setTagFilter(null)}
              className="p-0.5 rounded hover:bg-surface-panel text-fg-tertiary hover:text-fg-primary"
              title="清除标签过滤"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Info bars */}
        {(searchMode === 'semantic' || searchMode === 'hybrid') && searchQuery.trim() && (
          <div className="mb-3 px-3 py-2 rounded-lg text-xs flex items-center gap-2 bg-surface-card text-fg-secondary">
            {searching ? (
              <><Loader2 size={14} className="animate-spin" /> 语义搜索中...</>
            ) : (
              <>
                {Object.keys(searchScores).length > 0
                  ? `语义搜索完成 · ${visibleCards.length} 条结果`
                  : (indexed ? '未找到语义相关卡片' : '请先在设置中向量化卡片')}
              </>
            )}
          </div>
        )}

        {visibleCards.length === 0 ? (
          <EmptyState
            icon={<GalleryVerticalEnd size={24} />}
            text={
              tagFilter
                ? `没有带 #${tagFilter} 标签的卡片`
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
          <div ref={grid} className="grid" style={gridStyle} data-testid="card-library-grid">
            {visibleCards.slice(from, to).map((card, offset) => {
              const index = from + offset
              const isOnCanvas = hasCurrentCanvasPresence && canvasCardIds.has(card.id)
              return (
              <div
                key={card.id}
                className={isInitialReveal && index < 12 ? 'card-library-card-reveal' : undefined}
                style={isInitialReveal && index < 12 ? { animationDelay: `${index * 6}ms` } : undefined}
              >
                <CardItem
                  card={card}
                  score={searchScores[card.id]}
                  isOnCanvas={isOnCanvas}
                  onDragStart={handleDragStart}
                  onClick={handleClick}
                />
              </div>
              )
            })}
          </div>
        )}


        <div className="px-3 py-2 text-[10px] text-center text-fg-secondary">
          拖拽到画布创建引用 · 按住 Alt 拖拽创建新实例
        </div>
        </div>
      </div>

      {editingResultId && createPortal(
        <CardEditDialog
          cardId={editingResultId}
          sourceRect={sourceRect}
          onClose={() => {
            setEditingResultId(null)
            setSourceRect(null)
          }}
        />,
        document.body
      )}
    </div>
  )
}
