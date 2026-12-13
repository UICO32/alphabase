import { describe, expect, it } from 'vitest'
import { gridWindow } from './cardLibraryGrid'
import { orderedCards } from './cardLibraryIndex'
import type { GlobalCard } from '../../stores/cardStore'

const card = (id: string, createdAt: number): GlobalCard => ({
  id, createdAt, color: 'white', content: '[]',
})

describe('library order', () => {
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
