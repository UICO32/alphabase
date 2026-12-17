import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import {
  canStack,
  detachStack,
  insertStack,
  normalizeStacks,
  reorderStack,
  stackMembers,
  stackOf,
  stackSize,
} from './cardStack'

function card(id: string, data: Node['data'] = {}): Node {
  return { id, type: 'card', position: { x: 100, y: 200 }, data: { cardId: id, ...data } }
}

function ids(nodes: Node[]): string[] {
  return nodes.map(node => node.id)
}

function threeCards(): Node[] {
  const nodes = [card('note', { width: 250, height: 140 }), card('article'), card('reference')]
  return insertStack(insertStack(nodes, 'note', 'article'), 'reference', 'article')
}

describe('card stacks', () => {
  it('inserts above the target using the layered dimensions and original target position', () => {
    const article = card('article', { width: 480, height: 740 })
    const note = card('note', { width: 250, height: 140 })
    const unrelated = card('unrelated')
    const nodes = insertStack([article, note, unrelated], note.id, article.id)
    const [front, back] = stackMembers(nodes, article.id)

    expect(ids([front, back])).toEqual(['note', 'article'])
    expect(back.position).toEqual(article.position)
    expect(front.position.x).toBe(93)
    expect(front.position.y).toBeCloseTo(470.8)
    expect(stackSize(front)).toEqual({ width: 250, height: 140 })
    expect(stackSize(back)).toEqual({ width: 324, height: 324 })
    expect(back.data).toMatchObject({ width: 480, height: 740 })
    expect(nodes[2]).toBe(unrelated)
  })

  it('uses the measured front size while preserving the original dimensions', () => {
    const nodes = insertStack([card('article'), card('note', { width: 400, height: 600 })], 'note', 'article')
    const [front, back] = stackMembers(nodes, 'note')
    const measured = { ...front, measured: { width: 165, height: 118 } }
    const normalized = normalizeStacks([measured, back])
    const [measuredFront, repositionedBack] = stackMembers(normalized, 'note')

    expect(stackSize(front)).toEqual({ width: 312, height: 360 })
    expect(stackSize(measuredFront)).toEqual({ width: 165, height: 118 })
    expect(measuredFront.data.width).toBe(400)
    expect(measuredFront.data.height).toBe(600)
    expect(measuredFront.position).toEqual(front.position)
    expect(repositionedBack.position.y).toBeCloseTo(front.position.y + 118 * 0.38 - 324)
    expect(normalizeStacks(normalized)).toBe(normalized)
  })

  it('uses the PRD offsets for all three layers and rejects a fourth card', () => {
    const nodes = [...threeCards(), card('extra')]
    const [front, middle, back] = stackMembers(nodes, 'note')
    expect(ids([front, middle, back])).toEqual(['note', 'reference', 'article'])
    expect(middle.position.x - front.position.x).toBe(7)
    expect(front.position.y + 140 - (middle.position.y + 324)).toBeCloseTo(86.8)
    expect(back.position.x - front.position.x).toBe(119)
    expect(stackSize(back)).toEqual({ width: 302.4, height: 302.4 })
    expect(back.position.y + 302.4 - (front.position.y + 140)).toBeCloseTo(38)
    expect(insertStack(nodes, 'extra', 'note')).toBe(nodes)
  })

  it('reorders a full stack without anchoring to the dragged card', () => {
    const nodes = threeCards().map(node => node.id === 'article' ? { ...node, position: { x: 0, y: 0 } } : node)
    const note = nodes.find(node => node.id === 'note')!
    const reordered = insertStack(nodes, 'article', 'note')
    const [front, middle, back] = stackMembers(reordered, 'article')

    expect(ids([front, middle, back])).toEqual(['article', 'note', 'reference'])
    expect(middle.position).toEqual(note.position)
    expect(stackOf(front)?.id).toBe(stackOf(note)?.id)
  })

  it('accepts only a complete permutation of a group when arranging cards', () => {
    const nodes = threeCards()
    const [front] = stackMembers(nodes, 'note')
    const ordered = reorderStack(nodes, ['article', 'reference', 'note'])
    const members = stackMembers(ordered, 'note')

    expect(ids(members)).toEqual(['article', 'reference', 'note'])
    expect(members[0].position).toEqual(front.position)
    expect(reorderStack(nodes, ['note', 'reference', 'note'])).toBe(nodes)
    expect(reorderStack(nodes, ['note', 'reference'])).toBe(nodes)
    expect(reorderStack(nodes, ['note', 'article', 'unknown'])).toBe(nodes)
  })

  it('leaves an extracted card at its current position and dissolves a singleton', () => {
    const dropPosition = { x: 350, y: 700 }
    const moved = threeCards().map(node => node.id === 'note' ? { ...node, position: dropPosition } : node)
    const detached = detachStack(moved, 'note')
    const [note] = stackMembers(detached, 'note')
    const [reference, article] = stackMembers(detached, 'article')

    expect(note.position).toBe(dropPosition)
    expect(stackOf(note)).toBeUndefined()
    expect(stackSize(note)).toEqual({ width: 250, height: 140 })
    expect(ids([reference, article])).toEqual(['reference', 'article'])
    expect(reference.position).toEqual(moved.find(node => node.id === 'reference')?.position)
    expect(stackOf(article)?.index).toBe(1)

    const dissolved = detachStack(detached, 'article')
    expect(dissolved.every(node => !stackOf(node))).toBe(true)
    expect(dissolved.find(node => node.id === 'reference')?.position).toBe(reference.position)
    expect(detachStack(dissolved, 'note')).toBe(dissolved)
  })

  it('retains the old stack ID when transferring its original target to a new stack', () => {
    const nodes = threeCards()
    const id = stackOf(stackMembers(nodes, 'article')[0])?.id
    const extracted = detachStack(nodes, 'article')
    const merged = insertStack([...extracted, card('extra')], 'extra', 'article')

    expect(ids(stackMembers(merged, 'article'))).toEqual(['extra', 'article'])
    expect(ids(stackMembers(merged, 'note'))).toEqual(['note', 'reference'])
    expect(stackOf(stackMembers(merged, 'article')[0])?.id).not.toBe(id)
    expect(stackOf(stackMembers(merged, 'note')[0])?.id).toBe(id)
  })

  it('removes unsupported relationships and preserves their positions', () => {
    const nodes = [
      card('in-frame', { frameId: 'frame', stack: { id: 'group', index: 0 } }),
      card('outer', { stack: { id: 'group', index: 1 } }),
      { ...card('nested'), parentId: 'frame' },
      { ...card('annotation'), type: 'textAnnotation' },
      card('single', { stack: { id: 'one', index: 0 } }),
      card('duplicate-a', { stack: { id: 'duplicate', index: 0 } }),
      card('duplicate-b', { stack: { id: 'duplicate', index: 0 } }),
      card('malformed', { stack: { id: '', index: 2 } }),
    ]
    const normalized = normalizeStacks(nodes)

    expect(normalized.every(node => !('stack' in node.data))).toBe(true)
    expect(normalized.every((node, index) => node.position === nodes[index].position)).toBe(true)
    expect(nodes.slice(0, 4).map(canStack)).toEqual([false, true, false, false])
    expect(insertStack(normalized, 'outer', 'in-frame')).toBe(normalized)
    expect(normalizeStacks(normalized)).toBe(normalized)
  })

  it('compacts a valid group after deletion and leaves independent cards intact', () => {
    const nodes = threeCards().filter(node => node.id !== 'reference')
    const [front, back] = stackMembers(nodes, 'note')
    const independent = card('independent')
    const normalized = normalizeStacks([...nodes, independent])

    expect(stackOf(back)?.index).toBe(2)
    expect(stackOf(stackMembers(normalized, 'note')[1])?.index).toBe(1)
    expect(stackMembers(normalized, 'note')[0]).toBe(front)
    expect(normalized[2]).toBe(independent)
    expect(normalizeStacks(normalized)).toBe(normalized)
  })
})
