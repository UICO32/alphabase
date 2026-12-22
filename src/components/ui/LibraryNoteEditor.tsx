import { useEffect, useId, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from 'react'
import { useCreateBlockNote } from '@blocknote/react'
import { zh } from '@blocknote/core/locales'
import { BlockNoteView } from '@blocknote/mantine'
import type { PartialBlock } from '@blocknote/core'
import { Hash, ImagePlus, Paperclip, Send, X } from 'lucide-react'
import { toast } from 'sonner'
import { resolveMediaUrlForDisplay } from '../../media/resolveMediaUrl'
import { useThemeStore } from '../../stores/themeStore'
import { useTagStore } from '../../stores/tagStore'
import { attachmentBlock, errorMessage, isCaptureMigration, saveLibraryAttachment, textBlocks } from './libraryCaptureData'
import './libraryNoteEditor.css'

export type LibraryDraft = { blocks: PartialBlock[]; tags: string[]; tagInput?: string }
export type LibraryNoteHandle = {
  appendText: (text: string) => void
  addFiles: (files: File[]) => void
}

export function hasNoteContent(blocks: PartialBlock[]): boolean {
  return blocks.some(block => {
    if ('props' in block && block.props && 'url' in block.props && block.props.url) return true
    const content: unknown = 'content' in block ? block.content : undefined
    if (typeof content === 'string' && content.trim()) return true
    if (Array.isArray(content) && content.some(item => {
      if (typeof item === 'string') return Boolean(item.trim())
      if (item.type === 'text') return Boolean(item.text?.trim())
      return item.type === 'link' ? Boolean(item.href) : Boolean(item.type)
    })) return true
    return hasNoteContent(block.children ?? [])
  })
}

const noteEditorStyle = {
  '--bn-colors-editor-background': 'var(--surface-card)',
  '--bn-colors-editor-text': 'var(--fg-primary)',
  '--bn-colors-menu-background': 'var(--surface-card)',
  '--bn-colors-menu-text': 'var(--fg-primary)',
  '--bn-colors-hovered-background': 'var(--surface-card-hover)',
  '--bn-colors-border': 'var(--line-default)',
} as CSSProperties

export function LibraryNoteEditor({ handleRef, workspace, draft, open, focusOnOpen, saving, onChange, onSave, onClose }: {
  handleRef: Ref<LibraryNoteHandle>
  workspace: string
  draft: LibraryDraft
  open: boolean
  focusOnOpen: boolean
  saving: boolean
  onChange: (next: LibraryDraft) => void
  onSave: (draft: LibraryDraft) => Promise<boolean>
  onClose: () => void
}) {
  const dark = useThemeStore(state => state.isDarkMode)
  const knownTags = useTagStore(state => state.tags)
  const [tagsOpen, setTagsOpen] = useState(false)
  const [activeTag, setActiveTag] = useState(-1)
  const tagListId = useId()
  const tagInput = draft.tagInput ?? ''
  const tagQuery = tagInput.replace(/^\s*#+\s*/, '').trim()
  const suggestions = tagsOpen
    ? Object.keys(knownTags).filter(tag => !draft.tags.includes(tag) && tag.toLocaleLowerCase().includes(tagQuery.toLocaleLowerCase())).slice(0, 6)
    : []
  const showTags = tagsOpen && suggestions.length > 0
  const [uploading, setUploading] = useState(false)
  const [missing, setMissing] = useState<string[]>([])
  const [dropping, setDropping] = useState(false)
  const uploads = useRef(0)
  const composition = useRef(false)
  const restoredBlocks = useRef(draft.blocks)
  const editor = useCreateBlockNote({
    dictionary: { ...zh, placeholders: { ...zh.placeholders, default: '写点什么，或粘贴图片和附件…' } },
    initialContent: draft.blocks.length ? draft.blocks : undefined,
    trailingBlock: false,
    resolveFileUrl: async url => resolveMediaUrlForDisplay(url, workspace),
  }, [workspace])

  useEffect(() => {
    if (open && focusOnOpen) editor.focus()
  }, [editor, focusOnOpen, open])

  useEffect(() => {
    const controller = new AbortController()
    const check = (blocks: PartialBlock[]) => {
      for (const block of blocks) {
        const url = 'props' in block && block.props && 'url' in block.props ? block.props.url : undefined
        if (block.id && typeof url === 'string' && url.startsWith('hepta-media://')) {
          const id = block.id
          void fetch(resolveMediaUrlForDisplay(url, workspace), {
            headers: { Range: 'bytes=0-0' },
            signal: controller.signal,
          }).then(response => {
            void response.body?.cancel()
            if (response.status === 404) setMissing(ids => [...ids, id])
          }).catch(() => {})
        }
        check(block.children ?? [])
      }
    }
    check(restoredBlocks.current)
    return () => controller.abort()
  }, [workspace])

  function addFiles(files: File[]) {
    if (saving) return
    const anchor = editor.getTextCursorPosition().block.id
    uploads.current++
    setUploading(true)
    void (async () => {
      const blocks: PartialBlock[] = []
      for (const file of files) {
        if (isCaptureMigration(file)) {
          toast.error(`${file.name} · 通过「导入」迁移笔记`)
          continue
        }
        try {
          blocks.push(attachmentBlock(await saveLibraryAttachment(workspace, file)))
        } catch (error) {
          toast.error(`${file.name} · ${errorMessage(error)}`)
        }
      }
      if (blocks.length) {
        const document = editor.document
        const last = document[document.length - 1]
        const target = editor.getBlock(anchor) ?? last
        if (target.id === last.id) blocks.push({ type: 'paragraph' })
        editor.insertBlocks(blocks, target, 'after')
      }
    })().catch(error => toast.error(errorMessage(error))).finally(() => {
      uploads.current--
      setUploading(uploads.current > 0)
    })
  }

  useImperativeHandle(handleRef, () => ({
    addFiles,
    appendText: text => {
      const document = editor.document
      if (!saving) editor.insertBlocks(textBlocks(text), document[document.length - 1], 'after')
    },
  }))

  function submit() {
    if (saving || uploads.current || !hasNoteContent(editor.document)) return
    void onSave({ blocks: editor.document, tags: draft.tags }).then(saved => {
      if (!saved) editor.focus()
    })
  }

  function addTag(value: string) {
    const tag = value.trim()
    if (!tag) return
    onChange({ ...draft, tags: [...new Set([...draft.tags, tag])], tagInput: '' })
    setActiveTag(-1)
  }

  return <section
    hidden={!open}
    className={`library-composer relative rounded-xl border bg-surface-card p-2 ${dropping ? 'border-brand ring-1 ring-brand' : 'border-line-default'}`}
    onCompositionStart={() => { composition.current = true }}
    onCompositionEnd={() => { composition.current = false }}
    onKeyDownCapture={event => {
      if (event.key === 'Escape' && !(tagsOpen && event.target instanceof HTMLInputElement)) {
        setDropping(false)
        if (!composition.current && !event.nativeEvent.isComposing) onClose()
      }
      if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) return
      if (composition.current || event.nativeEvent.isComposing || event.keyCode === 229) return
      event.preventDefault()
      event.stopPropagation()
      submit()
    }}
    onPasteCapture={event => {
      const files = Array.from(event.clipboardData.files)
      if (!files.length) return
      event.preventDefault()
      event.stopPropagation()
      addFiles(files)
    }}
    onDragOverCapture={event => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.stopPropagation()
      setDropping(true)
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropping(false)
    }}
    onDropCapture={event => {
      const files = Array.from(event.dataTransfer.files)
      if (!files.length) return
      event.preventDefault()
      event.stopPropagation()
      setDropping(false)
      addFiles(files)
    }}
  >
    {dropping && <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-xl bg-surface-panel/90 text-sm font-medium text-fg-primary">添加到笔记</div>}
    <div className="library-note-composer-editor max-h-64 overflow-auto">
      <BlockNoteView editor={editor} theme={dark ? 'dark' : 'light'} style={noteEditorStyle} editable={!saving} sideMenu={false}
        onChange={() => onChange({ ...draft, blocks: editor.document })} />
    </div>
    {!!missing.length && <ul className="space-y-1 px-2 text-xs text-fg-secondary">
      {missing.filter(id => editor.getBlock(id)).map(id => <li key={id} className="flex items-center gap-2">
        附件已缺失
        <button type="button" onClick={() => {
          editor.removeBlocks([id])
          setMissing(ids => ids.filter(item => item !== id))
        }}>移除</button>
      </li>)}
    </ul>}
    {(draft.tags.length > 0 || uploading) && <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1 text-xs">
      {draft.tags.map(tag => <span key={tag} className="inline-flex items-center gap-1 rounded-md bg-surface-card-hover px-1.5 py-1 text-fg-secondary">
        #{tag}
        <button type="button" aria-label={`移除标签 ${tag}`} disabled={saving}
          className="rounded hover:text-fg-primary" onClick={() => onChange({ ...draft, tags: draft.tags.filter(value => value !== tag) })}>
          <X size={12} />
        </button>
      </span>)}
      {uploading && <span role="status">上传中…</span>}
    </div>}
    <div className="flex min-w-0 items-center gap-1.5 px-2 pb-1 text-xs">
      {(['image', 'file'] as const).map(kind => {
        const images = kind === 'image'
        const label = images ? '添加图片' : '添加附件'
        const Icon = images ? ImagePlus : Paperclip
        return <label key={kind} title={label} className="shrink-0 cursor-pointer rounded-md p-1.5 text-fg-secondary hover:bg-surface-card-hover focus-within:ring-1 focus-within:ring-brand">
          <Icon size={16} aria-hidden="true" />
          <input aria-label={label} className="sr-only" type="file" multiple disabled={saving} accept={images ? 'image/*' : undefined}
            onChange={event => {
              addFiles(Array.from(event.currentTarget.files ?? []))
              event.currentTarget.value = ''
            }} />
        </label>
      })}
      <div className="relative flex min-w-0 flex-1 items-center gap-1 text-fg-secondary">
        <Hash className="shrink-0" size={15} aria-hidden="true" />
        <input
          role="combobox"
          aria-label="笔记标签"
          aria-expanded={showTags}
          aria-controls={showTags ? tagListId : undefined}
          aria-activedescendant={showTags && activeTag >= 0 ? `${tagListId}-${activeTag}` : undefined}
          aria-autocomplete="list"
          value={tagInput}
          placeholder="添加标签"
          disabled={saving}
          onFocus={() => setTagsOpen(true)}
          onBlur={() => { setTagsOpen(false); setActiveTag(-1) }}
          onChange={event => {
            setActiveTag(-1)
            setTagsOpen(true)
            onChange({ ...draft, tagInput: event.target.value })
          }}
          onKeyDown={event => {
            if (composition.current || event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Escape') {
              event.stopPropagation()
              setTagsOpen(false)
              setActiveTag(-1)
            } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
              event.preventDefault()
              addTag(showTags && activeTag >= 0 ? suggestions[activeTag] ?? tagQuery : tagQuery)
            } else if (showTags && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault()
              setActiveTag(index => (index < 0 && event.key === 'ArrowUp') ? suggestions.length - 1
                : (index + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
            }
          }}
          className="w-full min-w-0 bg-transparent py-1 text-fg-primary outline-none"
        />
        {showTags && <ul role="listbox" id={tagListId} className="library-popover absolute left-0 top-full z-30 mt-1 min-w-32 rounded-lg p-1">
          {suggestions.map((tag, index) => <li key={tag} role="option" id={`${tagListId}-${index}`}
            aria-selected={activeTag === index} className="cursor-pointer rounded-md px-2 py-1.5 hover:bg-surface-card-hover aria-selected:bg-surface-card-hover"
            onPointerDown={event => event.preventDefault()} onClick={() => addTag(tag)}>#{tag}</li>)}
        </ul>}
      </div>
      <button type="button" aria-label={saving ? '发送中' : '发送笔记'} title="发送笔记" onClick={submit}
        disabled={saving || uploading || !hasNoteContent(draft.blocks)} className="library-send-button"
      ><Send size={15} aria-hidden="true" /></button>
    </div>
  </section>
}
