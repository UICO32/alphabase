interface CollapsedContentProps {
  body: string
  isEmpty: boolean
  textColor: string
  thumbnailUrl?: string
  thumbnailFallback?: string
}

export function CollapsedContent({
  body,
  isEmpty,
  textColor,
  thumbnailUrl,
  thumbnailFallback,
}: CollapsedContentProps) {
  const showThumbnail = !!(thumbnailUrl || thumbnailFallback)

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 items-center gap-2.5 overflow-hidden px-3 pb-2"
    >
      {showThumbnail && (
        <span
          data-testid="collapsed-card-thumbnail"
          className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md"
          style={{ background: 'var(--surface-card-hover)' }}
        >
          {thumbnailUrl ? (
            <img
              src={thumbnailUrl}
              alt=""
              loading="lazy"
              draggable={false}
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="text-xs font-semibold text-fg-tertiary">{thumbnailFallback}</span>
          )}
        </span>
      )}
      {(body || isEmpty) && (
        <span
          className="min-w-0 flex-1"
          style={{
            color: textColor,
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 2,
            overflow: 'hidden',
            fontSize: 13,
            lineHeight: 1.35,
            opacity: body ? 0.7 : 0.5,
          }}
        >
          {body || '空卡片'}
        </span>
      )}
    </div>
  )
}
