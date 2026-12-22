import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { ArrowLeft, ArrowUpRight, Download, ExternalLink, File, FileText, Globe, Image, Link2, Pencil, Send, Video } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { projectContent } from '../../content/projection'
import { resolveMediaUrlForDisplay } from '../../media/resolveMediaUrl'
import { useCardStore, type GlobalCard } from '../../stores/cardStore'
import { useTrashStore } from '../../stores/trashStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { extractPreviewTextFromHTML } from '../canvas/utils/cardPreview'
import { NativeCardPreview } from '../editor/NativeCardPreview'
import { buildCardPreviewSemantics } from './cardPreview/previewSemantics'
import { saveLibraryNote } from './libraryCaptureData'
import { getAssetKind } from './libraryAssets'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'
import './libraryReferences.css'

type OpenReference = (id: string, focusId?: string) => void

const kindIcons = { image: Image, pdf: FileText, file: File, web: Globe, video: Video }
const kindLabels = { image: '图片', pdf: 'PDF', file: '文件', web: '网页', video: '视频' }
const annotationDrafts = new Map<string, string>()
const pendingAnnotations = new Map<string, Promise<string>>()
const annotationTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

function getSourceText(card: GlobalCard) {
  return projectContent(card.content).blocks.map(block => block.text).join(' ').slice(0, 280)
    || extractPreviewTextFromHTML(card.previewHTML ?? '')
}

function getSourceTitle(card: GlobalCard) {
  const kind = getAssetKind(card)
  return card.title?.trim() || (kind ? card.siteName || kindLabels[kind] : getSourceText(card).slice(0, 32)) || '笔记'
}

function getCoverUrl(card: GlobalCard, workspacePath: string | null) {
  return resolveMediaUrlForDisplay(card.coverImage || (getAssetKind(card) === 'image' ? card.assetUrl || '' : ''), workspacePath)
}

function ReferenceThumbnail({ source, workspacePath }: { source?: GlobalCard; workspacePath: string | null }) {
  const kind = source && getAssetKind(source)
  const Icon = kind ? kindIcons[kind] : Link2
  const cover = source ? getCoverUrl(source, workspacePath) : ''
  const [failedCover, setFailedCover] = useState('')

  return (
    <span className="library-reference-thumbnail shrink-0 overflow-hidden rounded border border-line-default bg-background" aria-hidden="true">
      {cover && cover !== failedCover ? (
        <img className="h-full w-full object-cover" src={cover} alt="" loading="lazy" onError={() => setFailedCover(cover)} />
      ) : source && !kind ? (
        <span className="library-reference-thumbnail-text">{getSourceText(source) || getSourceTitle(source)}</span>
      ) : <Icon size={14} />}
    </span>
  )
}

export function LibraryReference({ card, onOpen }: { card: GlobalCard; onOpen: OpenReference }) {
  const source = useCardStore(s => card.referenceId ? s.cards[card.referenceId] : undefined)
  const inTrash = useTrashStore(s => s.items.some(item => item.cardId === card.referenceId && item.kind !== 'board'))
  const workspacePath = useWorkspaceStore(s => s.currentWorkspace?.path ?? null)
  if (!card.referenceId) return null

  const deleted = Boolean(source?.deletedAt || inTrash)
  const title = source ? getSourceTitle(source) : card.referenceTitle || '来源'
  const stateLabel = deleted ? '来源已移入回收站' : !source ? '来源已删除' : ''
  const content = (
    <>
      <ReferenceThumbnail source={source} workspacePath={workspacePath} />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {stateLabel ? <span className="shrink-0 text-fg-tertiary">{stateLabel}</span> : <ArrowUpRight className="shrink-0" size={14} />}
    </>
  )
  const className = 'library-reference flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-fg-secondary'
  if (stateLabel || !source) {
    return <div className={className} title={title} onClick={event => event.stopPropagation()}>{content}</div>
  }

  return (
    <button
      type="button"
      className={`${className} focus-ring`}
      aria-label={`查看来源 ${title}`}
      title={title}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation()
        onOpen(source.id, card.id)
      }}
    >
      {content}
    </button>
  )
}

