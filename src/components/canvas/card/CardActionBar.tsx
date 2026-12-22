import { memo, forwardRef, useEffect, useRef, useState } from 'react'
import { ChevronDown, Maximize2, ArrowUpRight, PanelRight, MoreHorizontal } from 'lucide-react'
import { useLibraryStore } from '../../../stores/libraryStore'
import { usePanelStore } from '../../../stores/panelStore'
import { useCardStore, useCard } from '../../../stores/cardStore'
import { useAIStore } from '../../../stores/aiStore'
import { connectionMediator } from '../utils/connectionMediator'
import { type CardColor } from '../../../types/card'
import { MoreActionsMenu } from './MoreActionsMenu'
import { SummaryButton } from './SummaryButton'
import { OutcomeMenu } from './OutcomeMenu'
import { getVideoEmbedUrl, inferContentKind } from '../../../utils/clipCards'

interface CardActionBarProps {
  thoughtView?: 'light' | 'full' | 'folded'
  cardId: string
  color: CardColor
  collapsed: boolean
  collapsedTitle: string
  isHovered: boolean
  selected: boolean
  isConnecting: boolean
  onToggleCollapse: () => void
  onRemoveFromBoard: () => void
  onMoveToBoard: (boardId: string) => void
  onColorChange: (color: CardColor) => void
}

