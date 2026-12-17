import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink, Loader2, X } from 'lucide-react'
import { useCard, useCardStore } from '../../../stores/cardStore'
import { useClipTaskStore } from '../../../stores/clipTaskStore'
import { useWorkspaceStore } from '../../../stores/workspaceStore'
import { convertWebCardToArticle } from '../../../services/clipCardService'
import { getHostname } from '../../../utils/clipCards'

function isSafeWebviewUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** 网页卡在画布内的常驻全页 webview。 */
export function ClipInlineWebview({ cardId }: { cardId: string }) {
  const card = useCard(cardId)
  const converting = useClipTaskStore((s) => s.converting[cardId])
  const [loading, setLoading] = useState(true)
  const webviewRef = useRef<Electron.WebviewTag>(null)
  const url = card?.sourceUrl || ''

  useEffect(() => {
    const webview = webviewRef.current
    if (!webview) return
    setLoading(true)
    const start = () => setLoading(true)
    const stop = () => setLoading(false)
    webview.addEventListener('did-start-loading', start)
    webview.addEventListener('did-stop-loading', stop)
    webview.addEventListener('dom-ready', stop)
    return () => {
      webview.removeEventListener('did-start-loading', start)
      webview.removeEventListener('did-stop-loading', stop)
      webview.removeEventListener('dom-ready', stop)
    }
  }, [cardId, url])

  const openExternal = useCallback(async () => {
    if (!isSafeWebviewUrl(url)) return
    try {
      await window.electronAPI.shell.openExternal(url)
    } catch {
      // 主进程负责外部链接权限。
    }
  }, [url])

  const exitEmbed = useCallback(() => {
    useCardStore.getState().updateCard(cardId, { embedded: false })
  }, [cardId])

  if (!card?.sourceUrl) return null

  return (
    <div
      className="clip-inline-webview nodrag nowheel nopan relative h-full min-h-0 overflow-hidden"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="absolute right-1.5 top-10 z-20 flex items-center gap-1 rounded-md border border-line-default bg-surface-panel/95 p-1 shadow-sm">
        <button
          type="button"
          onClick={openExternal}
          title="在浏览器中打开"
          aria-label="在浏览器中打开"
          className="flex h-6 w-6 items-center justify-center rounded text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary"
        >
          <ExternalLink size={13} />
        </button>
        <button
          type="button"
          disabled={converting}
          onClick={() => { void convertWebCardToArticle(cardId, useWorkspaceStore.getState().currentWorkspace?.path) }}
          className="flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary disabled:opacity-50"
        >
          {converting && <Loader2 size={11} className="animate-spin" />}
          转为文章
        </button>
        <button
          type="button"
          onClick={exitEmbed}
          title="退出嵌入"
          aria-label="退出嵌入"
          className="flex h-6 w-6 items-center justify-center rounded text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary"
        >
          <X size={13} />
        </button>
      </div>
      <div className="absolute left-2 top-10 z-20 max-w-[45%] truncate rounded bg-surface-panel/90 px-1.5 py-0.5 text-[10px] text-fg-secondary">
        {getHostname(url)}
      </div>
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-background">
          <Loader2 size={18} className="animate-spin text-fg-secondary" />
        </div>
      )}
      {isSafeWebviewUrl(url) ? (
        <webview
          ref={webviewRef as any}
          id={`clip-webview-${cardId}`}
          src={url}
          style={{ width: '100%', height: '100%' }}
          partition="persist:webview"
          httpreferrer=""
          useragent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36"
        />
      ) : (
        <div className="p-3 text-sm text-fg-secondary">不支持打开此链接</div>
      )}
    </div>
  )
}
