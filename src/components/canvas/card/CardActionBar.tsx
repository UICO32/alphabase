import { memo, forwardRef, useState } from 'react'
import { ChevronDown, ArrowUpRight, PanelRight, MoreHorizontal } from 'lucide-react'
import { useLibraryStore } from '../../../stores/libraryStore'
import { useViewStore } from '../../../stores/viewStore'
import { usePanelStore } from '../../../stores/panelStore'
import { useCardStore, useCard } from '../../../stores/cardStore'
import { useAIStore } from '../../../stores/aiStore'
import { connectionMediator } from '../utils/connectionMediator'
import { type CardColor } from '../../../types/card'
import { MoreActionsMenu } from './MoreActionsMenu'
import { SummaryButton } from './SummaryButton'
import { OutcomeMenu } from './OutcomeMenu'

interface CardActionBarProps {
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
  const webviewUrl = useLibraryStore(s => s.webviewUrl)
  const setWebviewUrl = useLibraryStore(s => s.setWebviewUrl)
  const updateCard = useCardStore(s => s.updateCard)

  const toggleWebView = sourceUrl ? () => {
    if (webviewUrl) {
      setWebviewUrl(null)
      updateCard(cardId, { viewMode: 'editor' })
    } else {
      setWebviewUrl(sourceUrl, cardId)
      updateCard(cardId, { viewMode: 'web' })
    }
  } : undefined

  const [moreOpen, setMoreOpen] = useState(false)
  const showIcons = isHovered || selected || isConnecting || moreOpen
  const streamingCardId = useAIStore(s => s.streamingCardId)
  const showSummary = showIcons || streamingCardId === cardId

  return (
    <div
      className="card-drag-handle relative flex min-h-9 shrink-0 flex-wrap items-center justify-between px-2"
      style={{ cursor: 'grab', userSelect: 'none' }}
    >
      {showSummary && (
        <div className="canvas-card-summary nodrag" onClick={(event) => event.stopPropagation()}>
          <SummaryButton color={color} visible={showIcons} cardId={cardId} />
        </div>
      )}
      <div className={collapsed ? 'flex min-w-0 flex-1 items-center' : 'flex shrink-0 items-center'}>
        {collapsed || showIcons
          ? (
              <>
                <ActionBarButton
                  icon={<ChevronDown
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
                  title="折叠/展开"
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

      <div className="flex shrink-0 items-center">
        {showIcons
          ? (
              <>
                <ActionBarButton
                  icon={<ArrowUpRight size={14} />}
                  onClick={(e) => {
                    e.stopPropagation()
                    connectionMediator.start(cardId, 'top')
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  title="发起连接"
                />
                <ActionBarButton
                  icon={<PanelRight size={14} />}
                  onClick={(e) => {
                    e.stopPropagation()
                    const viewState = useViewStore.getState()
                    const panelState = usePanelStore.getState()
                    if (viewState.editingCardId === cardId && !panelState.rightPanelCollapsed) {
                      panelState.setRightPanelCollapsed(true)
                    } else {
                      viewState.setEditingCardId(cardId)
                      panelState.setRightPanelActiveTab('editor')
                      panelState.setRightPanelCollapsed(false)
                    }
                  }}
                  title="侧边编辑"
                />
                <OutcomeMenu cardId={cardId} />
                <MoreActionsMenu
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
