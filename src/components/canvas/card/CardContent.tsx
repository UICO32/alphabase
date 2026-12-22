import { lazy, memo, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Play } from 'lucide-react'
import type { BlockNoteEditorHandle, BlockNoteEditorProps } from '../../editor/BlockNoteEditor'
import { useCardStore } from '../../../stores/cardStore'
import { useLibraryStore } from '../../../stores/libraryStore'
import { usePanelStore } from '../../../stores/panelStore'
import { useIsDarkMode } from '../../../hooks/useIsDarkMode'
import { CardEditorEntry } from '../../editor/CardEditorEntry'
import { ClipCardFace } from './ClipCardFace'
import { inferContentKind } from '../../../utils/clipCards'
import { EMPTY_CARD_PREVIEW, sanitizePreviewHTML } from '../../../converters/previewSanitizer'
import { NativeCardPreview } from '../../editor/NativeCardPreview'

const ClipInlineWebview = lazy(() => import('./ClipInlineWebview').then(module => ({ default: module.ClipInlineWebview })))

interface CardContentProps {
  isEditing: boolean
  isSelected: boolean
  cardId: string
  content: string
  previewHTML?: string
  enforceInitialHeading?: boolean
  onChange: (content: string) => void
  onUserInput?: () => void
  onBlockLayout?: BlockNoteEditorProps['onBlockLayout']
  onRevealOverflow?: () => void
  onFocus?: () => void
  onBlur: () => void
  onCanvasMount?: () => void
  editorRef: React.Ref<BlockNoteEditorHandle>
  textColor: string
  maxTextHeight?: number
  onNavigateToCard?: (cardId: string) => void
  onTagClick?: (tagName: string) => void
  onAutoHeight?: (contentHeight: number) => void
}

export const CardContent = memo(function CardContent({
  isEditing,
  isSelected,
  cardId,
  content,
  previewHTML,
  enforceInitialHeading,
  onChange,
  onUserInput,
  onBlockLayout,
  onRevealOverflow,
  onFocus,
  onBlur,
  onCanvasMount,
  editorRef,
  textColor,
  maxTextHeight,
  onNavigateToCard,
  onTagClick,
  onAutoHeight,
}: CardContentProps) {
  const canScroll = isSelected || isEditing
  const isDarkMode = useIsDarkMode()
  const card = useCardStore(s => s.cards[cardId])
  const contentFontFamily = useLibraryStore(s => s.contentFontFamily)
  const contentKind = card ? inferContentKind(card) : null
  const isClipVisual = contentKind === 'web' || contentKind === 'video'
  const isEmbeddedWeb = contentKind === 'web' && !!card?.embedded
  const isWebMode = !isClipVisual && card?.viewMode === 'web' && !!card?.sourceUrl
  const textBodyRef = useRef<HTMLDivElement>(null)
  const editingScrollTopRef = useRef(0)

  useLayoutEffect(() => {
    const body = textBodyRef.current
    if (isEditing) {
      editingScrollTopRef.current = body?.scrollTop ?? 0
      return
    }

    const scrollTop = editingScrollTopRef.current
    if (!body || !scrollTop) return

    // 退出编辑后预览可能先展示上一版内容（延迟刷新），此时高度不足会夹紧
    // scrollTop；保留目标位置，等 previewHTML/content 更新后再次恢复。
    body.scrollTop = scrollTop
    if (body.scrollTop >= scrollTop - 1) {
      editingScrollTopRef.current = 0
      return
    }

    // 退出编辑时正文可能刚保存，预览可能要再提交一次才有足够的滚动高度。
    const frame = requestAnimationFrame(() => {
      body.scrollTop = scrollTop
      if (body.scrollTop >= scrollTop - 1) editingScrollTopRef.current = 0
    })
    return () => cancelAnimationFrame(frame)
  }, [isEditing, isWebMode, content, previewHTML])

  useLayoutEffect(() => {
    if (!onAutoHeight || isEditing) return
    const body = textBodyRef.current
    if (!body) return
    onAutoHeight(body.scrollHeight)
  }, [onAutoHeight, isEditing, content, previewHTML, contentFontFamily])

  const captureEditingScroll = (event: React.SyntheticEvent<HTMLDivElement>) => {
    editingScrollTopRef.current = event.currentTarget.scrollTop
  }

  return (
    <div
      className={`card-body min-h-0 flex-1 pb-4${canScroll ? ' nowheel' : ''}`}
      style={{
        color: textColor,
        cursor: isEditing ? 'text' : undefined,
        overflow: isEditing ? 'visible' : 'hidden',
        paddingBottom: isClipVisual ? 0 : undefined,
      }}
      onWheelCapture={canScroll ? (e) => e.stopPropagation() : undefined}
    >
      {!isEditing && isEmbeddedWeb ? (
        <Suspense fallback={<ClipCardFace cardId={cardId} kind="web" />}>
          <ClipInlineWebview cardId={cardId} />
        </Suspense>
      ) : !isEditing && isClipVisual ? (
        <ClipCardFace cardId={cardId} kind={contentKind} />
      ) : !isEditing && isWebMode && card?.sourceUrl ? (
        <CardWebPreview cardId={cardId} sourceUrl={card.sourceUrl} />
      ) : (
        <div
          ref={textBodyRef}
          className="card-body-text h-full overflow-y-auto px-4"
          style={{
            fontSize: 'var(--content-font-size, 14px)',
            lineHeight: 'var(--content-line-height, 1.6)',
            maxHeight: maxTextHeight,
          }}
          onScroll={isEditing ? captureEditingScroll : undefined}
          onWheel={!isEditing ? () => { editingScrollTopRef.current = 0 } : undefined}
          onBlurCapture={isEditing ? captureEditingScroll : undefined}
        >
          {isEditing ? (
            <CardEditorEntry
              entryKey={cardId}
              cardId={cardId}
              content={content}
              editorRef={editorRef}
              onCanvasMount={onCanvasMount}
              onChange={onChange}
              onUserInput={onUserInput}
              onBlockLayout={onBlockLayout}
              onRevealOverflow={onRevealOverflow}
              onFocus={onFocus}
              onBlur={onBlur}
              theme={isDarkMode ? 'dark' : 'light'}
              enforceInitialHeading={enforceInitialHeading}
              onNavigateToCard={onNavigateToCard}
              onTagClick={onTagClick}
            />
          ) : (
            <CardPreview cardId={cardId} content={content} previewHTML={previewHTML} />
          )}
        </div>
      )}
    </div>
  )
})

