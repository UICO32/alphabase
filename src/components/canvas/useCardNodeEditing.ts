import { useCallback, useEffect, useRef } from 'react'
import type { Node } from '@xyflow/react'
import { useEditorHistoryStore } from '../../stores/editorHistoryStore'
import { useCardStore, type GlobalCard } from '../../stores/cardStore'
import { useViewStore } from '../../stores/viewStore'
import { registerEditorHandle, clearProseMirrorSuppression } from '../editor/utils/editorHandleRegistry'
import { captureCaret, capturePreviewSelection, type EditorFocusIntent } from '../../utils/caretScan'
import type { BlockNoteEditorHandle } from '../editor/BlockNoteEditor'

type UpdateCard = (id: string, props: Partial<GlobalCard>) => void

export interface BeginEditingOptions extends EditorFocusIntent {
  /** 点击时仍可见的 preview 元素，用浏览器原生命中测试获取光标位置 */
  previewElement?: HTMLElement | null
}

interface UseCardNodeEditingArgs {
  cardId: string
  updateCard: UpdateCard
  /** 取消其他节点选中用（编辑聚焦 = 单选语义） */
  setNodes: (nodes: Node[] | ((nds: Node[]) => Node[])) => void
}

export function takeEditorFocusIntent(
  ref: { current: EditorFocusIntent | null },
) {
  const intent = ref.current
  ref.current = null
  return intent
}

export function useCardNodeEditing({
  cardId,
  updateCard,
  setNodes,
}: UseCardNodeEditingArgs) {
  const isEditing = useViewStore(s => s.canvasEditingCardId === cardId)
  const editorRef = useRef<BlockNoteEditorHandle>(null)
  const clickCoordsRef = useRef<EditorFocusIntent | null>(null)

  const trackFirstInput = useViewStore(s => s.autoEditCardId === cardId && !s.autoEditCardHasUserInput)

  useEffect(() => {
    if (!isEditing) return
    return () => registerEditorHandle(cardId, null)
  }, [cardId, isEditing])

  const beginEditingAt = useCallback((coords?: BeginEditingOptions) => {
    const x = coords?.x ?? 0
    const y = coords?.y ?? 0
    const appendParagraph = coords?.appendParagraph
    const anchor = !appendParagraph && coords?.previewElement
      ? captureCaret(coords.previewElement, x, y)
      : coords?.anchor
    const selection = coords?.previewElement && capturePreviewSelection(coords.previewElement)
    clickCoordsRef.current = selection ? { x, y, ...selection } : { x, y, anchor, appendParagraph }
    useViewStore.getState().beginCanvasEdit(cardId)
  }, [cardId])

  const handleContentChange = useCallback(
    (content: string) => {
      clearProseMirrorSuppression(cardId)
      updateCard(cardId, { content })
    },
    [cardId, updateCard],
  )

  const handleUserInput = useCallback(() => {
    useViewStore.getState().markAutoEditCardInput(cardId)
  }, [cardId])

  const handleEditorFocus = useCallback(() => {
    const content = useCardStore.getState().cards[cardId]?.content
    if (content) useEditorHistoryStore.getState().recordSnapshot(cardId, content)
    useViewStore.getState().setEditingCardId(cardId)
    // 编辑聚焦 = 单选语义：取消其他节点的选中。
    // 否则多选后点击某张卡进入编辑（或点击编辑器内部移动光标）时，
    // 其他节点仍保持 selected → 多选误判 → 本卡选中态被隐藏（显示编辑态
    // 黑边框）+ 外部出现整体缩放框（蓝框）。
    setNodes(nds => {
      const others = (node: Node) => node.selected && node.data.cardId !== cardId
      return nds.some(others) ? nds.map(n => others(n) ? { ...n, selected: false } : n) : nds
    })
  }, [cardId, setNodes])

  const handleEditorBlur = useCallback(() => {
    const content = useCardStore.getState().cards[cardId]?.content
    if (content) useEditorHistoryStore.getState().recordSnapshot(cardId, content)
    // 当前编辑卡失焦 → 清空全局编辑卡标记，让 zIndex 恢复、其他挂载中的编辑器
    // 也能感知焦点归属已失效
    if (useViewStore.getState().editingCardId === cardId) {
      useViewStore.getState().setEditingCardId(null)
    }
    // 编辑期间预览刻意复用旧值（cardStore.getPreviewHTML）。退出编辑后在空闲
    // 时机刷新预览，避免大卡片在失焦瞬间同步序列化和消毒造成数百毫秒长任务；
    // 生成结果只有在正文仍是同一版本时才会替换旧预览。
    useCardStore.getState().schedulePreviewHTMLRefresh(cardId)
  }, [cardId])

  const handleCanvasMount = useCallback(() => {
    const editor = editorRef.current
    if (!editor) return
    if (useViewStore.getState().canvasEditingCardId !== cardId) return
    registerEditorHandle(cardId, editor)
    const coords = takeEditorFocusIntent(clickCoordsRef)
    try {
      if (coords) editor.focusAtCoords(coords)
      else editor.focus()
    } catch {
      // 坐标定位/聚焦失败不阻塞编辑：兜底聚焦到编辑器默认位置，
      // 避免编辑器从未获得焦点 → 失焦事件不触发 → 编辑态残留（黑色边框）
      try { editor.focus() } catch { /* ignore */ }
    }
  }, [cardId])

  return {
    isEditing,
    editorRef,
    beginEditingAt,
    handleCanvasMount,
    handleContentChange,
    handleUserInput: trackFirstInput ? handleUserInput : undefined,
    handleEditorFocus,
    handleEditorBlur,
  }
}
