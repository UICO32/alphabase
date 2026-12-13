import { useEffect, useState } from 'react'

/**
 * 目标地址解码完成后再切换 <img src>。
 *
 * 直接改 src 会让元素在重新解码期间没有可画的内容，缩放时表现为图片闪白；
 * 先离屏解码，命中缓存且可绘制后才替换，旧图在这段时间里一直可见。
 * 解码失败（404、坏文件）时保持旧图，避免把卡片闪成错误占位。
 */
export function useDecodedImageUrl(nextUrl: string | null): string | null {
  const [shownUrl, setShownUrl] = useState(nextUrl)

  useEffect(() => {
    if (nextUrl === null) return
    if (nextUrl === shownUrl) return

    let cancelled = false
    const preload = new Image()
    preload.decoding = 'async'
    const commit = () => {
      if (!cancelled) setShownUrl(nextUrl)
    }
    preload.onload = commit
    preload.src = nextUrl
    // decode() 成功即代表可绘制；旧浏览器没有该方法时由 onload 兜底
    preload.decode?.().then(commit).catch(() => {})

    return () => {
      cancelled = true
      preload.onload = null
    }
  }, [nextUrl, shownUrl])

  return shownUrl
}
