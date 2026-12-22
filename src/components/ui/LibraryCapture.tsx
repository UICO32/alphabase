import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Download, FileText, FolderOpen, Link2, Paperclip, PenLine, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { flomoSyncAvailable, useFlomoSyncStore } from '../../sync/flomoSync'
import { fillClipMeta } from '../../services/clipCardService'
import { normalizeClipId } from '../../utils/clipCards'
import { importMarkdownFiles, type MarkdownImportSelection } from '../../utils/mdImport/importFiles'
import { LibraryNoteEditor, hasNoteContent, type LibraryDraft, type LibraryNoteHandle } from './LibraryNoteEditor'
import {
  attachmentBlock, captureUrl, errorMessage, isCaptureMigration, persistLibraryCard,
  requireLibraryWorkspace, saveLibraryAttachment, textBlocks,
} from './libraryCaptureData'
import './libraryCapture.css'

export { saveLibraryNote } from './libraryCaptureData'

interface CaptureProps {
  folded: boolean
  listRef: RefObject<HTMLDivElement | null>
  headerHost: HTMLElement | null
  onView: (id: string) => void
  onBatch: (ids: string[]) => void
  onOpenSettings?: () => void
}

type Input = { file: File } | { url: URL }
type Failure = { name: string; reason: string; retry?: Input }
type Batch = {
  ids: string[]
  skipped: number
  failures: Failure[]
  total: number
  processed: number
  stopped?: string
  failureCount?: number
  retryMigration?: boolean
}
const emptyDraft: LibraryDraft = { blocks: [], tags: [] }
const actionClass = 'inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-fg-secondary hover:bg-surface-hover hover:text-fg-primary'
const localInput = 'input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox]'

function readLocal<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) as T : fallback
  } catch {
    return fallback
  }
}

function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 浏览器存储不可用时保留当前会话状态。 */ }
}

function acceptsDrop(transfer: DataTransfer) {
  return !transfer.types.some(type => type === 'application/json' || type === 'application/x-prosemirror-slice')
    && transfer.types.some(type => type === 'Files' || type === 'text/plain' || type === 'text/uri-list')
}

export function LibraryCapture(props: CaptureProps) {
  const workspace = useWorkspaceStore(state => state.currentWorkspace?.path)
  if (!workspace) return null
  return <WorkspaceCapture key={workspace} {...props} workspace={workspace} />
}