function SourcePreview({ card, title, workspacePath }: { card: GlobalCard; title: string; workspacePath: string | null }) {
  const kind = getAssetKind(card)
  const cardPreviewHTML = useCardStore(s => kind ? undefined : s.getPreviewHTML(card.id, { requireCurrent: true }))
  const [failedUrl, setFailedUrl] = useState('')
  const cover = kind === 'image' && card.assetUrl
    ? resolveMediaUrlForDisplay(card.assetUrl, workspacePath)
    : getCoverUrl(card, workspacePath)
  const preview = useMemo(() => kind ? undefined : buildCardPreviewSemantics({
    content: card.content,
    title: card.title,
    previewHTML: cardPreviewHTML ?? card.previewHTML,
  }), [kind, card.content, card.title, cardPreviewHTML, card.previewHTML])

  if (!kind) {
    return preview?.bodyHTML
      ? <NativeCardPreview sanitizedHTML={preview.bodyHTML} />
      : <p className="whitespace-pre-wrap break-words text-sm">{getSourceText(card) || '无正文'}</p>
  }

  const Icon = kindIcons[kind]
  const localVideo = kind === 'video' && card.assetUrl?.startsWith('hepta-media://')
    ? resolveMediaUrlForDisplay(card.assetUrl, workspacePath)
    : ''
  const unavailable = (kind === 'image' && cover && failedUrl === cover) || (localVideo && failedUrl === localVideo)
  return (
    <div className="flex flex-col items-center gap-3">
      {localVideo && localVideo !== failedUrl ? (
        <video className="library-detail-media" controls preload="metadata" src={localVideo} onError={() => setFailedUrl(localVideo)} />
      ) : cover && cover !== failedUrl ? (
        <img className="library-detail-media" src={cover} alt={title} onError={() => setFailedUrl(cover)} />
      ) : (
        <div className="flex min-h-24 w-full flex-col items-center justify-center gap-2 rounded-lg border border-line-default bg-background p-5 text-center text-fg-secondary">
          <Icon size={30} strokeWidth={1.5} />
          <span className="break-all text-sm">{title}</span>
        </div>
      )}
      {unavailable && <p className="text-sm text-fg-secondary">原文件不可用</p>}
      {(card.siteName || card.duration) && (
        <p className="text-sm text-fg-secondary">{[card.siteName, card.duration].filter(Boolean).join(' · ')}</p>
      )}
      {card.excerpt && <p className="self-start whitespace-pre-wrap break-words text-sm text-fg-secondary">{card.excerpt}</p>}
    </div>
  )
}

export interface LibraryAnnotationActions {
  focusId?: string
  onEdit: (id: string) => void
  onOpen: OpenReference
}

interface LibraryAnnotationProps extends Pick<LibraryAnnotationActions, 'focusId' | 'onEdit'> {
  card: GlobalCard
}

export function LibraryAnnotations(props: LibraryAnnotationProps) {
  const workspacePath = useWorkspaceStore(s => s.currentWorkspace?.path ?? null)
  const draftKey = JSON.stringify([workspacePath, props.card.id])
  return <AnnotationSection key={JSON.stringify([draftKey, props.focusId])} {...props} draftKey={draftKey} />
}

