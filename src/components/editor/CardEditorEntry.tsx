import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type Ref,
} from 'react'
import { useCardStore } from '../../stores/cardStore'
import { CardBlockNoteEditor, type BlockNoteEditorHandle, type BlockNoteEditorProps } from './BlockNoteEditor'
import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'
import {
  createEditorEntryState,
  editorEntryReducer,
} from './editorEntryTransition'
import { editorElementSnapshot, editorTrace } from './editorTrace'
import { EMPTY_CARD_PREVIEW, sanitizePreviewHTML } from '../../converters/previewSanitizer'
import './card-blocknote-editor.css'

interface CardEditorEntryProps extends Omit<BlockNoteEditorProps, 'onReady'> {
  entryKey: string
  previewHTML?: string
  editorRef?: Ref<BlockNoteEditorHandle>
  mountEditor?: boolean
  revealAfterPaint?: boolean
  revealBlockId?: string
}

export function CardEditorEntry({
  entryKey,
  previewHTML,
  editorRef,
  mountEditor = true,
  revealAfterPaint = false,
  revealBlockId,
  ...editorProps
}: CardEditorEntryProps) {
  const [state, dispatch] = useReducer(editorEntryReducer, entryKey, createEditorEntryState)
  const activeKeyRef = useRef(entryKey)
  const frameRef = useRef<number | null>(null)
  const revealTokenRef = useRef(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const traceLabel = editorProps.debugTraceLabel

  activeKeyRef.current = entryKey
  // 画布在同一次提交内挂载并定位。弹窗和侧栏仍保留预览，等待布局完成。
  const inline = !!editorProps.onCanvasMount
  const effectivePhase = inline ? 'interactive' : state.entryKey === entryKey ? state.phase : 'mounting'
  const showPreview = effectivePhase !== 'interactive'

  useEffect(() => {
    if (!revealBlockId || effectivePhase !== 'interactive') return
    const block = rootRef.current?.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(revealBlockId)}"]`)
    const content = block?.querySelector<HTMLElement>('.bn-block-content')
    if (!content) return
    content.scrollIntoView({ block: 'center', inline: 'nearest' })
    content.dataset.searchMatchHighlight = 'true'
    const timer = window.setTimeout(() => delete content.dataset.searchMatchHighlight, 1600)
    return () => {
      window.clearTimeout(timer)
      delete content.dataset.searchMatchHighlight
    }
  }, [effectivePhase, entryKey, revealBlockId])

  const sanitizedPreviewHTML = useMemo(() => {
    // interactive 后 preview 层已隐藏（编辑内容由 ProseMirror 接管），
    // 不再需要为整卡做 renderBlocksToHTML + DOMPurify——打字落盘每 400ms
    // 触发一次 useMemo 重算，这里 O(1) 直接返回，避免大卡片同步转换卡顿。
    if (!showPreview) return ''
    const cardId = editorProps.cardId
    const raw = previewHTML
      || (cardId ? useCardStore.getState().getPreviewHTML(cardId) : '')
      || EMPTY_CARD_PREVIEW
    return sanitizePreviewHTML(raw)
  }, [showPreview, editorProps.cardId, editorProps.content, previewHTML])
  useEffect(() => {
    if (!traceLabel) return
    editorTrace(traceLabel, 'editor-entry-phase-committed', {
      effectivePhase,
      mountEditor,
      snapshot: editorElementSnapshot(rootRef.current),
    })
  }, [effectivePhase, mountEditor, traceLabel])

  useEffect(() => {
    if (inline) return
    dispatch({ type: 'reset', entryKey })
    return () => {
      revealTokenRef.current += 1
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current)
        frameRef.current = null
      }
    }
  }, [entryKey, inline])

  const handleReady = useCallback(() => {
    const readyKey = entryKey
    const revealToken = ++revealTokenRef.current
    if (traceLabel) {
      editorTrace(traceLabel, 'editor-entry-on-ready-received', {
        entryKey: readyKey,
        revealToken,
        snapshot: editorElementSnapshot(rootRef.current),
      })
    }
    dispatch({ type: 'ready', entryKey: readyKey })

    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    const commitInteractive = (afterPaint: boolean) => {
      dispatch({ type: 'interactive', entryKey: readyKey })
      editorTrace(traceLabel, 'editor-entry-interactive-dispatched', { revealToken, afterPaint })
    }
    const reveal = () => {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null
        if (activeKeyRef.current !== readyKey || revealTokenRef.current !== revealToken) return
        if (!revealAfterPaint) {
          commitInteractive(false)
          return
        }

        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = null
          if (activeKeyRef.current !== readyKey || revealTokenRef.current !== revealToken) return
          commitInteractive(true)
        })
      })
    }

    if (revealAfterPaint && typeof document !== 'undefined' && document.fonts) {
      void document.fonts.ready.then(() => {
        if (activeKeyRef.current !== readyKey || revealTokenRef.current !== revealToken) return
        editorTrace(traceLabel, 'editor-entry-fonts-ready', {
          fontStatus: document.fonts.status,
          revealToken,
        })
        reveal()
      })
    } else {
      reveal()
    }
  }, [entryKey, revealAfterPaint, traceLabel])

  return (
    <div
      ref={rootRef}
      className="card-editor-entry nodrag"
      data-editor-entry-phase={effectivePhase}
      onPointerDown={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      {showPreview && (
        <div
          aria-hidden="true"
          className="card-editor-entry__preview bn-editor bn-default-styles card-preview-native"
          dangerouslySetInnerHTML={{ __html: sanitizedPreviewHTML }}
        />
      )}
      <div className="card-editor-entry__editor">
        {mountEditor && (
          <CardBlockNoteEditor
            ref={editorRef}
            {...editorProps}
            onReady={inline ? undefined : handleReady}
          />
        )}
      </div>
    </div>
  )
}