const CardPreview = memo(function CardPreview({ cardId, previewHTML }: Pick<CardContentProps, 'cardId' | 'previewHTML' | 'content'>) {
  // 画布正文接管编辑器时，不能先画上一版文字再等待空闲刷新。
  const raw = previewHTML || useCardStore.getState().getPreviewHTML(cardId, { requireCurrent: true }) || EMPTY_CARD_PREVIEW
  const sanitizedHTML = useMemo(() => sanitizePreviewHTML(raw), [raw])
  return (
    <NativeCardPreview
      sanitizedHTML={sanitizedHTML}
      onClickCapture={(e) => {
        const anchor = (e.target as HTMLElement).closest('a')
        if (anchor && (anchor.href.startsWith('http://') || anchor.href.startsWith('https://'))) {
          e.preventDefault()
          e.stopPropagation()
          useLibraryStore.getState().setWebviewUrl(anchor.href, cardId)
          usePanelStore.getState().openRightPanelPreview({ cardId, kind: 'web' })
        }
      }}
    />
  )
})

function getBilibiliEmbedUrl(url: string): string | null {
  const bvMatch = url.match(/BV[\w]+/i)
  if (!bvMatch) return null
  return `//player.bilibili.com/player.html?bvid=${bvMatch[0]}&autoplay=0&high_quality=1`
}

function CardWebPreview({ cardId, sourceUrl }: { cardId: string; sourceUrl: string }) {
  const [hovered, setHovered] = useState(false)
  const isBilibili = getBilibiliEmbedUrl(sourceUrl)

  const openInRightPanel = () => {
    useLibraryStore.getState().setWebviewUrl(sourceUrl, cardId)
    usePanelStore.getState().openRightPanelPreview({ cardId, kind: 'web' })
  }

  return (
    <div
      className="relative mx-4 flex h-full items-center justify-center overflow-hidden rounded-lg cursor-pointer"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={openInRightPanel}
    >
      <div
        className="flex flex-col items-center justify-center gap-2 rounded-lg w-full h-full"
        style={{
          background: 'var(--surface-card)',
          border: '1px solid var(--line-default)',
        }}
      >
        {isBilibili ? (
          <Play size={32} style={{ color: 'var(--fg-secondary)' }} />
        ) : (
          <ExternalLink size={32} style={{ color: 'var(--fg-secondary)' }} />
        )}
        <span className="text-xs text-fg-secondary truncate max-w-[80%]">
          {isBilibili ? '点击播放视频' : '点击查看网页'}
        </span>
      </div>
      {hovered && (
        <div
          className="absolute top-1 right-1 p-1 rounded-md"
          style={{ background: 'var(--surface-hover)' }}
        >
          <ExternalLink size={14} style={{ color: 'var(--fg-primary)' }} />
        </div>
      )}
    </div>
  )
}
