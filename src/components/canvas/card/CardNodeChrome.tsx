import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { useContext } from 'react'
import { NodeResizeControl, NodeResizer, ResizeControlVariant } from '@xyflow/react'
import type { OnResize } from '@xyflow/react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { MultiSelectContext } from '../utils/multiSelectContext'
import type { CardColor } from '../../../types/card'
import { getCardFill, getCardStroke } from '../utils/cardStyles'
import { CardActionBar } from './CardActionBar'
import { CardHandles } from './CardHandles'

interface CardNodeChromeProps {
  thoughtView?: 'light' | 'full' | 'folded'
  cardId: string
  color: CardColor
  collapsed: boolean
  collapsedTitle: string
  selected: boolean
  editing: boolean
  hovered: boolean
  hasSummaryBubble: boolean
  connecting: boolean
  connectingSource: boolean
  connectionTarget: boolean
  nearbyTarget: boolean
  lassoSelected: boolean
  darkMode: boolean
  isOutcome: boolean
  relatedDragTarget: boolean
  width: number | 'fit-content'
  height: number | 'auto'
  minHeight?: number
  maxHeight?: number
  resizeAxis?: 'both' | 'x'
  resizeEnabled?: boolean
  floatingActions?: boolean
  overview?: boolean
  onMouseEnter: () => void
  onMouseLeave: () => void
  onMouseDownCapture: (event: MouseEvent<HTMLDivElement>) => void
  onClick: (event: MouseEvent<HTMLDivElement>) => void
  onResize: OnResize
  onResizeEnd?: () => void
  fitContent: boolean
  onToggleHeight?: () => void
  onToggleCollapse: () => void
  onRemoveFromBoard: () => void
  onMoveToBoard: (boardId: string) => void
  onColorChange: (color: CardColor) => void
  children: ReactNode
}

