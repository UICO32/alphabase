import { CARD_LAYOUTS, type CardContentKind, type CardLayout } from '../types/card'
import type { GlobalCard } from '../stores/cardStore'

const VIDEO_HOSTS = ['bilibili.com', 'b23.tv', 'youtube.com', 'youtu.be', 'xiaoyuzhoufm.com']

export function isVideoUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    return VIDEO_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))
  } catch {
    return false
  }
}

/** 同一链接的不同写法归并到同一 clipId，用于转换去重和重复剪藏定位。 */
export function normalizeClipId(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    const path = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.protocol}//${parsed.host}${path}${parsed.search}`
  } catch {
    return url.trim()
  }
}

export function getClipId(card: Pick<GlobalCard, 'clipId' | 'sourceUrl'>): string | null {
  if (card.clipId) return card.clipId
  return card.sourceUrl ? normalizeClipId(card.sourceUrl) : null
}

/**
 * 新卡片用 contentKind 显式标记。旧卡片没有该字段时按现有字段推断：
 * sourceUrl + viewMode:web 视作网页/视频卡，其余带 sourceUrl 的视作文章卡。
 */
export function inferContentKind(
  card: Pick<GlobalCard, 'sourceUrl' | 'viewMode' | 'contentKind'>,
): CardContentKind | null {
  if (card.contentKind) return card.contentKind
  if (!card.sourceUrl) return null
  if (isVideoUrl(card.sourceUrl)) return 'video'
  return card.viewMode === 'web' ? 'web' : 'article'
}

export function getCardLayout(card: Pick<GlobalCard, 'layout'>): CardLayout {
  return card.layout && card.layout in CARD_LAYOUTS ? card.layout : 'standard'
}

export function getLayoutSize(layout: CardLayout) {
  return CARD_LAYOUTS[layout]
}

export function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function getVideoEmbedUrl(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.hostname.includes('bilibili.com') || parsed.hostname.includes('b23.tv')) {
      const bv = url.match(/BV[\w]+/i)
      if (bv) return `https://player.bilibili.com/player.html?bvid=${bv[0]}&autoplay=0&high_quality=1`
      return url
    }
    if (parsed.hostname.includes('youtube.com') || parsed.hostname.includes('youtu.be')) {
      let videoId = parsed.searchParams.get('v') || ''
      if (!videoId && parsed.hostname.includes('youtu.be')) videoId = parsed.pathname.slice(1)
      if (!videoId) {
        const match = parsed.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/)
        videoId = match?.[1] || ''
      }
      if (videoId) return `https://www.youtube.com/embed/${videoId}?autoplay=0&rel=0`
    }
  } catch {
    // fall through
  }
  return url
}

export function clipErrorMessage(err: unknown): string {
  const code = (err as Record<string, unknown>)?.code as string | undefined
  const msg = err instanceof Error ? err.message : '未知错误'
  switch (code) {
    case 'TIMEOUT': return '请求超时，请检查网络后重试'
    case 'NO_CONTENT': return '该页面无法提取有效内容'
    case 'WECHAT_CAPTCHA': return '微信反爬验证拦截，请在浏览器中打开文章后重试'
    case 'FETCH_ERROR': return `无法访问该页面 (${msg})`
    case 'CLI_NOT_FOUND': return '所需工具未安装，请先配置 Agent Reach'
    case 'CLI_TIMEOUT': return '提取超时，内容可能较大'
    case 'CLI_ERROR': return `工具执行失败: ${msg}`
    case 'UNSUPPORTED_PLATFORM': return '该功能仅在 Electron 桌面端可用'
    default: return `剪藏失败: ${msg}`
  }
}
