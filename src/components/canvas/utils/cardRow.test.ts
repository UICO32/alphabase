import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import {
  createRow,
  detachRow,
  dissolveRow,
  insertRow,
  moveRow,
  normalizeRows,
  rowMembers,
  rowOf,
  setRowAnnotation,
  setRowCollapsed,
} from './cardRow'

function card(id: string, data: Node['data'] = {}): Node {
  return { id, type: 'card', position: { x: 100, y: 200 }, data: { cardId: id, width: 200, height: 160, ...data } }
}

describe('card rows', () => {
  it('lays out measured cards by their bottom edges and keeps the coordinates while collapsed', () => {
    const first = { ...card('first'), measured: { width: 210, height: 170 } }
    const other = card('other', { height: 230 })
    const row = createRow([other, first], ['first', 'other'], 'row')
    const [head, tail] = rowMembers(row, 'other')
    expect(head.position).toEqual(first.position)
    expect(tail.position).toEqual({ x: 322, y: 140 })

    const collapsed = setRowCollapsed(row, 'other', true)
    expect(collapsed.map(node => node.position)).toEqual(row.map(node => node.position))
    expect(collapsed.every(node => rowOf(node)?.collapsed && node.hidden === undefined)).toBe(true)
    expect(normalizeRows(collapsed)).toBe(collapsed)
    expect(setRowCollapsed(collapsed, 'first', true)).toBe(collapsed)
  })

  it('reorders and moves all members using the original bottom-left anchor', () => {
    const row = createRow([card('a'), card('b', { height: 120 }), card('c')], ['a', 'b', 'c'], 'row')
    expect(insertRow(row, 'a', 'b', false, 'row')).toBe(row)
    const reordered = insertRow(row, 'b', 'a', false, 'unused')
    const moved = moveRow(reordered, 'a', 30, -40)
    expect(rowMembers(moved, 'c').map(node => [node.id, node.position])).toEqual([
      ['b', { x: 130, y: 200 }],
      ['a', { x: 342, y: 160 }],
      ['c', { x: 554, y: 160 }],
    ])
    expect(normalizeRows(moved)).toBe(moved)
  })

  it('carries each row annotation through a cross-row move and automatically releases the old singleton', () => {
    const cards = [card('a'), card('b', { annotationText: 'card note' }), card('c'), card('d')]
    const first = setRowAnnotation(createRow(cards, ['a', 'b'], 'first'), 'a', 'first note')
    const both = setRowAnnotation(createRow(first, ['c', 'd'], 'second'), 'd', 'second note')
    const moved = insertRow(both, 'a', 'd', false, 'unused')
    expect(rowMembers(moved, 'a').map(node => node.id)).toEqual(['c', 'a', 'd'])
    expect(rowMembers(moved, 'a').every(node => rowOf(node)?.annotation === 'second note')).toBe(true)
    expect(moved[1].data).toMatchObject({ annotationText: 'card note', detachedRowAnnotation: 'first note' })
    expect(rowMembers(moved, 'b')).toEqual([])
    expect(moved[1].position).toBe(both[1].position)
  })

  it('keeps the replicated note when a member is deleted, detached, or placed into a frame', () => {
    const cards = [card('a', { annotationText: 'individual' }), card('b'), card('c')]
    const row = setRowAnnotation(createRow(cards, ['a', 'b', 'c'], 'row'), 'a', 'group')
    const detached = detachRow(row, 'b')
    expect(detached[1].position).toBe(row[1].position)
    expect(rowOf(detached[1])).toBeUndefined()
    const deleted = normalizeRows([detached[2]])
    expect(deleted[0].data.annotationText).toBe('group')
    expect(rowOf(deleted[0])).toBeUndefined()

    const framed = { ...row[0], data: { ...row[0].data, frameId: 'frame' } }
    const normalized = normalizeRows([framed, row[1], row[2]])
    expect(rowOf(normalized[0])).toBeUndefined()
    expect(rowMembers(normalized, 'b').map(node => rowOf(node)?.index)).toEqual([0, 1])
    expect(dissolveRow(normalized, 'b')[1].data.annotationText).toBe('group')
  })
})
