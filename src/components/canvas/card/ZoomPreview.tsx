import { memo, useMemo } from 'react'
import { useCardStore } from '../../../stores/cardStore'
import { useLibraryStore } from '../../../stores/libraryStore'
import { extractTitleFromJSON, extractPreviewTextFromHTML } from '../utils/cardPreview'
import './zoomPreview.css'

interface ZoomPreviewProps {
  cardId: string
  content: string
  previewHTML?: string
}

export const ZoomPreview = memo(function ZoomPreview({
  cardId,
  content,
  previewHTML,
}: ZoomPreviewProps) {
  const isVisible = useLibraryStore(state => state.isZoomPreviewVisible)

  return isVisible
    ? <VisibleZoomPreview cardId={cardId} content={content} previewHTML={previewHTML} />
    : null
})

const VisibleZoomPreview = memo(function VisibleZoomPreview({
  cardId,
  content,
  previewHTML,
}: ZoomPreviewProps) {
  const { text, isTitle } = useMemo(() => {
    const title = extractTitleFromJSON(content).trim()
    if (title) return { text: title, isTitle: true }
    const html = previewHTML || useCardStore.getState().getPreviewHTML(cardId) || ''
    return { text: html ? extractPreviewTextFromHTML(html) : '', isTitle: false }
  }, [content, previewHTML, cardId])

  if (!text) return null

  return (
    <div aria-hidden="true" className="zoom-preview">
      <span className="zoom-preview-text" data-title={isTitle}>
        {text}
      </span>
    </div>
  )
})