export function CardNodeChrome({
  thoughtView,
  cardId,
  color,
  collapsed,
  collapsedTitle,
  selected,
  editing,
  hovered,
  hasSummaryBubble,
  connecting,
  connectingSource,
  connectionTarget,
  nearbyTarget,
  lassoSelected,
  darkMode,
  isOutcome,
  relatedDragTarget,
  width,
  height,
  minHeight = 120,
  maxHeight,
  resizeAxis = 'both',
  resizeEnabled = true,
  floatingActions = false,
  overview = false,
  onMouseEnter,
  onMouseLeave,
  onMouseDownCapture,
  onClick,
  onResize,
  onResizeEnd,
  fitContent,
  onToggleHeight,
  onToggleCollapse,
  onRemoveFromBoard,
  onMoveToBoard,
  onColorChange,
  children,
}: CardNodeChromeProps) {
  // 多选状态由画布统一计算（context），避免每张卡各自 filter 节点
  const multiSelected = useContext(MultiSelectContext)
  const light = thoughtView === 'light'
  const transparent = light || thoughtView === 'folded'

  // 多选时隐藏卡片自身的选中态蓝色边框/阴影（整体缩放框已代表选中范围）
  const showSelected = selected && !multiSelected
  const canResize = resizeEnabled && !multiSelected && !collapsed && !connecting
  const showResize = (hovered || selected) && canResize
  const activeBorderColor = showSelected
    ? 'var(--card-selected-border)'
    : editing
      ? 'var(--card-selected-border)'
      : isOutcome
        ? 'var(--brand)'
        : `color-mix(in srgb, ${getCardStroke(color, darkMode)} 52%, transparent)`

  // 卡片边框用内阴影画，宽度按 --card-inv-zoom 反算：画布缩放到 40% 或 300% 时，
  // 普通描边更宽、更淡，选中和编辑态仍保留清晰的细内沿。内阴影不挤占正文空间。
  const edgeWidth = showSelected || editing || isOutcome ? 1 : 1.5
  const edge = `inset 0 0 0 calc(${edgeWidth}px * var(--card-inv-zoom, 1)) ${activeBorderColor}`
  const ring = (width: number, ringColor: string) => `0 0 0 calc(${width}px * var(--card-inv-zoom, 1)) ${ringColor}`
  const hoverOutline = hovered
    ? ring(3, `${getCardStroke(color, darkMode)}33`)
    : ''

  const selectedShadow = `${ring(1, 'var(--card-selected-border)')}, ${ring(2, 'var(--brand-ring)')}, 0 4px 16px color-mix(in srgb, var(--brand) 14%, transparent)`
  const editingShadow = `${ring(1, 'var(--card-selected-border)')}, ${ring(2, 'color-mix(in srgb, var(--brand) 18%, transparent)')}`
  const activeShadow = showSelected ? selectedShadow : editing ? editingShadow : ''
  const glow = connectingSource || nearbyTarget || (connectionTarget && hovered)
  const outerShadow = connectingSource
    ? 'var(--shadow-glow-accent)'
    : nearbyTarget || (connectionTarget && hovered)
      ? 'var(--shadow-glow-green)'
      : hovered && activeShadow
        ? activeShadow
        : hovered
          ? 'var(--shadow-lg)'
          : activeShadow || 'var(--shadow-sm)'

  const cursor = collapsed ? 'grab'
    : editing ? 'text'
    : (connectionTarget || nearbyTarget) ? 'crosshair'
    : 'grab'

  const cardClasses = [
    'card-node-default',
    'relative flex flex-col',
    'rounded-xl',
    (!collapsed || selected || hovered || hasSummaryBubble || connectionTarget) ? 'overflow-visible' : 'overflow-hidden',
    connectingSource ? 'card-node-connecting-source' : '',
    (connectionTarget || nearbyTarget) ? 'card-node-connection-target' : '',
    nearbyTarget ? 'card-node-nearby-target' : '',
    lassoSelected ? 'card-node-lasso-selected' : '',
    relatedDragTarget ? 'card-node-related-drag-target' : '',
  ].filter(Boolean).join(' ')

  const lightFrame = light && showResize
    ? ring(1, showSelected
      ? 'color-mix(in srgb, var(--card-selected-border) 38%, transparent)'
      : 'color-mix(in srgb, var(--fg-tertiary) 38%, transparent)')
    : 'none'

  const style: CSSProperties = {
    width,
    height,
    backgroundColor: transparent ? 'transparent' : getCardFill(color, darkMode),
    border: 0,
    outline: relatedDragTarget ? '2px dashed var(--brand)' : undefined,
    outlineOffset: relatedDragTarget ? 4 : undefined,
    boxShadow: transparent
      ? glow ? outerShadow : lightFrame
      : [edge, outerShadow, hovered && !glow ? hoverOutline : ''].filter(Boolean).join(', '),
    cursor,
  }

  return (
    <div
      className={cardClasses}
      data-thought={thoughtView}
      data-fit-width={width === 'fit-content' || undefined}
      data-auto-height={height === 'auto' || undefined}
      data-fit-height={fitContent || undefined}
      data-selected={showSelected || undefined}
      data-resize-edges={canResize}
      data-resize-axis={resizeAxis}
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDownCapture={onMouseDownCapture}
      onClick={onClick}
      onContextMenu={(e) => e.preventDefault()}
    >
      {showResize && light && (['left', 'right'] as const).map(position => (
        <NodeResizeControl
          key={position}
          position={position}
          variant={ResizeControlVariant.Line}
          resizeDirection="horizontal"
          minWidth={112}
          className="canvas-card-resize-edge light-card-resize-grip"
          onResize={onResize}
          onResizeEnd={onResizeEnd}
        />
      ))}
      {showResize && !light && (
        <NodeResizer
          minWidth={200}
          minHeight={minHeight}
          maxHeight={maxHeight}
          isVisible
          handleClassName="canvas-card-resize-corner"
          lineClassName="canvas-card-resize-edge"
          onResize={onResize}
        />
      )}

      {showResize && !overview && onToggleHeight && (
        <button
          type="button"
          className="card-toggle-height nodrag nopan"
          title={fitContent ? '恢复原高度' : '自适应内容高度'}
          aria-label={fitContent ? '恢复原高度' : '自适应内容高度'}
          aria-pressed={fitContent}
          onMouseDown={event => event.preventDefault()}
          onClick={event => {
            event.stopPropagation()
            onToggleHeight()
          }}
        >
          {fitContent ? <ChevronDown size={18} aria-hidden /> : <ChevronUp size={18} aria-hidden />}
        </button>
      )}

      <CardHandles
        // 轻量/收起卡片的顶部是操作栏而不是内容边界，连线点从内容区起算。
        excludeHeader={collapsed || thoughtView === 'light'}
        targetCardId={connectionTarget && !overview ? cardId : undefined}
      />

      <div className={floatingActions ? 'card-floating-actions absolute inset-x-0 top-0 z-20' : 'shrink-0'}>
        <CardActionBar
          key={overview ? 'overview' : 'normal'}
          cardId={cardId}
          color={color}
          collapsed={collapsed}
          thoughtView={thoughtView}
          collapsedTitle={collapsedTitle}
          isHovered={!overview && (editing || (!thoughtView && hovered))}
          selected={!overview && selected}
          isConnecting={!overview && connecting}
          onToggleCollapse={onToggleCollapse}
          onRemoveFromBoard={onRemoveFromBoard}
          onMoveToBoard={onMoveToBoard}
          onColorChange={onColorChange}
        />
      </div>

      {children}
    </div>
  )
}
