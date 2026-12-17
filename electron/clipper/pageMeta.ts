import { parseHTML } from 'linkedom'
import type { ClipMeta } from './types'

const VIDEO_HOSTS = ['bilibili.com', 'b23.tv', 'youtube.com', 'youtu.be', 'xiaoyuzhoufm.com']

function isVideoUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    return VIDEO_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))
  } catch {
    return false
  }
}

function resolveMetaUrl(url: string, base: string): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url, base).href
  } catch {
    return undefined
  }
}

function cleanText(value: string | null | undefined): string {
  return (value || '').replace(/\s+/g, ' ').trim()
}

function formatDuration(seconds: string | null | undefined): string | undefined {
  const total = Number(seconds)
  if (!Number.isFinite(total) || total <= 0) return undefined
  const mins = Math.floor(total / 60)
  const secs = Math.round(total % 60)
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function extractPageMeta(url: string, rawHtml: string): ClipMeta {
  const { document } = parseHTML(rawHtml)
  const meta = (selector: string) => document.querySelector(selector)?.getAttribute('content') || ''
  const title = cleanText(
    meta('meta[property="og:title"]')
    || meta('meta[name="twitter:title"]')
    || document.querySelector('title')?.textContent,
  )
  const excerpt = cleanText(
    meta('meta[property="og:description"]')
    || meta('meta[name="description"]')
    || meta('meta[name="twitter:description"]')
    || document.querySelector('p')?.textContent,
  ).slice(0, 160)
  const siteName = cleanText(meta('meta[property="og:site_name"]'))
  const coverRaw = meta('meta[property="og:image"]')
    || meta('meta[name="twitter:image"]')
    || meta('meta[name="twitter:image:src"]')
    || document.querySelector('link[rel="image_src"]')?.getAttribute('href')
    || ''
  const faviconRaw = document.querySelector('link[rel~="icon"]')?.getAttribute('href')
    || document.querySelector('link[rel="shortcut icon"]')?.getAttribute('href')
    || ''
  const ogType = meta('meta[property="og:type"]').toLowerCase()
  const hasVideo = !!document.querySelector('meta[property="og:video"], meta[name="twitter:player:stream"]')
  const durationRaw = meta('meta[property="og:video:duration"]')
    || meta('meta[itemprop="duration"]')
  return {
    title: title || new URL(url).hostname,
    excerpt,
    coverImage: resolveMetaUrl(coverRaw, url),
    siteName: siteName || new URL(url).hostname,
    favicon: resolveMetaUrl(faviconRaw, url),
    contentKind: isVideoUrl(url) || ogType.startsWith('video') || hasVideo ? 'video' : 'web',
    duration: formatDuration(durationRaw),
  }
}
