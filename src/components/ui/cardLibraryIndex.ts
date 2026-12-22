import type { GlobalCard } from '../../stores/cardStore'
import type { SortBy } from '../../stores/libraryStore'
import { extractTitleFromContent } from '../../converters/cardConverter'

const collator = new Intl.Collator('zh-CN', { numeric: true })

// 索引与不可变 cards 快照同寿命，主视图和侧栏可复用，筛选时不再重新排序。
const orders = new WeakMap<Record<string, GlobalCard>, Map<SortBy, GlobalCard[]>>()

export function filterCardsByTags(cards: GlobalCard[], tags: readonly string[]) {
  if (!tags.length) return cards
  return cards.filter(card => tags.every(tag => card.tags?.includes(tag)))
}

export function orderedCards(cards: Record<string, GlobalCard>, sort: SortBy) {
  let index = orders.get(cards)
  if (!index) {
    index = new Map()
    orders.set(cards, index)
  }
  const cached = index.get(sort)
  if (cached) return cached
  const active = Object.values(cards).filter(card => !card.deletedAt && !card.boardOnly)
  switch (sort) {
    case 'updatedAt':
      active.sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt) || a.id.localeCompare(b.id))
      break
    case 'createdAt':
      active.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
      break
    case 'title': {
      const titles = new Map(active.map(card => [card.id, card.title || extractTitleFromContent(card.content)]))
      active.sort((a, b) => collator.compare(titles.get(a.id)!, titles.get(b.id)!) || a.id.localeCompare(b.id))
      break
    }
  }
  index.set(sort, active)
  return active
}
