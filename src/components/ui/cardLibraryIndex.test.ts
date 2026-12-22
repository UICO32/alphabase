import { describe, expect, it } from 'vitest'
import { gridWindow } from './cardLibraryGrid'
import { filterCardsByTags, orderedCards } from './cardLibraryIndex'
import { getAssetKind } from './libraryAssets'
import { cardFileToGlobalCard, globalCardToCardFile } from '../../converters/cardConverter'
import type { GlobalCard } from '../../stores/cardStore'

const card = (id: string, createdAt: number): GlobalCard => ({
  id, createdAt, color: 'white', content: '[]',
})

describe('library order', () => {
  it('filters by the intersection of tags and preserves the input order', () => {
    const first = { ...card('first', 1), tags: ['设计', '研究'] }
    const second = { ...card('second', 2), tags: ['研究', '学习', '设计'] }
    const cards = [second, card('untagged', 3), { ...card('partial', 4), tags: ['设计'] }, first]
    expect(filterCardsByTags(cards, ['设计', '研究'])).toEqual([second, first])
    expect(filterCardsByTags(cards, ['设计', '不存在'])).toEqual([])
    expect(filterCardsByTags(cards, [])).toBe(cards)
  })

  it('round-trips independent references and leaves legacy notes editable', () => {
    const reload = (value: GlobalCard) =>
      cardFileToGlobalCard(JSON.parse(JSON.stringify(globalCardToCardFile(value))))
    const source = reload({ ...card('source', 1), assetKind: 'image', assetUrl: 'hepta-media://sample/sample.png' })
    expect(getAssetKind(source)).toBe('image')
    expect(source.assetUrl).toBe('hepta-media://sample/sample.png')
    const note = reload({ ...card('note', 2), referenceId: source.id, referenceTitle: '山与海' })
    expect(note).toMatchObject({ referenceId: source.id, referenceTitle: '山与海' })
    expect(getAssetKind(note)).toBeUndefined()
    expect(reload({ ...card('reply', 3), referenceId: note.id }).referenceId).toBe(note.id)
    expect(getAssetKind({ ...note, sourceUrl: 'https://example.com/', coverImage: source.assetUrl })).toBeUndefined()
    expect(getAssetKind({ ...note, contentKind: 'web' })).toBe('web')
    expect(getAssetKind({ ...note, contentKind: 'article', assetKind: 'web' })).toBeUndefined()
  })

  it('keeps board-only thoughts private to the canvas across reloads and lists promoted cards even when folded', () => {
    const reload = (value: GlobalCard) =>
      cardFileToGlobalCard(JSON.parse(JSON.stringify(globalCardToCardFile(value))))
    const draft = reload({ ...card('draft', 1), boardOnly: true })
    const folded = reload({ ...draft, id: 'folded', boardOnly: undefined, collapsed: true })
    const legacy = reload(card('legacy', 2))
    for (const order of ['updatedAt', 'createdAt', 'title', 'related'] as const) {
      const result = orderedCards({ draft, folded, legacy }, order)
      expect(result).toHaveLength(2)
      expect(result).toContain(folded)
      expect(result).toContain(legacy)
    }
  })

  it('reuses immutable orders and invalidates them on a new store snapshot', () => {
    const cards = {
      a: { ...card('a', 1), updatedAt: 3, title: '笔记10' },
      b: { ...card('b', 2), content: '[{"type":"heading","content":[{"text":"笔记2"}]}]' },
      c: { ...card('c', 4), deletedAt: 5 },
    }
    const recent = orderedCards(cards, 'updatedAt')
    expect(orderedCards(cards, 'createdAt')).toEqual([cards.b, cards.a])
    expect(orderedCards(cards, 'title')).toEqual([cards.b, cards.a])
    expect(orderedCards(cards, 'updatedAt')).toBe(recent)
    expect(recent).toEqual([cards.a, cards.b])
    expect(orderedCards({ ...cards, b: { ...cards.b, updatedAt: 6 } }, 'updatedAt')[0].id).toBe('b')
  })
})

describe('library grid', () => {
  it.each([230, 320, 720])('preserves scroll height and reaches the last card at %i px', width => {
    const count = 503
    const columns = Math.floor((width + 8) / 148)
    const pitch = (width + 8) / columns
    const height = Math.ceil(count / columns) * pitch - 8
    for (const top of [-100, height / 2, height - 620]) {
      const range = gridWindow(count, width, 620, top)
      const rows = Math.ceil((range.to - range.from) / columns)
      expect(range.paddingTop + rows * pitch - 8 + range.paddingBottom).toBeCloseTo(height)
      expect(range.from % columns).toBe(0)
      expect(range.to - range.from).toBeLessThan(40)
      if (top === height - 620) expect(range.to).toBe(count)
    }
  })
})
