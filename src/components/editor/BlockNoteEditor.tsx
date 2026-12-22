import { useEffect, useLayoutEffect, useRef, useCallback, forwardRef, useImperativeHandle, type ForwardedRef } from 'react'
import { dropCursor } from '@tiptap/pm/dropcursor'
import { CardBlockTools } from './CardBlockTools'
import { createPortal } from 'react-dom'
import { TextSelection } from '@tiptap/pm/state'
import { Fragment, type Slice } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { undoDepth, redoDepth } from 'prosemirror-history'
import { on } from '../../stores/eventBus'
import { useViewStore } from '../../stores/viewStore'
import { prepareCardPreview } from '../../stores/cardStore'
import { clearProseMirrorSuppression } from './utils/editorHandleRegistry'
import { useCreateBlockNote } from '@blocknote/react'
import { BlockNoteView } from '@blocknote/mantine'
import { blockToNode, type PartialBlock } from '@blocknote/core'
import './card-blocknote-editor.css'
import { ImageToolbar } from './ImageToolbar'
import { CardFormattingToolbar } from './CardFormattingToolbar'
import { CardSlashMenu } from './CardSlashMenu'
import { CardMentionMenu } from './CardMentionMenu'
import { TagSuggestionMenu } from './TagSuggestionMenu'
import { useImageColumnDrop } from './useImageColumnDrop'
import { usePosAtCoordsScalePatch } from './usePosAtCoordsScalePatch'
import { editorElementSnapshot, editorTrace } from './editorTrace'
import { usePanelStore } from '../../stores/panelStore'
import { useLibraryStore } from '../../stores/libraryStore'
import { isImageFile } from '../../utils/fileUtils'
import { storeImageFileForWorkspace } from '../../media/imagePipeline'
import { isMarkdown } from './utils/markdownDetect'
import { showToast } from '../../utils/toast'
import {
  isReadableImageUrl,
  readClipboardImageFiles,
  parseContentToBlocks,
  withoutEmptyCardTitle,
  toComparableJson,
  SAVE_DEBOUNCE_MS
} from '../../converters/richTextUtils'
import { cardSchema } from './blocknoteSchema'
import { nativeCaret, resolveCaret, type EditorFocusIntent } from '../../utils/caretScan'
import { generateBlockId, planLargePasteSlice } from './utils/pasteBlockIds'

export interface BlockNoteEditorHandle {
  focus: () => void
  blur: () => void
  setEditable: (editable: boolean) => void
  focusAtCoords: (point: EditorFocusIntent) => void
  canUndo: () => boolean
  canRedo: () => boolean
  setContent: (contentJson: string) => void
}

export interface BlockNoteEditorProps {
  content: string
  onChange: (content: string) => void
  onReady?: () => void
  onCanvasMount?: () => void
  onUserInput?: () => void
  onBlockLayout?: (isLightText: boolean, hasThreeBlocks: boolean) => void
  onRevealOverflow?: () => void
  onFocus?: () => void
  onBlur?: () => void
  theme?: 'light' | 'dark'
  editable?: boolean
  enforceInitialHeading?: boolean
  onNavigateToCard?: (cardId: string) => void
  onTagClick?: (tagName: string) => void
  cardId?: string
  debugTraceLabel?: string
}

export type CardSelectAllStage = 0 | 1

type CardSelectAllShortcutLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey'>

