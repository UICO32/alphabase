import { useState, useRef, useEffect } from 'react'
import { Scissors, X } from 'lucide-react'
import { IconButton } from './IconButton'
import { Button } from './Button'
import { isValidHttpUrl } from '../../utils/clipper'
import { createClipCard } from '../../services/clipCardService'
import { useWorkspaceStore } from '../../stores/workspaceStore'

interface ClipUrlBarProps {
  open: boolean
  onClose: () => void
}

export function ClipUrlBar({ open, onClose }: ClipUrlBarProps) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const workspacePath = useWorkspaceStore((s) => s.currentWorkspace?.path)

  useEffect(() => {
    if (open) {
      setUrl('')
      setError('')
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [open])

  if (!open) return null

  const handleClip = () => {
    const trimmed = url.trim()
    if (!isValidHttpUrl(trimmed)) {
      setError('请输入有效的 HTTP/HTTPS 链接')
      return
    }
    createClipCard(trimmed, workspacePath)
    onClose()
  }

  return (
    <div
      className="ui-floating-surface ui-command-bar fixed bottom-20 left-1/2 flex items-center gap-2 rounded-xl px-3 py-2"
      style={{
        width: 'min(420px, calc(100vw - 2rem))',
        transform: 'translateX(-50%)',
      }}
    >
      <Scissors size={16} className="text-fg-primary shrink-0" />
      <input
        ref={inputRef}
        value={url}
        onChange={(e) => { setUrl(e.target.value); setError('') }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose()
          if (e.key === 'Enter') handleClip()
        }}
        placeholder="粘贴网页链接..."
        className="flex-1 bg-transparent outline-none text-sm text-fg-primary"
      />
      {url ? (
        <Button variant="primary" size="sm" onClick={handleClip} className="shrink-0">
          剪藏
        </Button>
      ) : null}
      <IconButton size="sm" variant="ghost" onClick={onClose} className="shrink-0" aria-label="关闭剪藏输入">
        <X size={14} />
      </IconButton>
      {error && (
        <span className="text-xs" style={{ color: 'var(--fg-danger)' }}>{error}</span>
      )}
    </div>
  )
}
