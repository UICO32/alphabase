import { WIDE_WORKSPACE_MIN } from '../../hooks/workspaceLayout'
import { useBoardStore } from '../../stores/boardStore'
import { useCardStore, type GlobalCard } from '../../stores/cardStore'
import { emit } from '../../stores/eventBus'
import { usePanelStore } from '../../stores/panelStore'
import { useViewStore } from '../../stores/viewStore'
import { getActiveSyncEngine } from '../../sync/syncEngineRef'
import { CARD_LAYOUTS, DEFAULT_CARD_HEIGHT, DEFAULT_CARD_WIDTH, FIXED_CARD_HEIGHT } from '../../types/card'
import { getCardLayout, inferContentKind } from '../../utils/clipCards'
import type { BoardSnapshot } from '../../utils/workspace/types'

const CARD_GAP = 40
const VIEWPORT_PADDING = 48
const LEFT_PANEL_WIDTH = 260
let creatingBoard = false

function layoutCards(cards: GlobalCard[]): BoardSnapshot {
  const { leftPanelCollapsed, rightPanelCollapsed, rightPanelWidth } = usePanelStore.getState()
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const wide = viewportWidth >= WIDE_WORKSPACE_MIN
  const left = wide && !leftPanelCollapsed ? LEFT_PANEL_WIDTH : 0
  const right = wide && !rightPanelCollapsed ? rightPanelWidth : 0
  const availableWidth = Math.max(1, viewportWidth - left - right)
  const innerWidth = Math.max(1, availableWidth - VIEWPORT_PADDING * 2)
  const innerHeight = Math.max(1, viewportHeight - VIEWPORT_PADDING * 2)
  const columns = Math.min(cards.length, Math.max(1, Math.floor((innerWidth + CARD_GAP) / (DEFAULT_CARD_WIDTH + CARD_GAP))))

  let rowY = 0
  let rowHeight = 0
  let boardHeight = 0
  const nodes = cards.map((card, index) => {
    const column = index % columns
    if (index > 0 && column === 0) {
      rowY += rowHeight + CARD_GAP
      rowHeight = 0
    }
    const kind = inferContentKind(card)
    // 剪藏文章可能自动增高到跨行，库内建板先保留一个可手动调整的高度。
    const fixedHeight = kind === 'article' && !!card.autoHeight
    const height = kind === 'web' || kind === 'video'
      ? CARD_LAYOUTS[getCardLayout(card)].height
      : fixedHeight ? FIXED_CARD_HEIGHT : DEFAULT_CARD_HEIGHT
    rowHeight = Math.max(rowHeight, height)
    boardHeight = rowY + rowHeight
    return {
      id: card.id,
      type: 'card' as const,
      position: { x: column * (DEFAULT_CARD_WIDTH + CARD_GAP), y: rowY },
      width: DEFAULT_CARD_WIDTH,
      height,
      data: { cardId: card.id, color: card.color, width: DEFAULT_CARD_WIDTH, height, ...(fixedHeight && { fixedHeight }) },
    }
  })
  const boardWidth = columns * (DEFAULT_CARD_WIDTH + CARD_GAP) - CARD_GAP
  const zoom = Math.min(1, innerWidth / boardWidth, innerHeight / boardHeight)
  return {
    version: 2,
    nodes,
    edges: [],
    viewport: {
      x: left + (availableWidth - boardWidth * zoom) / 2,
      y: (viewportHeight - boardHeight * zoom) / 2,
      zoom,
    },
  }
}

export async function createLibraryBoard(ids: string[]): Promise<void> {
  if (creatingBoard) throw new Error('正在创建画板')
  const cardIds = [...new Set(ids)]
  if (!cardIds.length) throw new Error('请先选择要放入画板的卡片')
  const engine = getActiveSyncEngine()
  if (!engine?.isRunning()) throw new Error('工作区未就绪')

  const getSelectedCards = () => {
    if (getActiveSyncEngine() !== engine || !engine.isRunning()) throw new Error('工作区已切换')
    const { cards } = useCardStore.getState()
    return cardIds.map(id => {
      if (!Object.prototype.hasOwnProperty.call(cards, id) || cards[id].deletedAt != null) {
        throw new Error('部分卡片已失效，请重试')
      }
      return cards[id]
    })
  }

  creatingBoard = true
  try {
    const snapshot = layoutCards(getSelectedCards())
    const now = Date.now()
    const board = { id: crypto.randomUUID(), name: '新画布', createdAt: now, updatedAt: now }
    await engine.persistNewBoard(board.id, snapshot, () => {
      getSelectedCards()
      return { boards: [...useBoardStore.getState().boards, board] }
    })
    if (getActiveSyncEngine() !== engine) throw new Error('工作区已切换')
    useBoardStore.setState(state => ({
      boards: [...state.boards, board],
      boardData: {
        ...state.boardData,
        [board.id]: { nodes: snapshot.nodes, edges: snapshot.edges, viewport: snapshot.viewport },
      },
    }))
    engine.flushNow()
    useViewStore.getState().setViewMode('board')
    emit('switch-board', { boardId: board.id, showCanvas: true })
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error))
  } finally {
    creatingBoard = false
  }
}
