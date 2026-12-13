import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { SAVE_DEBOUNCE_MS } from '../../converters/richTextUtils'
import {
  annotationContentToText,
  annotationTextToContent,
} from '../../utils/annotationContent'
import type { AnnotationAlign } from '../../types/card'

export interface AnnotationEditorHandle {
  measureWidth: () => number
  blur: () => void
}

export interface AnnotationEditorProps {
  content: string
  onChange: (content: string) => void
  onFocus?: () => void
  onFinish?: () => void
  onBlur?: (finalContent: string) => void
  align: AnnotationAlign
  editable?: boolean
}

/**
 * Text annotations deliberately use a native textarea instead of BlockNote.
 * They need plain multiline text, immediate caret placement and content-sized
 * height; mounting a block editor here adds paragraph layout and focus races.
 */
export const AnnotationEditor = forwardRef<AnnotationEditorHandle, AnnotationEditorProps>(
  function AnnotationEditor(
    { content, onChange, onFocus, onFinish, onBlur, align, editable = true },
    ref,
  ) {
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const [value, setValue] = useState(() => annotationContentToText(content))
    const valueRef = useRef(value)
    const dirtyRef = useRef(false)
    const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange

    const flushPending = useCallback(() => {
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }
      const finalContent = annotationTextToContent(valueRef.current)
      if (dirtyRef.current) {
        dirtyRef.current = false
        onChangeRef.current(finalContent)
      }
      return finalContent
    }, [])

    useImperativeHandle(ref, () => ({
      measureWidth: () => {
        const textarea = textareaRef.current
        if (!textarea) return 0
        // 按实际字体测量最长硬换行，scrollWidth 不受画布缩放影响。
        textarea.classList.add('annotation-textarea--measure')
        const width = textarea.scrollWidth
        textarea.classList.remove('annotation-textarea--measure')
        return width
      },
      blur: () => {
        const textarea = textareaRef.current
        if (textarea && document.activeElement === textarea) {
          textarea.blur()
          return
        }
        onBlur?.(flushPending())
      },
    }), [flushPending, onBlur])

    useLayoutEffect(() => {
      const textarea = textareaRef.current
      if (!editable || !textarea || document.activeElement === textarea) return
      textarea.focus({ preventScroll: true })
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    }, [editable])

    useEffect(() => {
      const textarea = textareaRef.current
      if (textarea && document.activeElement === textarea) return
      const nextValue = annotationContentToText(content)
      if (nextValue === valueRef.current) return
      valueRef.current = nextValue
      setValue(nextValue)
    }, [content])

    useEffect(() => () => {
      if (pendingTimerRef.current !== null) clearTimeout(pendingTimerRef.current)
      if (dirtyRef.current) onChangeRef.current(annotationTextToContent(valueRef.current))
    }, [])

    const handleChange = useCallback((event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const nextValue = event.target.value
      valueRef.current = nextValue
      dirtyRef.current = true
      setValue(nextValue)
      if (pendingTimerRef.current !== null) clearTimeout(pendingTimerRef.current)
      pendingTimerRef.current = setTimeout(() => {
        pendingTimerRef.current = null
        if (!dirtyRef.current) return
        dirtyRef.current = false
        onChangeRef.current(annotationTextToContent(valueRef.current))
      }, SAVE_DEBOUNCE_MS)
    }, [])

    const handleBlur = useCallback(() => {
      onBlur?.(flushPending())
    }, [flushPending, onBlur])

    const handleClick = (event: React.MouseEvent<HTMLTextAreaElement>) => {
      event.stopPropagation()
      if (editable) return
      // React Flow 超过拖动阈值会消费 click。只在真正单击后交出焦点。
      const area = event.currentTarget
      const hit = area.ownerDocument.caretPositionFromPoint?.(event.clientX, event.clientY)
      const offset = hit?.offsetNode === area ? hit.offset : area.value.length
      area.focus({ preventScroll: true })
      area.setSelectionRange(offset, offset)
    }

    const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // 保留浏览器的文本撤销、选字和输入法处理，避免触发画布级快捷键。
      event.stopPropagation()
      if (event.nativeEvent.isComposing) return
      if (event.key !== 'Escape' && !(event.key === 'Enter' && (event.metaKey || event.ctrlKey))) return
      event.preventDefault()
      event.currentTarget.blur()
      onFinish?.()
    }, [onFinish])

    return (
      <textarea
        ref={textareaRef}
        className={editable ? 'annotation-textarea nodrag nopan nowheel' : 'annotation-textarea'}
        value={value}
        readOnly={!editable}
        rows={1}
        tabIndex={editable ? 0 : -1}
        spellCheck
        aria-label="文本注释"
        onChange={handleChange}
        onFocus={onFocus}
        onMouseDownCapture={event => {
          if (!editable && event.button === 0) event.preventDefault()
        }}
        onClick={handleClick}
        onDoubleClick={event => event.stopPropagation()}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        style={{
          textAlign: align,
          fontSize: 'var(--anno-font-size, 14px)',
        }}
      />
    )
  },
)