export const CardActionBar = memo(function CardActionBar({
  thoughtView,
  cardId,
  color,
  collapsed,
  collapsedTitle,
  isHovered,
  selected,
  isConnecting,
  onToggleCollapse,
  onRemoveFromBoard,
  onMoveToBoard,
  onColorChange,
}: CardActionBarProps) {
  const card = useCard(cardId)
  const sourceUrl = card?.sourceUrl
  const contentKind = card ? inferContentKind(card) : null
  const isClipVisual = contentKind === 'web' || contentKind === 'video'
  const webviewUrl = useLibraryStore(s => s.webviewUrl)
  const setWebviewUrl = useLibraryStore(s => s.setWebviewUrl)
  const updateCard = useCardStore(s => s.updateCard)

  const toggleWebView = sourceUrl ? () => {
    const kind = contentKind ?? (card?.viewMode === 'web' ? 'web' : 'article')
    if (webviewUrl) {
      setWebviewUrl(null)
      updateCard(cardId, { viewMode: 'editor' })
    } else {
      setWebviewUrl(kind === 'video' ? getVideoEmbedUrl(sourceUrl) : sourceUrl, cardId)
      updateCard(cardId, { viewMode: 'web', contentKind: kind })
    }
  } : undefined

  const [moreOpen, setMoreOpen] = useState(false)
  const [headerHovered, setHeaderHovered] = useState(false)
  const hideTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(hideTimer.current), [])
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [outcomeOpen, setOutcomeOpen] = useState(false)
  const compact = thoughtView === 'light' || thoughtView === 'folded'
  const streamingCardId = useAIStore(s => s.streamingCardId)
  const showIcons = isHovered || headerHovered || moreOpen || outcomeOpen ||
    (!compact && (summaryOpen || streamingCardId === cardId)) || (!thoughtView && (selected || isConnecting))

  return (
    <div
      className={compact
        ? 'card-drag-handle relative flex h-8 shrink-0 items-center px-2'
        : 'card-drag-handle relative flex min-h-9 shrink-0 flex-wrap items-center justify-between px-2'}
      style={{ cursor: 'grab', userSelect: 'none' }}
      onPointerEnter={thoughtView ? () => {
        window.clearTimeout(hideTimer.current)
        setHeaderHovered(true)
      } : undefined}
      onPointerLeave={thoughtView ? () => {
        // 越过缩放边后移回按钮，给指针留一点回程时间。
        window.clearTimeout(hideTimer.current)
        hideTimer.current = window.setTimeout(() => setHeaderHovered(false), 160)
      } : undefined}
    >
      <div className={collapsed ? 'flex min-w-0 flex-1 items-center' : 'flex shrink-0 items-center'}>
        {collapsed || showIcons
          ? (
              <>
                <ActionBarButton
                  icon={compact ? <Maximize2 size={14} /> : <ChevronDown
                    size={14}
                    style={{
                      transform: collapsed ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 0.2s',
                    }}
                  />}
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleCollapse()
                  }}
                  title={compact ? '展开卡片' : thoughtView ? '收起卡片' : '折叠/展开'}
                />
                {collapsed && collapsedTitle
                  ? (
                      <span
                        data-testid="collapsed-card-title"
                        className="min-w-0 flex-1 truncate text-[13px] font-semibold text-fg-primary"
                        title={collapsedTitle}
                      >
                        {collapsedTitle}
                      </span>
                    )
                  : null}
              </>
            )
          : null}
      </div>

      <div
        className="flex shrink-0 items-center"
        onClick={event => {
          if (compact && connectionMediator.isConnecting()) event.stopPropagation()
        }}
      >
        {showIcons
          ? (
              <>
                <ActionBarButton
                  icon={<ArrowUpRight size={14} />}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (e.detail === 0) connectionMediator.start(cardId, 'top')
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    if (e.button !== 0) return
                    connectionMediator.start(cardId, 'top', { id: e.pointerId, x: e.clientX, y: e.clientY })
                  }}
                  title="发起连接"
                />
                {!compact && <ActionBarButton
                  icon={<PanelRight size={14} />}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (isClipVisual && sourceUrl) {
                      setWebviewUrl(
                        contentKind === 'video' ? getVideoEmbedUrl(sourceUrl) : sourceUrl,
                        cardId,
                      )
                      usePanelStore.getState().openRightPanelPreview({ cardId, kind: 'web' })
                    } else {
                      setWebviewUrl(null)
                      usePanelStore.getState().openRightPanelEditor(cardId)
                    }
                  }}
                  title={isClipVisual ? '在右侧面板中查看网页' : '在右侧面板中编辑'}
                  aria-label={isClipVisual ? '在右侧面板中查看网页' : '在右侧面板中编辑'}
                />}
                {!compact && <OutcomeMenu cardId={cardId} onOpenChange={setOutcomeOpen} />}
                {!compact && (
                  <div className="canvas-card-summary nodrag flex w-[42px]" onClick={(event) => event.stopPropagation()}>
                    <SummaryButton color={color} visible={showIcons} cardId={cardId} onOpenChange={setSummaryOpen} />
                  </div>
                )}
                <MoreActionsMenu
                  cardId={cardId}
                  color={color}
                  onOpenChange={setMoreOpen}
                  onToggleWebView={toggleWebView}
                  onRemoveFromBoard={onRemoveFromBoard}
                  onMoveToBoard={onMoveToBoard}
                  onColorChange={onColorChange}
                >
                  <ActionBarButton
                    icon={<MoreHorizontal size={14} />}
                    onClick={(e) => e.stopPropagation()}
                    title="更多操作"
                  />
                </MoreActionsMenu>
              </>
            )
          : null}
      </div>
    </div>
  )
})

interface ActionBarButtonProps {
  icon: React.ReactNode
  onClick?: (e: React.MouseEvent) => void
  onPointerDown?: (e: React.PointerEvent) => void
  title?: string
}

const ActionBarButton = forwardRef<HTMLButtonElement, ActionBarButtonProps & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'onPointerDown'>>(
  function ActionBarButton({ icon, onClick, onPointerDown, title, style, className, ...rest }, ref) {
    return (
      <button
        ref={ref}
        className={`action-icon-btn nodrag ${className || ''}`}
        style={{ width: 24, height: 24, cursor: 'pointer', ...style }}
        onClick={onClick}
        onPointerDown={onPointerDown}
        title={title}
        {...rest}
      >
        {icon}
      </button>
    )
  }
)
ActionBarButton.displayName = 'ActionBarButton'
