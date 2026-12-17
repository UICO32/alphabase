import { memo } from 'react'
import { Loader2, Play } from 'lucide-react'
import { useCard } from '../../../stores/cardStore'
import { useClipTaskStore } from '../../../stores/clipTaskStore'
import { useLibraryStore } from '../../../stores/libraryStore'
import { usePanelStore } from '../../../stores/panelStore'
import { getCardLayout, getHostname, getVideoEmbedUrl } from '../../../utils/clipCards'

interface ClipCardFaceProps {
  cardId: string
  kind: 'web' | 'video'
}

export const ClipCardFace = memo(function ClipCardFace({ cardId, kind }: ClipCardFaceProps) {
  const card = useCard(cardId)
  const converting = useClipTaskStore((s) => s.converting[cardId])
  if (!card?.sourceUrl) return null

  const layout = getCardLayout(card)
  const site = card.siteName || getHostname(card.sourceUrl)
  const title = card.title || site
  const initial = (site || title).slice(0, 1).toUpperCase()
  const cover = card.coverImage

  const openViewer = () => {
    if (kind === 'web') {
      useLibraryStore.getState().setWebviewUrl(card.sourceUrl!, cardId)
    } else {
      useLibraryStore.getState().setWebviewUrl(getVideoEmbedUrl(card.sourceUrl!), cardId)
    }
    usePanelStore.getState().openRightPanelPreview({ cardId, kind: 'web' })
  }

  const coverNode = cover ? (
    <img src={cover} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
  ) : (
    <div
      className="flex h-full w-full items-center justify-center"
      style={{ background: 'linear-gradient(135deg, var(--surface-card-hover), var(--surface-panel))' }}
    >
      <span className="text-2xl font-semibold text-fg-tertiary">{initial}</span>
    </div>
  )

  const playBadge = kind === 'video' && (
    <span className="absolute inset-0 flex items-center justify-center">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white shadow-sm">
        <Play size={16} fill="currentColor" />
      </span>
    </span>
  )

  const sourceLine = (
    <span className="truncate text-[10px] leading-4 text-fg-tertiary">
      {site}{card.duration ? ` · ${card.duration}` : ''}
    </span>
  )

  if (layout === 'wide') {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={`打开${title}`}
        className="clip-card-face nodrag relative h-full cursor-pointer overflow-hidden p-1.5"
        onClick={(event) => { event.stopPropagation(); openViewer() }}
        onKeyDown={(event) => { if (event.key === 'Enter') openViewer() }}
      >
        <div className="flex h-full">
          <div className="relative h-full w-[124px] shrink-0 overflow-hidden rounded-lg">
            {coverNode}
            {playBadge}
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-2.5 py-1">
            <span className="line-clamp-1 min-w-0 text-[13px] font-semibold leading-snug text-fg-primary" title={title}>{title}</span>
            {card.excerpt && <span className="line-clamp-1 min-w-0 text-[11px] text-fg-secondary" title={card.excerpt}>{card.excerpt}</span>}
            {sourceLine}
          </div>
        </div>
        {converting && <ConvertingOverlay />}
      </div>
    )
  }

  if (layout === 'square') {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={`打开${title}`}
        className="clip-card-face relative nodrag h-full cursor-pointer overflow-hidden p-1.5"
        onClick={(event) => { event.stopPropagation(); openViewer() }}
        onKeyDown={(event) => { if (event.key === 'Enter') openViewer() }}
      >
        <div className="relative h-full overflow-hidden rounded-lg">
          <div className="absolute inset-0">{coverNode}</div>
          {playBadge}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 p-3">
            <span className="line-clamp-1 min-w-0 text-[13px] font-semibold leading-snug text-white drop-shadow-sm" title={title}>{title}</span>
            {card.excerpt && <span className="line-clamp-1 min-w-0 text-[11px] text-white/75" title={card.excerpt}>{card.excerpt}</span>}
            <span className="truncate text-[10px] leading-4 text-white/60">{site}</span>
          </div>
        </div>
        {converting && <ConvertingOverlay />}
      </div>
    )
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`打开${title}`}
      className="clip-card-face nodrag relative h-full cursor-pointer overflow-hidden p-1.5"
      onClick={(event) => { event.stopPropagation(); openViewer() }}
      onKeyDown={(event) => { if (event.key === 'Enter') openViewer() }}
    >
      <div className="flex h-full flex-col">
        <div className="relative h-[120px] shrink-0 overflow-hidden rounded-lg">
          {coverNode}
          {playBadge}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-1 px-2.5 pb-1 pt-1.5">
          <span className="line-clamp-1 min-w-0 text-[13px] font-semibold leading-snug text-fg-primary" title={title}>{title}</span>
          {card.excerpt && <span className="line-clamp-1 min-w-0 text-[11px] text-fg-secondary" title={card.excerpt}>{card.excerpt}</span>}
          {sourceLine}
        </div>
      </div>
      {converting && <ConvertingOverlay />}
    </div>
  )
})

function ConvertingOverlay() {
  return (
    <span className="absolute inset-0 z-10 flex items-center justify-center gap-1.5 bg-background/70 text-xs text-fg-secondary">
      <Loader2 size={14} className="animate-spin" />
      抽取文章中…
    </span>
  )
}