export function isCardSelectAllShortcut(event: CardSelectAllShortcutLike) {
  return (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a'
}

export function getCardSelectAllDecision(currentBlockText: string, stage: CardSelectAllStage) {
  if (currentBlockText.trim().length === 0 || stage === 1) {
    return { selection: 'card' as const, nextStage: 0 as const }
  }

  return { selection: 'block' as const, nextStage: 1 as const }
}

export function resetCardSelectAllStage(_stage: CardSelectAllStage): CardSelectAllStage {
  return 0
}

type RequestFrame = (callback: FrameRequestCallback) => number
type CancelFrame = (handle: number) => void

export function scheduleEditorReadyAfterLayout(
  requestFrame: RequestFrame,
  cancelFrame: CancelFrame,
  onReady: () => void,
) {
  let active = true
  const frameId = requestFrame(() => {
    if (!active) return
    active = false
    onReady()
  })

  return () => {
    if (active) cancelFrame(frameId)
    active = false
  }
}

function getProseMirrorView(editor: unknown) {
  return (editor as { prosemirrorView?: EditorView }).prosemirrorView
}

type DocumentReplacingEditor = { pmSchema: Parameters<typeof blockToNode>[1] }

/**
 * 整篇替换卡片内容，用单个 ReplaceStep 完成。
 *
 * 原实现是 `editor.replaceBlocks(全部块 id, 新块)`：BlockNote 内部给每个待删块各发一步
 * `tr.delete`，3000 块就是 3000 步事务，UniqueID/autolink 的 appendTransaction 再对
 * 这条 N 步事务做 O(N²) 映射。实测「粘贴大文本 → 退出编辑 → 重新进入 → 撤销」
 * 的卡片级快照撤销卡 904ms。这里直接替换 doc 下唯一的 blockGroup 子节点，事务恒定 1 步。
 */
function replaceDocumentBlocks(editor: DocumentReplacingEditor, blocks: PartialBlock<any, any, any>[]): void {
  const pm = getProseMirrorView(editor)
  if (!pm || pm.state.doc.content.size === 0 || blocks.length === 0) return
  const doc = pm.state.doc
  const nodes = blocks.map((block) => blockToNode(block, editor.pmSchema))
  const content = Fragment.from(nodes)
  // doc 的 content 表达式是单个 blockGroup：替换它的子节点，位置区间为 [1, doc.content.size - 1]
  const range: [number, number] = doc.firstChild?.type.name === 'blockGroup'
    ? [1, doc.content.size - 1]
    : [0, doc.content.size]
  pm.dispatch(pm.state.tr.replaceWith(range[0], range[1], content).setMeta('addToHistory', false))
}

/**
 * 大粘贴快速路径：补齐切片里块级节点的 id，用单个事务完成插入。
 *
 * 原生路径下 BlockNote 的 UniqueID 插件会在 appendTransaction 里为每个缺 id 的块
 * 单独 setNodeMarkup，产生 N 步事务；autolink 插件随后对这条 N 步事务做
 * combineTransactionSteps + getChangedRanges，复杂度 O(N²)。实测粘贴 4000 段文本
 * 一次卡 2.7s，撤销再多卡 2s。这里一次把 id 建好，UniqueID 无步可加，撤销也回到
 * 单步事务。小粘贴（低于阈值）返回 false，行为与原生路径完全一致。
 *
 * 事务构造与 metas 对齐 prosemirror-view 的 doPaste。
 */
function pasteLargeSliceWithAssignedIds(view: EditorView, slice: Slice): boolean {
  const rewritten = planLargePasteSlice(slice, view.state.schema, generateBlockId)
  if (!rewritten) return false

  const singleNode = rewritten.openStart === 0
    && rewritten.openEnd === 0
    && rewritten.content.childCount === 1
    ? rewritten.content.firstChild
    : null
  const tr = singleNode
    ? view.state.tr.replaceSelectionWith(singleNode, false)
    : view.state.tr.replaceSelection(rewritten)
  view.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'))
  return true
}

const CardBlockNoteEditorInner = (
  { content, onChange, onReady, onCanvasMount, onUserInput, onBlockLayout, onRevealOverflow, onFocus, onBlur, theme = 'light', editable = true, enforceInitialHeading = false, onNavigateToCard, onTagClick, cardId, debugTraceLabel }: BlockNoteEditorProps,
  ref: ForwardedRef<BlockNoteEditorHandle>
) => {
    const initialContent = useRef<unknown[] | undefined>(undefined)
    const isFirstRender = useRef(true)
    const isNewCardRef = useRef(false)
    const containerRef = useRef<HTMLDivElement>(null)
    const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const dirtyRef = useRef(false)
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange
    const onUserInputRef = useRef(onUserInput)
    onUserInputRef.current = onUserInput
    const didNotifyUserInputRef = useRef(false)
    const onBlockLayoutRef = useRef(onBlockLayout)
    onBlockLayoutRef.current = onBlockLayout
    const lastBlockLayoutRef = useRef<{ isLightText: boolean; hasThreeBlocks: boolean } | undefined>(undefined)
    const onReadyRef = useRef(onReady)
    onReadyRef.current = onReady
    const didNotifyReadyRef = useRef(false)
    const selectAllStepRef = useRef<CardSelectAllStage>(0)
    const appliedContentRef = useRef(content)
    const initialTraceDetailsRef = useRef({ contentLength: content.length })

    if (isFirstRender.current) {
      const blocks = parseContentToBlocks(content)
      isNewCardRef.current = Boolean(cardId && useViewStore.getState().autoEditCardId === cardId)
      initialContent.current = blocks && cardId && !isNewCardRef.current ? withoutEmptyCardTitle(blocks) : blocks
      isFirstRender.current = false
    }

    const getWorkspacePath = () => localStorage.getItem('hepta-last-workspace-path')

    const uploadFile = useCallback(async (file: File) => {
      if (file.type && !isImageFile(file)) {
        throw new Error('Only image paste is supported inside cards for now.')
      }
      return await storeImageFileForWorkspace(getWorkspacePath(), file)
    }, [])

    const editor = useCreateBlockNote({
      schema: cardSchema,
      // 随想按实际输入的段落切换形态，标题后不预先插入空白段落。
      trailingBlock: !onBlockLayout,
      initialContent: initialContent.current as Parameters<typeof useCreateBlockNote>[0] extends { initialContent?: infer T } ? T : never,
      uploadFile,
      dropCursor: () => dropCursor({
        color: 'var(--line-active, #3b82f6)',
        width: 3,
      }),
      _tiptapOptions: {
        editorProps: {
          handlePaste: (view, _event, slice) => pasteLargeSliceWithAssignedIds(view, slice),
        },
      },
      pasteHandler: ({ event, defaultPasteHandler }) => {
        const clipboardData = event.clipboardData
        if (!clipboardData) return false

        const isPlainTextPaste = (event as unknown as { shiftKey: boolean }).shiftKey

        const fallbackPaste = () => defaultPasteHandler({
          prioritizeMarkdownOverHTML: false,
          plainTextAsMarkdown: false,
        })

        const insertImages = async (files: File[]) => {
          const imageUrls: string[] = []

          for (const file of files) {
            imageUrls.push(await storeImageFileForWorkspace(getWorkspacePath(), file))
          }

          if (imageUrls.length === 0) {
            fallbackPaste()
            return
          }

          const imageBlocks = imageUrls.map((url) => ({
            type: 'image' as const,
            props: { url },
          }))

          let anchorBlock = editor.document[editor.document.length - 1]
          try {
            anchorBlock = editor.getTextCursorPosition().block ?? anchorBlock
          } catch {
            // Fall back to the last document block when there is no text cursor yet.
          }

          if (!anchorBlock) {
            fallbackPaste()
            return
          }

          const insertedBlocks = editor.insertBlocks(imageBlocks, anchorBlock, 'after')
          const lastInsertedBlock = insertedBlocks[insertedBlocks.length - 1]
          if (!lastInsertedBlock) return

          const [paragraph] = editor.insertBlocks([{ type: 'paragraph' }], lastInsertedBlock, 'after')
          if (paragraph) editor.setTextCursorPosition(paragraph, 'start')
        }

        const hasImageFileItem = Array.from(clipboardData.items).some((item) => item.kind === 'file' && item.type.startsWith('image/'))
          || Array.from(clipboardData.files).some((file) => isImageFile(file))

        if (hasImageFileItem) {
          return fallbackPaste()
        }

        const html = clipboardData.getData('text/html')
        if (!html) {
          const plainText = clipboardData.getData('text/plain')
          if (plainText && !isPlainTextPaste && isMarkdown(plainText)) {
            editor.pasteMarkdown(plainText)
            showToast('已将 Markdown 转换为富文本，Ctrl+Shift+V 粘贴纯文本', 3000)
            return true
          }
          return fallbackPaste()
        }

        const parser = new DOMParser()
        const doc = parser.parseFromString(html, 'text/html')
        const imageUrls = Array.from(doc.querySelectorAll('img'))
          .map((img) => img.getAttribute('src')?.trim())
          .filter((src): src is string => Boolean(src))

        if (imageUrls.length === 0) {
          return fallbackPaste()
        }

        const hasOnlyImages = !!doc.body.children.length && Array.from(doc.body.children).every((node) => node.tagName.toLowerCase() === 'img')
        const hasUnreadableImages = imageUrls.some((url) => !isReadableImageUrl(url))

        if (!hasUnreadableImages || !hasOnlyImages) {
          return fallbackPaste()
        }

        void readClipboardImageFiles()
          .then((files) => {
            if (files.length === 0) {
              fallbackPaste()
              return
            }
            return insertImages(files)
          })
          .catch(() => {
            fallbackPaste()
          })

        return true
      },
    })

    useEffect(() => {
      if (!debugTraceLabel) return
      const root = containerRef.current?.closest<HTMLElement>('.card-editor-entry') ?? null
      editorTrace(debugTraceLabel, 'blocknote-mounted', {
        cardId,
        contentLength: initialTraceDetailsRef.current.contentLength,
        documentBlocks: editor.document.length,
        snapshot: editorElementSnapshot(root),
      })
      return () => editorTrace(debugTraceLabel, 'blocknote-unmounted', { cardId })
    }, [cardId, debugTraceLabel, editor])

    useImperativeHandle(ref, () => ({
      focus: () => {
        getProseMirrorView(editor)?.focus()
      },
      blur: () => {
        (editor as { blur?: () => void }).blur?.()
      },
      setEditable: (nextEditable: boolean) => {
        editor.isEditable = nextEditable
      },
      focusAtCoords: ({ x, y, anchor, appendParagraph }) => {
        const pm = getProseMirrorView(editor)
        if (!pm?.dom.isConnected || pm.composing) return
        if (appendParagraph) {
          const blocks = editor.document
          const last = blocks[blocks.length - 1]
          if (last) {
            const emptyParagraph = last.type === 'paragraph' && last.content.length === 0 && last.children.length === 0
            const paragraph = emptyParagraph ? last : editor.insertBlocks([{ type: 'paragraph' }], last, 'after')[0]
            if (paragraph) editor.setTextCursorPosition(paragraph, 'start')
          }
          pm.focus()
          return
        }
        let pos: number | undefined
        try {
          const hit = (anchor && resolveCaret(pm.dom, anchor)) ?? nativeCaret(pm.dom, x, y)
          if (hit) pos = pm.posAtDOM(hit.node, hit.offset)
        } catch { /* 非文档节点交给 ProseMirror 命中 */ }
        try {
          pos ??= pm.posAtCoords({ left: x, top: y })?.pos
          if (pos != null) {
            const start = pm.state.doc.resolve(pos)
            pm.dispatch(pm.state.tr.setSelection(TextSelection.near(start)))
          }
        } finally {
          pm.focus()
        }
      },
      canUndo: () => {
        const pm = getProseMirrorView(editor)
        if (!pm) return false
        return undoDepth(pm.state) > 0
      },
      canRedo: () => {
        const pm = getProseMirrorView(editor)
        if (!pm) return false
        return redoDepth(pm.state) > 0
      },
      setContent: (contentJson: string) => {
        appliedContentRef.current = contentJson
        const nextBlocks = parseContentToBlocks(contentJson)
        const replacement = nextBlocks && nextBlocks.length > 0
          ? nextBlocks
          : [{ type: 'paragraph' }]
        replaceDocumentBlocks(editor, replacement as PartialBlock[])
        // 历史回放已经更新 store，不能再通过防抖把它当作一次新输入。
        dirtyRef.current = false
      },
    }))

    const reorderedRef = useRef(false)
    const isCanvasEditor = Boolean(onCanvasMount)
    const headingLayoutRef = useRef('')
    // 只在挂载和保存时比较标题，避免每次按键都计算整个文档的差异。
    const headingLayout = useCallback((blocks: typeof editor.document) => {
      const headings: string[] = []
      const visit = (items: typeof blocks) => {
        for (const block of items) {
          if (block.type === 'heading') headings.push(`${block.id}:${block.props.level}`)
          if (block.children.length) visit(block.children)
        }
      }
      visit(blocks)
      return headings.join('|')
    }, [])
    const flushPending = useCallback(() => {
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }
      if (dirtyRef.current) {
        dirtyRef.current = false
        const blocks = editor.document
        const next = JSON.stringify(blocks)
        const layout = isCanvasEditor ? headingLayout(blocks) : ''
        const headingChanged = layout !== headingLayoutRef.current
        headingLayoutRef.current = layout
        appliedContentRef.current = next
        // 新卡的旧预览为空，退出编辑时也需要立即显示正文。
        if (reorderedRef.current || headingChanged || (isCanvasEditor && isNewCardRef.current)) {
          reorderedRef.current = false
          prepareCardPreview(next)
          isNewCardRef.current = false
        }
        onChangeRef.current(next)
      }
    }, [editor, headingLayout, isCanvasEditor])

    useEffect(() => {
      if (!onReadyRef.current || didNotifyReadyRef.current) return
      return scheduleEditorReadyAfterLayout(
        requestAnimationFrame,
        cancelAnimationFrame,
        () => {
          if (didNotifyReadyRef.current) return
          didNotifyReadyRef.current = true
          if (debugTraceLabel) {
            const root = containerRef.current?.closest<HTMLElement>('.card-editor-entry') ?? null
            editorTrace(debugTraceLabel, 'blocknote-ready-layout-frame-fired', {
              documentBlocks: editor.document.length,
              snapshot: editorElementSnapshot(root),
            })
          }
          onReadyRef.current?.()
        },
      )
    }, [debugTraceLabel, editor])

    // 收起时继续编辑同一篇文档。光标或选区进入第三块时，先露出后文。
    useLayoutEffect(() => {
      if (!onRevealOverflow) return
      return editor.onSelectionChange(() => {
        const state = getProseMirrorView(editor)?.state
        const group = state?.doc.firstChild
        if (!state || !group || group.childCount < 3) return
        const end = 1 + group.child(0).nodeSize + group.child(1).nodeSize
        if (state.selection.to > end) onRevealOverflow()
      })
    }, [editor, onRevealOverflow])

    const handleChange = useCallback(() => {
      if (cardId) clearProseMirrorSuppression(cardId)
      // 原生 input 捕获不到 ProseMirror 接管的粘贴、图片和自定义行内节点。
      // 只在新空卡首次产生内容时检查，正常打字不读取整篇文档。
      if (onUserInputRef.current && !didNotifyUserInputRef.current) {
        const doc = getProseMirrorView(editor)?.state.doc
        // 空表格也是用户显式插入的内容，离开新卡时应保留。
        if (doc && (/[^\s\u200b\ufeff]/.test(doc.textBetween(0, doc.content.size, '', '\ufffc')) ||
          editor.document.some(block => block.type === 'table'))) {
          didNotifyUserInputRef.current = true
          onUserInputRef.current()
        }
      }
      if (onBlockLayoutRef.current) {
        const group = getProseMirrorView(editor)?.state.doc.firstChild
        // 用顶层块结构判定显示密度，按键时无需将所有行内内容转换成 BlockNote 数据。
        const blockGroup = group?.type.name === 'blockGroup' ? group : undefined
        const blocks = blockGroup ? undefined : editor.document
        const count = blockGroup?.childCount ?? blocks?.length ?? 0
        const hasThreeBlocks = count >= 3
        let isLightText = !hasThreeBlocks
        for (let i = 0; i < count && isLightText; i++) {
          const node = blockGroup?.child(i)
          const type = node?.type.name === 'blockContainer' ? node.firstChild?.type.name : node?.type.name ?? blocks?.[i]?.type
          isLightText = type === 'heading' || type === 'paragraph'
        }
        const last = lastBlockLayoutRef.current
        if (!last || last.isLightText !== isLightText || last.hasThreeBlocks !== hasThreeBlocks) {
          lastBlockLayoutRef.current = { isLightText, hasThreeBlocks }
          onBlockLayoutRef.current(isLightText, hasThreeBlocks)
        }
      }
      dirtyRef.current = true
      if (pendingTimerRef.current !== null) clearTimeout(pendingTimerRef.current)
      pendingTimerRef.current = setTimeout(flushPending, SAVE_DEBOUNCE_MS)
    }, [cardId, editor, flushPending])

    useLayoutEffect(() => {
      if (isCanvasEditor) headingLayoutRef.current = headingLayout(editor.document)
      const unsub = editor.onChange(handleChange)
      const offFlush = on('flush-card-editors', flushPending)
      return () => {
        offFlush()
        unsub?.()
        flushPending()
      }
    }, [editor, handleChange, flushPending, headingLayout, isCanvasEditor])

    useEffect(() => {
      editor.isEditable = editable
    }, [editor, editable])

    useEffect(() => {
      // 初始正文已由 useCreateBlockNote 消费，本地提交的回声也无需重新解析。
      if (appliedContentRef.current === content) return
      appliedContentRef.current = content

      const nextBlocks = parseContentToBlocks(content)
      const currentComparable = toComparableJson(editor.document)
      const nextComparable = toComparableJson(nextBlocks ?? [])

      if (currentComparable === nextComparable) {
        return
      }
      if (editable && editor.isFocused()) {
        return
      }

      const currentIds = editor.document.map((block) => block.id)
      const replacement = nextBlocks && nextBlocks.length > 0
        ? nextBlocks
        : [{ type: 'paragraph' }]

      if (currentIds.length > 0) {
        editorTrace(debugTraceLabel, 'blocknote-external-content-replacing', {
          currentBlocks: currentIds.length,
          replacementBlocks: replacement.length,
        })
        replaceDocumentBlocks(editor, replacement as PartialBlock[])
      }
    }, [content, debugTraceLabel, editor, editable])

    useLayoutEffect(() => {
      const el = containerRef.current
      if (!el) return
      const handleFocusIn = () => onFocus?.()
      const handleFocusOut = (e: FocusEvent) => {
        if (!el.contains(e.relatedTarget as Node)) {
          flushPending()
          onBlur?.()
        }
      }
      const handleKeyDown = (event: KeyboardEvent) => {
        if (!enforceInitialHeading) return
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
        requestAnimationFrame(() => {
          const cursor = editor.getTextCursorPosition()
          const firstBlock = editor.document[0]
          if (!firstBlock || !cursor.prevBlock || cursor.prevBlock.id !== firstBlock.id) return
          if (cursor.block.id === firstBlock.id) return
          if (cursor.block.type !== 'heading') return
          editor.updateBlock(cursor.block, { type: 'paragraph' })
        })
      }
      const handleDrop = () => {
        setTimeout(() => {
          const selection = window.getSelection()
          if (selection && selection.type === 'Range') {
            selection.removeAllRanges()
          }
        }, 0)
      }
      // checkListItem 的 checkbox：mousedown 阶段手动切换 checked 并触发 change，
      // 同时 preventDefault 阻止 input 抢焦点。BlockNote 原生行为是浏览器切换 →
      // change → node view 重建，重建瞬间 input 被移除、焦点丢失到 body →
      // focusout 把 relatedTarget=null 误判为"离开编辑器"→ 触发 onBlur 退出编辑态
      // （表现为"点两下才切换"：第一下切完编辑器被踢出，回到预览）。
      const handleCheckboxMousedown = (e: MouseEvent) => {
        const target = e.target as HTMLElement
        if (target.tagName !== 'INPUT' || target.getAttribute('type') !== 'checkbox') return
        if (!el.classList.contains('card-blocknote-editor--editable')) return
        e.preventDefault()
        const input = target as HTMLInputElement
        const next = !input.checked
        input.checked = next
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      // 双保险：click 阶段再 preventDefault，防止浏览器残留的默认激活行为二次切换
      const handleCheckboxClick = (e: MouseEvent) => {
        const target = e.target as HTMLElement
        if (target.tagName !== 'INPUT' || target.getAttribute('type') !== 'checkbox') return
        e.preventDefault()
      }
      el.addEventListener('focusin', handleFocusIn)
      el.addEventListener('focusout', handleFocusOut)
      el.addEventListener('keydown', handleKeyDown)
      el.addEventListener('drop', handleDrop)
      el.addEventListener('mousedown', handleCheckboxMousedown, true)
      el.addEventListener('click', handleCheckboxClick, true)
      return () => {
        el.removeEventListener('focusin', handleFocusIn)
        el.removeEventListener('focusout', handleFocusOut)
        el.removeEventListener('keydown', handleKeyDown)
        el.removeEventListener('drop', handleDrop)
        el.removeEventListener('mousedown', handleCheckboxMousedown, true)
        el.removeEventListener('click', handleCheckboxClick, true)
      }
    }, [editor, enforceInitialHeading, onFocus, onBlur, flushPending])

    useLayoutEffect(() => {
      if (!onCanvasMount || didNotifyReadyRef.current) return
      didNotifyReadyRef.current = true
      onCanvasMount()
    }, [onCanvasMount])

    useImageColumnDrop(containerRef, editor as any, editable)
    usePosAtCoordsScalePatch(editor)

    // Ctrl+A 两段式：第一次选中当前内容块，第二次选中所有内容块
    useEffect(() => {
      const el = containerRef.current
      if (!el || !editable) return

      const handleCtrlA = (event: KeyboardEvent) => {
        if (!isCardSelectAllShortcut(event)) return
        const target = event.target
        if (!(target instanceof Node) || !el.contains(target)) return

        const pmView = getProseMirrorView(editor)
        if (!pmView) return
        const st = pmView.state

        const cursorPos = st.selection.$head.pos
        let currentBlockFrom = -1
        let currentBlockTo = -1
        let currentBlockText = ''
        st.doc.descendants((node, pos) => {
          if (!node.isTextblock) return true
          const blockEnd = pos + node.nodeSize
          if (cursorPos > pos && cursorPos < blockEnd) {
            currentBlockFrom = pos + 1
            currentBlockTo = blockEnd - 1
            currentBlockText = node.textContent
            return false
          }
          return true
        })
        if (currentBlockFrom < 0) return

        let allFrom = -1
        let allTo = -1
        st.doc.descendants((node, pos) => {
          if (node.isTextblock) {
            if (allFrom < 0) allFrom = pos + 1
            allTo = pos + node.nodeSize - 1
          }
          return true
        })
        if (allFrom < 0) return

        const isCurrentBlock = st.selection.from === currentBlockFrom && st.selection.to === currentBlockTo
        const isAllBlocks = st.selection.from === allFrom && st.selection.to === allTo

        const decision = getCardSelectAllDecision(currentBlockText, selectAllStepRef.current)
        selectAllStepRef.current = decision.nextStage

        if (decision.selection === 'card') {
          event.preventDefault()
          event.stopImmediatePropagation()
          if (currentBlockFrom === allFrom && currentBlockTo === allTo) {
            const sel = TextSelection.create(st.doc, currentBlockFrom, currentBlockTo)
            pmView.dispatch(st.tr.setSelection(sel))
          } else if (!isAllBlocks) {
            const sel = TextSelection.create(st.doc, allFrom, allTo)
            pmView.dispatch(st.tr.setSelection(sel))
          }
          return
        }

        event.preventDefault()
        event.stopImmediatePropagation()
        if (!isCurrentBlock) {
          const sel = TextSelection.create(st.doc, currentBlockFrom, currentBlockTo)
          pmView.dispatch(st.tr.setSelection(sel))
        }
      }

      const resetStep = () => {
        selectAllStepRef.current = resetCardSelectAllStage(selectAllStepRef.current)
      }
      const resetStepOnKey = (e: KeyboardEvent) => {
        if (isCardSelectAllShortcut(e)) return
        resetStep()
      }
      el.addEventListener('click', resetStep, true)
      el.addEventListener('keydown', resetStepOnKey, true)

      el.addEventListener('keydown', handleCtrlA, true)
      return () => {
        el.removeEventListener('keydown', handleCtrlA, true)
        el.removeEventListener('click', resetStep, true)
        el.removeEventListener('keydown', resetStepOnKey, true)
      }
    }, [editor, editable])

    return (
      <div ref={containerRef} spellCheck={false} style={{ position: 'relative', fontSize: 'var(--editor-font-size, var(--content-font-size, 14px))', lineHeight: 'var(--editor-line-height, var(--content-line-height, 1.6))' }} className={`card-blocknote-editor ${editable ? 'card-blocknote-editor--editable' : 'card-blocknote-editor--readonly'}`} onClickCapture={(e) => {
        const cardRef = (e.target as HTMLElement).closest('[data-card-id]')
        if (cardRef) {
          const id = cardRef.getAttribute('data-card-id')
          if (id) {
            e.preventDefault()
            e.stopPropagation()
            onNavigateToCard?.(id)
            return
          }
        }
        const tagEl = (e.target as HTMLElement).closest('[data-tag-name]')
        if (tagEl) {
          const tagName = tagEl.getAttribute('data-tag-name')
          if (tagName) {
            e.preventDefault()
            e.stopPropagation()
            onTagClick?.(tagName)
            return
          }
        }
        const anchor = (e.target as HTMLElement).closest('a')
        if (anchor && anchor.href && (anchor.href.startsWith('http://') || anchor.href.startsWith('https://'))) {
          e.preventDefault()
          e.stopPropagation()
          useLibraryStore.getState().setWebviewUrl(anchor.href, cardId ?? undefined)
          if (cardId) usePanelStore.getState().openRightPanelPreview({ cardId, kind: 'web' })
        }
      }}>
        <BlockNoteView
          editor={editor}
          editable={editable}
          theme={theme}
          formattingToolbar={false}
          slashMenu={false}
          sideMenu={false}
        >
          {editable && <CardFormattingToolbar />}
          {editable && (onCanvasMount ? createPortal(
            <div className={`card-block-overlay bn-container bn-mantine ${theme}`}
              data-color-scheme={theme}
              onMouseDown={event => { event.preventDefault(); event.stopPropagation() }}
              onClick={event => event.stopPropagation()}
            >
              <CardBlockTools editor={editor} onMove={() => { reorderedRef.current = true }} />
              <CardSlashMenu editor={editor} />
            </div>, document.body,
          ) : <CardSlashMenu editor={editor} />)}
          {editable && <CardMentionMenu editor={editor as any} />}
          {editable && <TagSuggestionMenu editor={editor as any} cardId={cardId} />}
        </BlockNoteView>
        {editable && <ImageToolbar containerRef={containerRef} editable={editable} theme={theme} />}
      </div>
    )
  }

export const CardBlockNoteEditor = forwardRef<BlockNoteEditorHandle, BlockNoteEditorProps>(CardBlockNoteEditorInner)