function AnnotationSection({ card, focusId, onEdit, draftKey }: LibraryAnnotationProps & { draftKey: string }) {
  const notes = useCardStore(useShallow(s => Object.values(s.cards).filter(note => note.referenceId === card.id && !note.deletedAt && !note.boardOnly)))
  const sortedNotes = useMemo(() => [...notes].sort((a, b) => b.createdAt - a.createdAt), [notes])
  const noteInput = useRef<HTMLTextAreaElement>(null)
  const selectedNote = useRef<HTMLButtonElement>(null)
  const [reopenedPending] = useState(() => pendingAnnotations.get(draftKey))
  const [draft, setDraft] = useState(() => annotationDrafts.get(draftKey) ?? '')
  const [saving, setSaving] = useState(Boolean(reopenedPending))
  const [saveError, setSaveError] = useState(false)
  const annotationTarget = getAssetKind(card) ? '这份素材' : '这张笔记'

  useEffect(() => {
    if (focusId === undefined) return
    const target = focusId === '' ? noteInput.current : selectedNote.current
    if (!target) return
    const frame = requestAnimationFrame(() => {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [focusId])

  useEffect(() => {
    if (!reopenedPending) return
    let active = true
    void reopenedPending.then(
      () => { if (active) setDraft(annotationDrafts.get(draftKey) ?? '') },
      () => { if (active) setSaveError(true) },
    ).finally(() => { if (active) setSaving(false) })
    return () => { active = false }
  }, [draftKey, reopenedPending])

  async function submitNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft.trim() || pendingAnnotations.has(draftKey)) return
    setSaving(true)
    setSaveError(false)
    try {
      const saved = saveLibraryNote(draft.trim(), card.id)
      pendingAnnotations.set(draftKey, saved)
      await saved
      if (annotationDrafts.get(draftKey) === draft) annotationDrafts.delete(draftKey)
      setDraft(annotationDrafts.get(draftKey) ?? '')
    } catch {
      setSaveError(true)
    } finally {
      pendingAnnotations.delete(draftKey)
      setSaving(false)
    }
  }

  return (
    <section className="library-detail-notes min-w-0 space-y-2 pb-3" aria-label="批注列表">
      <form className="library-annotation-composer" onSubmit={submitNote}>
        <textarea
          ref={noteInput}
          value={draft}
          readOnly={saving}
          aria-label={`写下你对${annotationTarget}的想法`}
          placeholder={`写下你对${annotationTarget}的想法…`}
          className="min-w-0 flex-1 resize-none bg-transparent text-sm outline-none"
          rows={2}
          onChange={event => {
            const value = event.target.value
            setDraft(value)
            if (value) annotationDrafts.set(draftKey, value)
            else annotationDrafts.delete(draftKey)
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <button
          type="submit"
          disabled={saving || !draft.trim()}
          aria-label={saving ? '发送中' : '发送批注'}
          className="library-send-button"
        >
          <Send size={16} aria-hidden="true" />
        </button>
        {saveError && <p className="basis-full text-xs text-fg-secondary" role="alert">未能保存，内容已保留</p>}
      </form>
      {sortedNotes.length > 0 && (
        <ul className="divide-y divide-line-default">
          {sortedNotes.map(note => {
            const created = new Date(note.createdAt)
            const text = projectContent(note.content).blocks.map(block => block.text).join('\n')
              || extractPreviewTextFromHTML(note.previewHTML ?? '')
            return (
              <li key={note.id}>
                <button
                  type="button"
                  ref={note.id === focusId ? selectedNote : undefined}
                  data-highlighted={note.id === focusId || undefined}
                  className="library-detail-note focus-ring block w-full rounded-md px-2 py-2.5 text-left hover:bg-surface-card-hover"
                  onClick={() => onEdit(note.id)}
                >
                  {note.title && <span className="block break-words text-sm font-medium">{note.title}</span>}
                  <span className="block whitespace-pre-wrap break-words text-sm">{text || (!note.title && '笔记')}</span>
                  {Number.isFinite(created.getTime()) && (
                    <time className="mt-1 block text-xs text-fg-tertiary" dateTime={created.toISOString()}>{annotationTime.format(created)}</time>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

interface LibraryDetailProps extends LibraryAnnotationActions {
  card: GlobalCard
  onClose: () => void
}

export function LibraryDetail({ card, focusId, onClose, onEdit, onOpen }: LibraryDetailProps) {
  const workspacePath = useWorkspaceStore(s => s.currentWorkspace?.path ?? null)
  const renameInput = useRef<HTMLInputElement>(null)
  const [editingTitle, setEditingTitle] = useState(false)
  const [openError, setOpenError] = useState(false)
  const title = getSourceTitle(card)
  const kind = getAssetKind(card)
  const original = card.sourceUrl || card.assetUrl || card.coverImage || ''
  const external = /^https?:\/\//i.test(original)
  const downloadUrl = original.startsWith('hepta-media://') ? resolveMediaUrlForDisplay(original, workspacePath) : ''

  function submitTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = renameInput.current?.value.trim()
    if (value && value !== title) useCardStore.getState().updateCard(card.id, { title: value })
    setEditingTitle(false)
  }

  async function openOriginal(event: MouseEvent<HTMLAnchorElement>) {
    if (!window.electronAPI?.shell) return
    event.preventDefault()
    setOpenError(false)
    try {
      await window.electronAPI.shell.openExternal(original)
    } catch {
      setOpenError(true)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent
        aria-describedby={undefined}
        className="library-detail max-w-[1100px] gap-0 p-0"
        showCloseButton={false}
        onClick={event => event.stopPropagation()}
        onOpenAutoFocus={event => { if (focusId !== undefined) event.preventDefault() }}
        onEscapeKeyDown={event => {
          if (editingTitle) {
            event.preventDefault()
            setEditingTitle(false)
          }
        }}
      >
        <header className="flex min-w-0 items-center gap-2 border-b border-line-default px-3 py-3">
          <button type="button" className="library-detail-action" aria-label="返回" title="返回" onClick={onClose}><ArrowLeft size={17} /></button>
          <DialogTitle className={editingTitle ? 'sr-only' : 'min-w-0 flex-1 truncate text-sm'} title={title}>{title}</DialogTitle>
          {editingTitle && (
            <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={submitTitle}>
              <input
                ref={renameInput}
                autoFocus
                aria-label="标题"
                defaultValue={title}
                className="focus-ring min-w-0 flex-1 rounded border border-line-default bg-background px-2 py-1 text-sm"
              />
              <button type="submit" className="library-detail-action text-xs">保存</button>
            </form>
          )}
          {!editingTitle && <button type="button" className="library-detail-action" aria-label="更改标题" title="更改标题" onClick={() => setEditingTitle(true)}><Pencil size={15} /></button>}
          {external && (
            <a className="library-detail-action" aria-label="打开原链接" title="打开原链接" href={original} target="_blank" rel="noreferrer" onClick={openOriginal}><ExternalLink size={16} /></a>
          )}
          {downloadUrl && (
            <a className="library-detail-action" aria-label="下载原文件" title="下载原文件" href={downloadUrl} download={title}><Download size={16} /></a>
          )}
          {!kind && <button type="button" className="library-detail-action whitespace-nowrap text-xs" onClick={() => onEdit(card.id)}>编辑笔记</button>}
        </header>
        {openError && <p role="alert" className="px-4 py-2 text-sm text-fg-secondary">无法打开原链接</p>}
        <div className="library-detail-body p-4">
          <div className="min-w-0 pb-4">
            <SourcePreview card={card} title={title} workspacePath={workspacePath} />
            {card.referenceId && <div className="mt-4"><LibraryReference card={card} onOpen={onOpen} /></div>}
          </div>
        </div>
        <div className="library-annotation-footer">
          <LibraryAnnotations card={card} focusId={focusId} onEdit={onEdit} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
