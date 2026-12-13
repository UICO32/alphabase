import DOMPurify from 'dompurify'
import { memo, useMemo, useState } from 'react'
import { ExternalLink, Play } from 'lucide-react'
import type { BlockNoteEditorHandle } from '../../editor/BlockNoteEditor'
import { useCardStore } from '../../../stores/cardStore'
import { useViewStore } from '../../../stores/viewStore'
import { useLibraryStore } from '../../../stores/libraryStore'
import { usePanelStore } from '../../../stores/panelStore'
import { useIsDarkMode } from '../../../hooks/useIsDarkMode'
import { CardEditorEntry } from '../../editor/CardEditorEntry'

interface CardContentProps {
  isEditing: boolean
  isSelected: boolean
  cardId: string
  content: string
  previewHTML?: string
  enforceInitialHeading?: boolean
  onChange: (content: string) => void
  onUserInput?: () => void
  onFocus?: () => void
  onBlur: () => void
  onCanvasMount?: () => void
  editorRef: React.Ref<BlockNoteEditorHandle>
  textColor: string
  onNavigateToCard?: (cardId: string) => void
  onTagClick?: (tagName: string) => void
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
  onFocus,
  onBlur,
  onCanvasMount,
  editorRef,
  textColor,
  onNavigateToCard,
  onTagClick,
}: CardContentProps) {
  const canScroll = isSelected || isEditing
  const isDarkMode = useIsDarkMode()
  const card = useCardStore(s => s.cards[cardId])
  const isWebMode = card?.viewMode === 'web' && !!card?.sourceUrl

  return (
    <div
      className="card-body min-h-0 flex-1 pb-4"
      style={{
        color: textColor,
        cursor: isEditing ? 'text' : undefined,
        overflow: isEditing ? 'visible' : 'hidden',
      }}
      onWheelCapture={canScroll ? (e) => e.stopPropagation() : undefined}
    >
      {!isEditing && isWebMode && card?.sourceUrl ? (
        <CardWebPreview cardId={cardId} sourceUrl={card.sourceUrl} />
      ) : (
        <div className="card-body-text h-full overflow-y-auto px-4" style={{ fontSize: '13px', lineHeight: '1.5' }}>
          {isEditing ? (
            <CardEditorEntry
              entryKey={cardId}
              cardId={cardId}
              content={content}
              editorRef={editorRef}
              onCanvasMount={onCanvasMount}
              onChange={onChange}
              onUserInput={onUserInput}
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
  const raw = previewHTML || useCardStore.getState().getPreviewHTML(cardId) || '<span style="opacity:0.5">点击编辑...</span>'
  const sanitizedHTML = useMemo(() => DOMPurify.sanitize(raw, { ALLOWED_URI_REGEXP: /^(?:(?:hepta-media|https?|mailto|tel|data):|[^a-zA-Z]|[^a-zA-Z]javascript:)/i, ADD_URI_SAFE_ATTR: ['type'] }), [raw])
  return (
    <div
      className="bn-editor bn-default-styles card-preview-native card-preview-content"
      style={{ wordBreak: 'break-word', whiteSpace: 'break-spaces' }}
      dangerouslySetInnerHTML={{ __html: sanitizedHTML }}
      onClickCapture={(e) => {
        const anchor = (e.target as HTMLElement).closest('a')
        if (anchor && (anchor.href.startsWith('http://') || anchor.href.startsWith('https://'))) {
          e.preventDefault()
          e.stopPropagation()
          const viewState = useViewStore.getState()
          if (!viewState.editingCardId) viewState.setEditingCardId(cardId)
          useLibraryStore.getState().setWebviewUrl(anchor.href, cardId)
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
    useViewStore.getState().setEditingCardId(cardId)
    usePanelStore.getState().setRightPanelActiveTab('editor')
    usePanelStore.getState().setRightPanelCollapsed(false)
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
