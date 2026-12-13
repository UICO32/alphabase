interface CollapsedContentProps {
  body: string
  isEmpty: boolean
  textColor: string
}

export function CollapsedContent({ body, isEmpty, textColor }: CollapsedContentProps) {

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col justify-center overflow-hidden px-4 pb-2"
    >
      {(body || isEmpty) && (
        <span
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
