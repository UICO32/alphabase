import { useCallback, useRef } from 'react'
import { type Node } from '@xyflow/react'
import { useCardStore } from '../stores/cardStore'
import { useViewStore } from '../stores/viewStore'
import { useLibraryStore } from '../stores/libraryStore'
import { DEFAULT_CARD_WIDTH, DEFAULT_CARD_HEIGHT, DEFAULT_CARD_CONTENT } from '../types/card'

interface UseCanvasDoubleClickOptions {
  setNodes: (nodes: Node[] | ((prev: Node[]) => Node[])) => void
  reactFlowInstance: React.RefObject<import('@xyflow/react').ReactFlowInstance | null>
  snapshotNow: () => void
}

export function useCanvasDoubleClick({ setNodes, reactFlowInstance, snapshotNow }: UseCanvasDoubleClickOptions) {
  const addCard = useCardStore((s) => s.addCard)

  // Track whether the last mousedown was on a card/frame — if so, the dblclick
  // is a "card → blank" or "blank → card" double-click and should not create a card.
  const lastClickOnNode = useRef(false)
  const nodeSelector = '.frame-node, .card-node-default, .text-anno-node, .media-node'

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    lastClickOnNode.current = !!(e.target as HTMLElement).closest(nodeSelector)
  }, [])

  const handleDoubleClick = useCallback((event: React.MouseEvent) => {
    if (useLibraryStore.getState().isZoomPreviewVisible) return
    // Either click of the dblclick landed on a card/frame — ignore
    if (lastClickOnNode.current || (event.target as HTMLElement).closest(nodeSelector)) return

    const instance = reactFlowInstance.current
    if (!instance) return

    snapshotNow()

    const position = instance.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    })

    const cardId = crypto.randomUUID()
    const color = 'white'

    addCard({
      id: cardId,
      boardOnly: true,
      content: DEFAULT_CARD_CONTENT,
      color,
      createdAt: Date.now(),
    })

    setNodes((nds) => [
      ...nds,
      {
        id: cardId,
        type: 'card',
        position: { x: position.x - 16, y: position.y - 45 },
        // 首次测量前 React Flow 会隐藏尺寸未知的节点，隐藏时 focus() 无效。
        initialWidth: DEFAULT_CARD_WIDTH,
        initialHeight: DEFAULT_CARD_HEIGHT,
        data: { cardId, color, width: DEFAULT_CARD_WIDTH, thought: 'auto' },
      },
    ])

    useViewStore.getState().beginCanvasEdit(cardId, true)
  }, [setNodes, addCard, reactFlowInstance, snapshotNow])

  return { handleDoubleClick, handleMouseDown }
}
