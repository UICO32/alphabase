import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Copy, Minus, Plus, Search } from 'lucide-react'
import { Button } from './Button'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { publishOcr } from '../../stores/contentIndex'
import type { OcrResult } from '../../content/projection'
import { showToast } from '../../utils/toast'
import './imageOcrDialog.css'

function previewUrlFor(media: string, workspacePath: string | undefined) {
  const src = /^media\//i.test(media) ? `hepta-media://${media.slice(6)}` : media
  if (!workspacePath || !/^hepta-media:\/\//i.test(src)) return src
  try {
    const url = new URL(src)
    url.searchParams.set('workspace', workspacePath.replace(/\\/g, '/'))
    return url.href
  } catch {
    return src
  }
}

interface ImageOcrDialogProps {
  media: string
  name?: string
  initialQuery?: string
  onClose: () => void
}

export function ImageOcrDialog({ media, name, initialQuery = '', onClose }: ImageOcrDialogProps) {
  const workspacePath = useWorkspaceStore((state) => state.currentWorkspace?.path)
  const previewUrl = useMemo(() => previewUrlFor(media, workspacePath), [media, workspacePath])
  const [result, setResult] = useState<OcrResult>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState(initialQuery)
  const [matchIndex, setMatchIndex] = useState(0)
  const [hoverLine, setHoverLine] = useState<number | null>(null)
  const [focusLine, setFocusLine] = useState<number | null>(null)
  const [zoom, setZoom] = useState(1)
  const [previewSize, setPreviewSize] = useState({ width: 0, height: 0 })
  const [imageSize, setImageSize] = useState<{ width: number; height: number }>()
  const [imageError, setImageError] = useState(false)
  const previewRef = useRef<HTMLDivElement>(null)
  const imageBoxRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let current = true
    const recognize = async () => {
      try {
        const ocr = window.electronAPI?.ocr
        if (!ocr) throw new Error('当前设备不支持本地文字识别')
        if (!workspacePath) throw new Error('请先打开工作区')
        const next = await ocr.recognize(workspacePath, media)
        publishOcr(workspacePath, media, next)
        if (current) setResult(next)
      } catch (cause) {
        if (current) setError(cause instanceof Error ? cause.message : '文字识别失败')
      }
    }
    void recognize()
    return () => { current = false }
  }, [media, attempt, workspacePath])

  useEffect(() => {
    const preview = previewRef.current
    if (!preview) return
    const observer = new ResizeObserver(([entry]) => {
      setPreviewSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(preview)
    return () => observer.disconnect()
  }, [])

  const keyword = query.trim().toLowerCase()
  const matches = useMemo(() => (keyword && result
    ? result.lines.flatMap((line, index) => line.text.toLowerCase().includes(keyword) ? [index] : [])
    : []), [keyword, result])
  const matchingLines = useMemo(() => new Set(matches), [matches])
  const match = matches[matchIndex]
  const activeLine = hoverLine ?? focusLine ?? match
  const activeBox = activeLine === undefined ? undefined : result?.lines[activeLine]
  const fit = imageSize && Math.min(1, previewSize.width / imageSize.width, previewSize.height / imageSize.height)

  useEffect(() => {
    listRef.current?.querySelector(`[data-line="${match}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [match])

  useEffect(() => {
    const box = imageBoxRef.current
    const preview = previewRef.current
    if (!box || !preview) return
    const target = box.getBoundingClientRect()
    const bounds = preview.getBoundingClientRect()
    const outside = target.left < bounds.left || target.right > bounds.right
      || target.top < bounds.top || target.bottom > bounds.bottom
    if (outside) {
      preview.scrollBy({
        left: target.left + (target.width - bounds.width) / 2 - bounds.left,
        top: target.top + (target.height - bounds.height) / 2 - bounds.top,
      })
    }
  }, [activeBox, fit, zoom])

  const updateQuery = (value: string) => {
    setQuery(value)
    setMatchIndex(0)
    setFocusLine(null)
  }

  const stepMatch = (step: number) => {
    setFocusLine(null)
    setMatchIndex((index) => (index + step + matches.length) % matches.length)
  }

  const copyText = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.lines.map((line) => line.text).join('\n'))
      showToast('已复制识别文字')
    } catch {
      showToast('复制失败，请选中文字后手动复制')
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        aria-describedby={undefined}
        className="image-ocr-dialog max-w-[1120px]"
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}
      >
        <header className="image-ocr-header">
          <DialogTitle>识别文字</DialogTitle>
          {name && <span className="image-ocr-name" title={name}>{name}</span>}
        </header>
        <div className="image-ocr-body">
          <section className="image-ocr-image-pane" aria-label="原图">
            <div className="image-ocr-zoom">
              <Button size="sm" aria-label="缩小图片" disabled={zoom <= 1} onClick={() => setZoom((value) => value / 2)}>
                <Minus size={14} />
              </Button>
              <Button size="sm" aria-label="适合窗口" title="适合窗口" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</Button>
              <Button size="sm" aria-label="放大图片" disabled={!imageSize || zoom >= 8} onClick={() => setZoom((value) => value * 2)}>
                <Plus size={14} />
              </Button>
            </div>
            <div className="image-ocr-image-scroll" ref={previewRef}>
              {imageError ? <p className="image-ocr-status">无法加载图片预览</p> : (
                <div className="image-ocr-image" style={{ width: imageSize && fit ? imageSize.width * fit * zoom : 0 }}>
                  <img
                    src={previewUrl}
                    alt={name || '原图'}
                    draggable={false}
                    onLoad={({ currentTarget }) => setImageSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
                    onError={() => setImageError(true)}
                  />
                  {activeBox && result && result.width > 0 && result.height > 0 && (
                    <div
                      aria-hidden="true"
                      className="image-ocr-highlight"
                      ref={imageBoxRef}
                      style={{
                        left: `${activeBox.x / result.width * 100}%`,
                        top: `${activeBox.y / result.height * 100}%`,
                        width: `${activeBox.width / result.width * 100}%`,
                        height: `${activeBox.height / result.height * 100}%`,
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          </section>
          <section className="image-ocr-text-pane" aria-label="识别结果">
            {result?.lines.length ? (
              <>
                <div className="image-ocr-text-tools">
                  <div className="image-ocr-search">
                    <Search size={15} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label="查找识别文字"
                      placeholder="查找文字"
                      value={query}
                      onChange={(event) => updateQuery(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && matches.length) stepMatch(event.shiftKey ? -1 : 1)
                      }}
                    />
                    {keyword && <output aria-live="polite">{matches.length ? `${matchIndex + 1}/${matches.length}` : '0/0'}</output>}
                  </div>
                  <Button size="sm" aria-label="上一处匹配" disabled={matches.length < 2} onClick={() => stepMatch(-1)}><ChevronUp size={14} /></Button>
                  <Button size="sm" aria-label="下一处匹配" disabled={matches.length < 2} onClick={() => stepMatch(1)}><ChevronDown size={14} /></Button>
                  <Button size="sm" aria-label="复制全文" title="复制全文" onClick={copyText}><Copy size={14} /></Button>
                </div>
                <div className="image-ocr-lines" ref={listRef}>
                  {result.lines.map((line, index) => (
                    <div
                      key={index}
                      className="image-ocr-line"
                      data-line={index}
                      data-active={activeLine === index || undefined}
                      data-match={matchingLines.has(index) || undefined}
                      tabIndex={0}
                      onFocus={() => setFocusLine(index)}
                      onBlur={() => setFocusLine(null)}
                      onMouseEnter={() => setHoverLine(index)}
                      onMouseLeave={() => setHoverLine(null)}
                    >
                      {line.text}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="image-ocr-status" role="status">
                {error || (result ? '未识别到文字' : '正在本地识别文字…')}
                {error && (
                  <Button size="sm" onClick={() => { setError(''); setAttempt((value) => value + 1) }}>重试</Button>
                )}
              </div>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}
