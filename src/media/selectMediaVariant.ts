import type { MediaVariant } from './mediaTypes'

/**
 * 档位之间留滞回：缩放来回抖动时不在边界上反复换图。
 * 放大到超过当前档位宽度才升档；缩到当前档位宽度的 60% 以下才降档。
 */
const DOWNGRADE_RATIO = 0.6

export function selectMediaVariant(
  originalUrl: string,
  variants: MediaVariant[] | undefined,
  targetWidth: number,
  currentUrl?: string,
) {
  if (!variants?.length || !Number.isFinite(targetWidth) || targetWidth <= 0) return originalUrl
  const sorted = [...variants].sort((a, b) => a.width - b.width)

  const current = currentUrl ? sorted.find((variant) => variant.url === currentUrl) : undefined
  if (current && targetWidth <= current.width && targetWidth > current.width * DOWNGRADE_RATIO) {
    return current.url
  }

  return sorted.find((variant) => variant.width >= targetWidth)?.url ?? originalUrl
}
