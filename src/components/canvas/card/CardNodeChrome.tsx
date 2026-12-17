import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { useContext } from 'react'
import { NodeResizer } from '@xyflow/react'
import type { ResizeParamsWithDirection } from '@xyflow/react'
import { MultiSelectContext } from '../utils/multiSelectContext'
import type { CardColor } from '../../../types/card'
import { getCardFill, getCardStroke } from '../utils/cardStyles'
import { CardActionBar } from './CardActionBar'
import { CardHandles } from './CardHandles'

interface CardNodeChromeProps {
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
  onMouseEnter: () => void
  onMouseLeave: () => void
  onMouseDownCapture: (event: MouseEvent<HTMLDivElement>) => void
  onClick: (event: MouseEvent<HTMLDivElement>) => void
  onResize: (params: ResizeParamsWithDirection) => void
  onToggleCollapse: () => void
  onRemoveFromBoard: () => void
  onMoveToBoard: (boardId: string) => void
  onColorChange: (color: CardColor) => void
  children: ReactNode
}

export function CardNodeChrome({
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
  onMouseEnter,
  onMouseLeave,
  onMouseDownCapture,
  onClick,
  onResize,
  onToggleCollapse,
  onRemoveFromBoard,
  onMoveToBoard,
  onColorChange,
  children,
}: CardNodeChromeProps) {
  // 多选状态由画布统一计算（context），避免每张卡各自 filter 节点
  const multiSelected = useContext(MultiSelectContext)
  // 多选时隐藏卡片自身的选中态蓝色边框/阴影（整体缩放框已代表选中范围）
  const showSelected = selected && !multiSelected
  const canResize = resizeEnabled && !multiSelected && !collapsed && !connecting
  const activeBorderColor = showSelected
    ? 'var(--card-selected-border)'
    : editing
      ? 'var(--card-selected-border)'
      : isOutcome
        ? 'var(--brand)'
        : getCardStroke(color, darkMode)

  // 卡片边框用内阴影画，宽度按 --card-inv-zoom 反算：画布缩放到 40% 或 300% 时，
  // 屏幕上的描边都保持 1px。直接缩放 border-width 会改变内容盒尺寸，缩放时正文会跟着重排。
  const edge = `inset 0 0 0 calc(1px * var(--card-inv-zoom, 1)) ${activeBorderColor}`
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
    : 'default'

  const cardClasses = [
    'card-node-default',
    'relative flex flex-col',
    'rounded-xl',
    (!collapsed || selected || hovered || hasSummaryBubble) ? 'overflow-visible' : 'overflow-hidden',
    connectingSource ? 'card-node-connecting-source' : '',
    (connectionTarget || nearbyTarget) ? 'card-node-connection-target' : '',
    nearbyTarget ? 'card-node-nearby-target' : '',
    lassoSelected ? 'card-node-lasso-selected' : '',
    relatedDragTarget ? 'card-node-related-drag-target' : '',
  ].filter(Boolean).join(' ')

  const style: CSSProperties = {
    width,
    height,
    backgroundColor: getCardFill(color, darkMode),
    border: 0,
    outline: relatedDragTarget ? '2px dashed var(--brand)' : undefined,
    outlineOffset: relatedDragTarget ? 4 : undefined,
    boxShadow: [edge, outerShadow, hovered && !glow ? hoverOutline : ''].filter(Boolean).join(', '),
    cursor,
  }

  return (
    <div
      className={cardClasses}
      data-resize-edges={canResize}
      data-resize-axis={resizeAxis}
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDownCapture={onMouseDownCapture}
      onClick={onClick}
      onContextMenu={(e) => e.preventDefault()}
    >
      {(hovered || selected) && canResize && (
        <NodeResizer
          minWidth={200}
          minHeight={minHeight}
          maxHeight={maxHeight}
          isVisible
          handleClassName="canvas-card-resize-corner"
          lineClassName="canvas-card-resize-edge"
          onResize={(_, params) => onResize(params)}
        />
      )}

      <CardHandles />

      {floatingActions ? (
        <div className="card-floating-actions absolute inset-x-0 top-0 z-20">
          <CardActionBar
            cardId={cardId}
            color={color}
            collapsed={collapsed}
            collapsedTitle={collapsedTitle}
            isHovered={hovered}
            selected={selected}
            isConnecting={connecting}
            onToggleCollapse={onToggleCollapse}
            onRemoveFromBoard={onRemoveFromBoard}
            onMoveToBoard={onMoveToBoard}
            onColorChange={onColorChange}
          />
        </div>
      ) : (
        <CardActionBar
          cardId={cardId}
          color={color}
          collapsed={collapsed}
          collapsedTitle={collapsedTitle}
          isHovered={hovered}
          selected={selected}
          isConnecting={connecting}
          onToggleCollapse={onToggleCollapse}
          onRemoveFromBoard={onRemoveFromBoard}
          onMoveToBoard={onMoveToBoard}
          onColorChange={onColorChange}
        />
      )}

      {children}
    </div>
  )
}
