import type { GlobalCard } from '../../stores/cardStore'
import { inferContentKind } from '../../utils/clipCards'

export function getAssetKind(card: GlobalCard): GlobalCard['assetKind'] {
  if (card.contentKind === 'article') return undefined
  if (card.contentKind === 'web' || card.contentKind === 'video') return card.contentKind
  if (card.assetKind) return card.assetKind
  if (!card.clipId && card.viewMode !== 'web') return undefined
  const kind = inferContentKind(card)
  return kind === 'web' || kind === 'video' ? kind : undefined
}
