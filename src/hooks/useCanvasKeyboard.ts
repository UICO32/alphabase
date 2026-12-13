import { useCallback, useEffect } from 'react'
import type { Node, Edge } from '@xyflow/react'
import type { HistoryEntry } from './useHistory'
import { useCardStore } from '../stores/cardStore'
import { useEditorHistoryStore } from '../stores/editorHistoryStore'
import { useViewStore } from '../stores/viewStore'
import { getEditorHandleForCard, suppressProseMirrorUndo, isProseMirrorSuppressed } from '../components/editor/utils/editorHandleRegistry'
import { useEvent } from './useEvent'
import type { CardColor } from '../types/card'

const CLIPBOARD_MIME = 'application/x-hepta-cards'

interface CopiedCard {
  color: string
  collapsed: boolean
  width?: number
  height?: number
  content: string
  title?: string
  sourceUrl?: string
}

interface UseCanvasKeyboardOptions {
  undo: (current: HistoryEntry) => HistoryEntry | null
  redo: (current: HistoryEntry) => HistoryEntry | null
  capture: () => HistoryEntry
  snapshotNow: () => void
  setNodes: (updater: Node[] | ((prev: Node[]) => Node[])) => void
  setEdges: (updater: Edge[] | ((prev: Edge[]) => Edge[])) => void
  clear: () => void
  getNodes: () => Node[]
}

export function useCanvasKeyboard({ undo, redo, setNodes, setEdges, clear, getNodes, capture, snapshotNow }: UseCanvasKeyboardOptions) {
  const restore = useCallback((step: UseCanvasKeyboardOptions['undo']) => {
    const entry = step(capture())
    if (!entry) return
    const view = useViewStore.getState()
    if (view.canvasEditingCardId) view.closeCardEditor()
    // 画布只拥有引用。跳过已从卡片库删除的卡片，不用历史正文覆盖其他画板的编辑。
    const cards = useCardStore.getState().cards
    const nodes = entry.nodes.filter(node => {
      if (node.type !== 'card') return true
      const card = cards[String(node.data.cardId ?? node.id)]
      return card && !card.deletedAt
    })
    const ids = new Set(nodes.map(node => node.id))
    setNodes(nodes.map(node => ({ ...node, selected: false })))
    setEdges(entry.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)))
  }, [capture, setNodes, setEdges])

  const handleUndo = useCallback(() => restore(undo), [restore, undo])
  const handleRedo = useCallback(() => restore(redo), [restore, redo])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrl = e.ctrlKey || e.metaKey
      if (!isCtrl || e.defaultPrevented || e.isComposing || e.altKey) return

      const key = e.key.toLowerCase()
      const isUndo = key === 'z' && !e.shiftKey
      const isRedo = (key === 'z' && e.shiftKey) || key === 'y'
      if (!isUndo && !isRedo) return

      const activeEl = document.activeElement
      // 捕获阶段判断原生历史深度。等到冒泡时，编辑器可能已经消费了最后一次撤销。
      if (activeEl?.closest('.card-blocknote-editor')) {
        if (!activeEl.closest('.react-flow__node .ProseMirror')) return
        const id = useViewStore.getState().canvasEditingCardId
        const editor = id && getEditorHandleForCard(id)
        if (!id || !editor) return
        if (!isProseMirrorSuppressed(id) && (isUndo ? editor.canUndo() : editor.canRedo())) return

        const history = useEditorHistoryStore.getState()
        const content = isUndo ? history.undoContent(id) : history.redoContent(id)
        e.preventDefault()
        e.stopPropagation()
        if (content === null) return
        useCardStore.getState().updateCard(id, { content })
        editor.setContent(content)
        suppressProseMirrorUndo(id)
        return
      }

      if (activeEl?.closest('input, textarea, [contenteditable], [role="textbox"]')) return
      // 非编辑态 → 画布撤销/重做
      e.preventDefault()
      if (isUndo) handleUndo()
      else handleRedo()
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [handleUndo, handleRedo])

  // Ctrl+C/V: 复制粘贴卡片
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrl = e.ctrlKey || e.metaKey
      if (!isCtrl) return

      const activeEl = document.activeElement
      const selection = window.getSelection()
      const hasTextSelection = selection != null && selection.type === 'Range' && selection.rangeCount > 0
      const inEditor = (activeEl && activeEl.closest('.card-blocknote-editor, .ProseMirror, .bn-editor, input, textarea, [contenteditable]')) != null
        || hasTextSelection

      if (e.key === 'c' && !inEditor) {
        const selectedNodes = getNodes().filter(n => n.selected && n.type === 'card')
        if (selectedNodes.length === 0) return

        const cardStore = useCardStore.getState()
        const copied: CopiedCard[] = []
        for (const node of selectedNodes) {
          const data = node.data as Record<string, unknown>
          const cardId = data.cardId as string
          const card = cardStore.cards[cardId]
          if (!card) continue
          copied.push({
            color: (data.color as string) || card.color || 'white',
            collapsed: (data.collapsed as boolean) ?? card.collapsed ?? false,
            width: data.width as number | undefined,
            height: data.height as number | undefined,
            content: card.content,
            title: card.title,
            sourceUrl: card.sourceUrl,
          })
        }
        if (copied.length === 0) return

        e.preventDefault()
        const json = JSON.stringify(copied)
        navigator.clipboard.write([
          new ClipboardItem({
            [CLIPBOARD_MIME]: new Blob([json], { type: CLIPBOARD_MIME }),
            'text/plain': new Blob([json], { type: 'text/plain' }),
          }),
        ]).catch(() => {})
      }

      if (e.key === 'v' && !inEditor) {
        navigator.clipboard.read().then(async (items) => {
          for (const item of items) {
            if (!item.types.includes(CLIPBOARD_MIME)) continue

            e.preventDefault()
            const blob = await item.getType(CLIPBOARD_MIME)
            const json = await blob.text()
            const copied: CopiedCard[] = JSON.parse(json)

            const cardStore = useCardStore.getState()
            const newNodes: Node[] = []

            for (let i = 0; i < copied.length; i++) {
              const src = copied[i]
              const newCardId = crypto.randomUUID()
              cardStore.addCard({
                id: newCardId,
                content: src.content,
                color: src.color as CardColor,
                collapsed: src.collapsed,
                title: src.title,
                sourceUrl: src.sourceUrl,
                createdAt: Date.now(),
              })
              newNodes.push({
                id: newCardId,
                type: 'card',
                position: { x: 20 + i * 40, y: 20 + i * 40 },
                data: {
                  cardId: newCardId,
                  color: src.color,
                  collapsed: src.collapsed,
                  width: src.width,
                  height: src.height,
                },
              })
            }
            if (newNodes.length) {
              snapshotNow()
              setNodes((nds) => [...nds, ...newNodes])
            }
            break
          }
        }).catch(() => {})
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [getNodes, setNodes, snapshotNow])

  useEvent('reinit-workspace', () => {
    clear()
    useEditorHistoryStore.getState().clearHistory()
  }, [clear])

  return { handleUndo, handleRedo }
}
