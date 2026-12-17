import { memo } from 'react'
import { RadioGroup, RadioItem } from '@radix-ui/react-dropdown-menu'
import { Check, Globe, Move, X } from 'lucide-react'
import { useReactFlow } from '@xyflow/react'
import { useBoardStore } from '../../../stores/boardStore'
import { useThemeStore } from '../../../stores/themeStore'
import { useCard, useCardStore } from '../../../stores/cardStore'
import { useClipTaskStore } from '../../../stores/clipTaskStore'
import { useWorkspaceStore } from '../../../stores/workspaceStore'
import { convertWebCardToArticle } from '../../../services/clipCardService'
import { CARD_COLORS, CARD_LAYOUTS, type CardColor, type CardLayout } from '../../../types/card'
import { getCardLayout, inferContentKind } from '../../../utils/clipCards'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from '@/components/ui/shadcn/dropdown-menu'

interface MoreActionsMenuProps {
  cardId: string
  color: CardColor
  onOpenChange: (open: boolean) => void
  onToggleWebView?: () => void
  onRemoveFromBoard: () => void
  onMoveToBoard: (boardId: string) => void
  onColorChange: (color: CardColor) => void
  children: React.ReactNode
}

const COLOR_LABELS: Record<CardColor, string> = {
  white: '白色',
  red: '红色',
  orange: '橙色',
  yellow: '黄色',
  green: '绿色',
  cyan: '青色',
  blue: '蓝色',
  purple: '紫色',
  pink: '粉色',
  gray: '灰色',
}

export const MoreActionsMenu = memo(function MoreActionsMenu({
  cardId,
  color,
  onOpenChange,
  onToggleWebView,
  onRemoveFromBoard,
  onMoveToBoard,
  onColorChange,
  children,
}: MoreActionsMenuProps) {
  const isDarkMode = useThemeStore(s => s.isDarkMode)
  const boards = useBoardStore(s => s.boards)
  const activeBoardId = useBoardStore(s => s.activeBoardId)
  const otherBoards = boards.filter(board => board.id !== activeBoardId)
  const card = useCard(cardId)
  const contentKind = card ? inferContentKind(card) : null
  const isClipVisual = contentKind === 'web' || contentKind === 'video'
  const converting = useClipTaskStore(s => !!s.converting[cardId])
  const { setNodes } = useReactFlow()

  const changeLayout = (layout: CardLayout) => {
    if (!card) return
    const size = CARD_LAYOUTS[layout]
    useCardStore.getState().updateCard(cardId, { layout })
    setNodes((nodes) => nodes.map((node) =>
      node.id === cardId
        ? {
            ...node,
            width: size.width,
            height: size.height,
            data: { ...node.data, width: size.width, height: size.height },
          }
        : node,
    ))
  }

  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={4}
        className="w-[200px]"
        style={{ backgroundColor: isDarkMode ? '#242426' : '#FFFFFF' }}
      >
        <div className="px-2 pb-1 pt-1.5 text-xs font-medium text-fg-secondary">卡片颜色</div>
        <RadioGroup value={color} aria-label="卡片颜色" className="grid grid-cols-5 gap-0.5 px-1 pb-1">
          {(Object.keys(CARD_COLORS) as CardColor[]).map(cardColor => (
            <RadioItem
              key={cardColor}
              value={cardColor}
              aria-label={`卡片颜色：${COLOR_LABELS[cardColor]}`}
              title={COLOR_LABELS[cardColor]}
              className="flex h-8 min-w-0 cursor-pointer items-center justify-center rounded-md outline-none data-[highlighted]:bg-surface-card-hover data-[highlighted]:ring-1 data-[highlighted]:ring-inset data-[highlighted]:ring-line-default"
              onSelect={() => onColorChange(cardColor)}
            >
              <span
                aria-hidden="true"
                className="grid size-5 place-items-center rounded-full border"
                style={{
                  backgroundColor: isDarkMode
                    ? CARD_COLORS[cardColor].fillDark
                    : CARD_COLORS[cardColor].fillLight,
                  borderColor: isDarkMode
                    ? CARD_COLORS[cardColor].strokeDark ?? CARD_COLORS[cardColor].stroke
                    : CARD_COLORS[cardColor].stroke,
                }}
              >
                {color === cardColor && <Check size={12} />}
              </span>
            </RadioItem>
          ))}
        </RadioGroup>
        <DropdownMenuSeparator />

        {isClipVisual && card && (
          <>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>卡片形态</DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                className="min-w-[150px]"
                style={{ backgroundColor: isDarkMode ? '#242426' : '#FFFFFF' }}
              >
                {(Object.keys(CARD_LAYOUTS) as CardLayout[]).map((layout) => (
                  <DropdownMenuItem key={layout} onSelect={() => changeLayout(layout)}>
                    {getCardLayout(card) === layout ? <Check aria-hidden="true" /> : <span className="w-4" />}
                    {CARD_LAYOUTS[layout].label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {contentKind === 'web' && (
              <>
                <DropdownMenuItem
                  onSelect={() => useCardStore.getState().updateCard(cardId, { embedded: !card.embedded })}
                >
                  <Globe aria-hidden="true" />
                  {card.embedded ? '退出嵌入网页' : '嵌入网页'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={converting}
                  onSelect={() => { void convertWebCardToArticle(cardId, useWorkspaceStore.getState().currentWorkspace?.path) }}
                >
                  {converting ? '抽取文章中…' : '转为文章'}
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
          </>
        )}

        {onToggleWebView && (
          <DropdownMenuItem onSelect={onToggleWebView}>
            <Globe aria-hidden="true" />
            切换网页预览
          </DropdownMenuItem>
        )}

        {otherBoards.length > 0 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Move aria-hidden="true" />
              移动到画板
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent
              className="min-w-[160px]"
              style={{ backgroundColor: isDarkMode ? '#242426' : '#FFFFFF' }}
            >
              {otherBoards.map(board => (
                <DropdownMenuItem key={board.id} onSelect={() => onMoveToBoard(board.id)}>
                  {board.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}

        <DropdownMenuSeparator />

        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onSelect={onRemoveFromBoard}
        >
          <X aria-hidden="true" />
          移出白板
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
})
