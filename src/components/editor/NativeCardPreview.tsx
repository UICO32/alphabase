import type { MouseEventHandler } from 'react'
import '@blocknote/mantine/style.css'
import './card-blocknote-editor.css'

interface NativeCardPreviewProps {
  sanitizedHTML: string
  onClickCapture?: MouseEventHandler<HTMLDivElement>
}

export function NativeCardPreview({ sanitizedHTML, onClickCapture }: NativeCardPreviewProps) {
  return (
    <div
      className="bn-editor bn-default-styles card-preview-native card-preview-content"
      style={{ wordBreak: 'break-word', whiteSpace: 'break-spaces' }}
      dangerouslySetInnerHTML={{ __html: sanitizedHTML }}
      onClickCapture={onClickCapture}
    />
  )
}