function WorkspaceCapture({ workspace, folded, listRef, headerHost, onView, onBatch, onOpenSettings }: CaptureProps & { workspace: string }) {
  const draftKey = `alphabase.library.draft.${workspace}`
  const syncingFlomo = useFlomoSyncStore(state => state.syncing)
  const flomoToken = useFlomoSyncStore(state => state.accessToken)
  const syncFlomo = useFlomoSyncStore(state => state.sync)
  const [draft, setDraft] = useState<LibraryDraft>(() => {
    const stored = readLocal<LibraryDraft | { blocks: LibraryDraft['blocks']; tags: string }>(draftKey, emptyDraft)
    if (typeof stored.tags === 'string') {
      return { blocks: stored.blocks, tags: [...new Set(stored.tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean))] }
    }
    return stored as LibraryDraft
  })
  const [editorMode, setEditorMode] = useState<'default' | 'open'>('default')
  const [editorVersion, setEditorVersion] = useState(0)
  const [mounted, setMounted] = useState(!folded)
  const open = editorMode === 'open' || !folded
  const [saving, setSaving] = useState(false)
  const [menu, setMenu] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [batch, setBatch] = useState<Batch>()
  const [dropTarget, setDropTarget] = useState<'note' | 'list' | null>(null)
  const lock = useRef(false)
  const abort = useRef<AbortController | null>(null)
  const editorRef = useRef<LibraryNoteHandle>(null)
  const root = useRef<HTMLDivElement>(null)
  const composerBody = useRef<HTMLDivElement>(null)
  const actions = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const pendingFiles = useRef<File[] | null>(null)
  const receiveRef = useRef<(transfer: DataTransfer) => void>(() => {})
  const internalDrag = useRef(false)
  const migration = useRef<{ selection: MarkdownImportSelection; failedPaths: Set<string> } | null>(null)
  const disposed = useRef(false)

  function updateDraft(next: LibraryDraft) {
    setDraft(next)
    writeLocal(draftKey, next)
  }

  function showEditor() {
    setEditorMode('open')
  }

  useEffect(() => {
    if (open) setMounted(true)
  }, [open])

  useEffect(() => {
    if (folded) setEditorMode('default')
  }, [folded])

  async function saveDraft(next: LibraryDraft) {
    if (lock.current) return false
    lock.current = true
    setSaving(true)
    try {
      const id = await persistLibraryCard(workspace, {
        content: JSON.stringify(next.blocks),
        tags: next.tags,
      })
      if (disposed.current) return false
      updateDraft(emptyDraft)
      setEditorVersion(version => version + 1)
      setEditorMode('default')
      toast.success('笔记已保存', { action: { label: '查看', onClick: () => onView(id) } })
      return true
    } catch (error) {
      toast.error(`保存失败 · ${errorMessage(error)}`)
      return false
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  function finalize(next: Batch) {
    if (disposed.current) return
    const retryable = next.failures.flatMap(failure => failure.retry ? [failure.retry] : [])
    const retrySession = next.retryMigration ? migration.current : null
    const retry = retryable.length
      ? { label: '重试失败项', onClick: () => void importInputs(retryable) }
      : retrySession ? { label: '重试失败项', onClick: () => {
        if (migration.current === retrySession) void migrate('retry')
        else toast.info('请选择原 Markdown 文件重新导入')
      } } : undefined
    const view = next.ids.length ? { label: '查看本次导入', onClick: () => onBatch(next.ids) } : undefined
    const failed = next.failureCount ?? next.processed - next.ids.length - next.skipped
    const summary = `成功 ${next.ids.length}，跳过 ${next.skipped}，失败 ${failed}`
    const issues = next.failures.slice(0, 3).map(issue => `${issue.name} · ${issue.reason}`)
    if (next.failures.length > issues.length) issues.push(`另有 ${next.failures.length - issues.length} 项`)
    const notify = next.ids.length && !failed ? toast.success : toast
    notify(next.stopped ? `${next.stopped} · ${summary}` : `导入完成 · ${summary}`, {
      description: issues.length ? issues.join('\n') : undefined,
      action: view ?? retry,
      cancel: view ? retry : undefined,
      duration: retry ? 12000 : undefined,
    })
  }

  function begin(total: number) {
    if (abort.current) return null
    const controller = new AbortController()
    abort.current = controller
    setBatch({ ids: [], failures: [], skipped: 0, processed: 0, total })
    return controller
  }

  function end() {
    abort.current = null
    if (!disposed.current) setBatch(undefined)
  }

  async function importInputs(inputs: Input[]) {
    const controller = begin(inputs.length)
    if (!controller) {
      toast.info('有一批导入正在处理')
      return
    }
    const result: Batch = { ids: [], failures: [], skipped: 0, processed: 0, total: inputs.length }
    try {
      for (const item of inputs) {
        if (controller.signal.aborted) {
          result.stopped = '已取消导入'
          break
        }
        let name = '素材'
        try {
          if ('url' in item) {
            const { url } = item
            name = url.href
            const href = url.href
            const video = /\.(mp4|webm|m4v|mov)$/i.test(url.pathname)
              || /(^|\.)(youtube\.com|youtu\.be|bilibili\.com|vimeo\.com)$/i.test(url.hostname)
            const id = await persistLibraryCard(workspace, {
              content: JSON.stringify(textBlocks(href)), title: url.hostname,
              assetKind: video ? 'video' : 'web', assetUrl: href, sourceUrl: href,
              contentKind: video ? 'video' : 'web', siteName: url.hostname, clipId: normalizeClipId(href),
            })
            result.ids.push(id)
            void fillClipMeta(id, href, workspace)
          } else {
            name = item.file.name
            if (isCaptureMigration(item.file)) {
              result.skipped++
              result.failures.push({ name, reason: '请通过「导入 → 迁移笔记」处理' })
              continue
            }
            const asset = await saveLibraryAttachment(workspace, item.file)
            result.ids.push(await persistLibraryCard(workspace, {
              content: JSON.stringify([attachmentBlock(asset)]), title: asset.name,
              assetKind: asset.kind, assetUrl: asset.url, coverImage: asset.coverImage,
            }))
          }
        } catch (error) {
          result.failures.push({ name, reason: errorMessage(error), retry: item })
        } finally {
          result.processed++
          if (!disposed.current) setBatch({ ...result, ids: [...result.ids], failures: [...result.failures] })
        }
      }
      finalize(result)
    } finally {
      end()
    }
  }

  async function migrate(mode: 'files' | 'folder' | 'retry') {
    const api = window.electronAPI?.markdownImport
    if (!api) {
      toast.error('当前环境不支持 Markdown 迁移')
      return
    }
    const controller = begin(0)
    if (!controller) return
    try {
      requireLibraryWorkspace()
      const previous = migration.current
      let selected: MarkdownImportSelection | null
      if (mode === 'retry' && previous) {
        selected = { ...previous.selection, skipped: 0, files: previous.selection.files.filter(file => previous.failedPaths.has(file.relativePath)) }
      } else if (mode !== 'retry') {
        selected = await api.select(mode)
      } else {
        return
      }
      if (!selected) {
        setBatch(undefined)
        return
      }
      if (previous && previous.selection.sessionId !== selected.sessionId) await api.close(previous.selection.sessionId)
      migration.current = { selection: selected, failedPaths: new Set() }
      const summarize = (summary: Awaited<ReturnType<typeof importMarkdownFiles>>): Batch => ({
        ids: summary.cardIds, skipped: summary.duplicates + selected.skipped,
        failures: summary.issues.map(issue => ({ name: issue.path, reason: issue.message })),
        total: summary.total, processed: summary.processed, stopped: summary.stopped,
        failureCount: summary.failed, retryMigration: !!summary.failedPaths.length,
      })
      const summary = await importMarkdownFiles(api, selected, workspace, status => {
        if (!disposed.current) setBatch(summarize(status))
      }, controller.signal)
      migration.current.failedPaths = new Set(summary.failedPaths)
      if (!migration.current.failedPaths.size || disposed.current) {
        await api.close(selected.sessionId)
        migration.current = null
      }
      finalize(summarize(summary))
    } catch (error) {
      setBatch(undefined)
      toast.error(`迁移失败 · ${errorMessage(error)}`)
    } finally {
      end()
    }
  }

  function receiveText(text: string, inNote: boolean) {
    if (!text.trim()) return
    const url = inNote ? null : captureUrl(text)
    if (url) {
      void importInputs([{ url }])
      return
    }
    if (editorRef.current) {
      editorRef.current.appendText(text)
    } else {
      updateDraft({ ...draft, blocks: [...draft.blocks, ...textBlocks(text)] })
    }
    showEditor()
  }

  useLayoutEffect(() => {
    receiveRef.current = transfer => {
      const files = Array.from(transfer.files)
      if (files.length) void importInputs(files.map(file => ({ file })))
      else receiveText(transfer.getData('text/plain') || transfer.getData('text/uri-list'), false)
    }
  })

  useEffect(() => {
    disposed.current = false
    return () => {
      disposed.current = true
      abort.current?.abort()
      const api = window.electronAPI?.markdownImport
      if (api && migration.current && !abort.current) void api.close(migration.current.selection.sessionId).catch(() => {})
    }
  }, [])

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    function onDrag(event: DragEvent) {
      if (!event.dataTransfer || internalDrag.current || !acceptsDrop(event.dataTransfer)) return
      event.preventDefault()
      setDropTarget('list')
    }
    function onLeave(event: DragEvent) {
      if (!(event.relatedTarget instanceof Node) || !list?.contains(event.relatedTarget)) setDropTarget(null)
    }
    function onDrop(event: DragEvent) {
      setDropTarget(null)
      if (!event.dataTransfer || internalDrag.current || !acceptsDrop(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      receiveRef.current(event.dataTransfer)
    }
    function onPaste(event: ClipboardEvent) {
      if (!event.clipboardData || !(event.target instanceof Element) || event.target.closest(localInput)) return
      event.preventDefault()
      event.stopPropagation()
      receiveRef.current(event.clipboardData)
    }
    function onDragStart() { internalDrag.current = true }
    function resetDrag(event?: Event) {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      internalDrag.current = false
      setDropTarget(null)
    }
    function onWindowLeave(event: DragEvent) {
      if (!event.relatedTarget) resetDrag()
    }
    list.addEventListener('dragover', onDrag)
    list.addEventListener('dragleave', onLeave)
    list.addEventListener('drop', onDrop)
    list.addEventListener('paste', onPaste)
    window.addEventListener('dragstart', onDragStart)
    window.addEventListener('dragend', resetDrag)
    window.addEventListener('drop', resetDrag)
    window.addEventListener('dragleave', onWindowLeave)
    window.addEventListener('keydown', resetDrag)
    return () => {
      list.removeEventListener('dragover', onDrag)
      list.removeEventListener('dragleave', onLeave)
      list.removeEventListener('drop', onDrop)
      list.removeEventListener('paste', onPaste)
      window.removeEventListener('dragstart', onDragStart)
      window.removeEventListener('dragend', resetDrag)
      window.removeEventListener('drop', resetDrag)
      window.removeEventListener('dragleave', onWindowLeave)
      window.removeEventListener('keydown', resetDrag)
    }
  }, [listRef, folded])

  useEffect(() => {
    function dismiss(event: PointerEvent | FocusEvent) {
      if (!(event.target instanceof Element)) return
      if (root.current?.contains(event.target) || actions.current?.contains(event.target)
        || event.target.closest('.bn-container, .bn-suggestion-menu, [data-floating-ui-portal], [role=dialog]')) return
      if (folded) setEditorMode('default')
      setMenu(false)
      setLinkOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [folded])

  const write = <button type="button" aria-label="写笔记" tabIndex={open ? -1 : undefined}
    disabled={open} className={`library-header-button ${dropTarget === 'note' ? 'ring-1 ring-fg-primary' : ''}`}
    onClick={showEditor}
    onDragOver={event => {
      if (internalDrag.current || !acceptsDrop(event.dataTransfer)) return
      event.preventDefault()
      setDropTarget('note')
    }}
    onDragLeave={() => setDropTarget(null)}
    onDrop={event => {
      setDropTarget(null)
      if (internalDrag.current || !acceptsDrop(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      const files = Array.from(event.dataTransfer.files)
      if (!files.length) {
        receiveText(event.dataTransfer.getData('text/plain') || event.dataTransfer.getData('text/uri-list'), true)
        return
      }
      showEditor()
      pendingFiles.current = files
    }}
  ><PenLine size={15} aria-hidden="true" /><span>{dropTarget === 'note' ? '添加到笔记' : (draft.tags.length || draft.tagInput || hasNoteContent(draft.blocks)) ? '继续编辑' : '写笔记'}</span></button>
  useEffect(() => {
    if (!open || !pendingFiles.current) return
    editorRef.current?.addFiles(pendingFiles.current)
    pendingFiles.current = null
  }, [open])

  useLayoutEffect(() => {
    if (composerBody.current) composerBody.current.inert = !open
  }, [open])

  async function handleFlomo() {
    setMenu(false)
    setLinkOpen(false)
    if (!flomoToken) {
      onOpenSettings?.()
      return
    }
    const count = await syncFlomo()
    const error = useFlomoSyncStore.getState().error
    if (error) toast.error(error)
    else toast.success(count ? `Flomo 已同步 ${count} 条笔记` : 'Flomo 已同步，暂无新笔记')
  }

  const header = <div ref={actions} className="relative flex items-center gap-1">
    <div className="library-capture-shortcut" data-visible={!open} aria-hidden={open}><div>{write}</div></div>
    <button type="button" className="library-header-button" onClick={() => {
      setMenu(value => !value)
      setLinkOpen(false)
    }} aria-label="导入" title="导入" aria-expanded={menu}><Download size={14} aria-hidden="true" />导入</button>
    <input ref={picker} type="file" multiple hidden onChange={event => {
      const files = Array.from(event.target.files ?? [])
      event.target.value = ''
      if (files.length) void importInputs(files.map(file => ({ file })))
    }} />
    {menu && <div className="library-popover library-options library-capture-menu absolute right-0 top-full z-30 mt-1 grid rounded-lg p-1">
      <div className="library-capture-group">本地文件</div>
      <button type="button" onClick={() => { setMenu(false); picker.current?.click() }}><Paperclip size={14} />导入图片或附件</button>
      <button type="button" onClick={() => { setMenu(false); void migrate('files') }}><FileText size={14} />导入笔记文件（.md）</button>
      <button type="button" title="读取文件夹内的 .md 笔记" onClick={() => { setMenu(false); void migrate('folder') }}>
        <FolderOpen size={14} />从文件夹导入笔记
      </button>
      <div className="library-capture-group">链接</div>
      <button type="button" aria-expanded={linkOpen} onClick={() => setLinkOpen(value => !value)}>
        <Link2 size={14} />导入网页或视频<ChevronDown size={13} className="ml-auto" />
      </button>
      {linkOpen && <form className="grid min-w-0 gap-1.5 px-2 pb-2" onSubmit={event => {
        event.preventDefault()
        const url = captureUrl(String(new FormData(event.currentTarget).get('link') ?? ''))
        if (!url) return toast.error('请输入完整的网页或视频链接')
        setMenu(false)
        setLinkOpen(false)
        void importInputs([{ url }])
      }}>
        <input name="link" aria-label="网页或视频链接" placeholder="粘贴网页或视频链接"
          className="w-full min-w-0 rounded-md border border-line-default bg-surface-panel px-2 py-1.5 text-xs text-fg-primary" />
        <button type="submit" className={`${actionClass} justify-self-end`}>导入链接</button>
      </form>}
      {flomoSyncAvailable && <>
        <div className="library-capture-group">Flomo</div>
        <button type="button" disabled={syncingFlomo} onClick={() => void handleFlomo()}>
          <RefreshCw size={14} className={syncingFlomo ? 'animate-spin' : ''} />{syncingFlomo ? '正在同步 Flomo' : flomoToken ? '同步 Flomo 笔记' : '连接 Flomo'}
        </button>
      </>}
    </div>}
  </div>

  return <div ref={root} className="library-capture relative">
    {headerHost ? createPortal(header, headerHost) : header}
    <div className="library-capture-composer" data-visible={open} aria-hidden={!open}>
      <div ref={composerBody}>
        {(mounted || open) && <LibraryNoteEditor key={editorVersion} handleRef={editorRef} workspace={workspace} draft={draft} open
          focusOnOpen={open && editorMode === 'open'} saving={saving} onChange={updateDraft}
          onClose={() => { if (folded) setEditorMode('default') }} onSave={saveDraft} />}
      </div>
    </div>
    {dropTarget === 'list' && <div className="pointer-events-none absolute left-1/2 top-full z-20 -translate-x-1/2 rounded-md border border-line-default bg-surface-card px-3 py-1.5 text-xs shadow-md">导入为素材</div>}
    {batch && <div className="mt-2 flex flex-wrap items-center gap-x-2 rounded-md border border-line-default bg-surface-card px-3 py-2 text-xs text-fg-secondary">
      <span role="status">正在导入 {batch.processed} / {batch.total}</span>
      <button type="button" className={actionClass} onClick={() => abort.current?.abort()}>取消</button>
    </div>}
  </div>
}
