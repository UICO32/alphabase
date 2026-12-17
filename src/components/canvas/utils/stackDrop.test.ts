import type { Node } from '@xyflow/react'
import { expect, it } from 'vitest'
import { insertStack, stackMembers } from './cardStack'
import { beginStackDrop } from './stackDrop'

function card(id: string, x: number): Node {
  return { id, type: 'card', position: { x, y: 0 }, data: { width: 240, height: 180 } }
}

it('keeps a preview reversible and cancels the entire drag with Escape', () => {
  const nodes = insertStack([card('a', 400), card('b', 0)], 'a', 'b')
  const [source, target] = nodes
  const drag = beginStackDrop(nodes, source)!
  drag.preview({ x: 10, y: 10 })
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  drag.dispose()
  const moved = { ...source, position: { x: 20, y: 20 } }
  expect(drag.commit(update => expect(update([moved, target])).toEqual(nodes))).toBe(true)
})

it('keeps a full stack intact and allows internal reordering', () => {
  const nodes = insertStack(insertStack([card('a', 0), card('b', 400), card('c', 800), card('d', 1200)], 'a', 'b'), 'c', 'a')
  const [top] = stackMembers(nodes, 'a')
  const point = { x: top.position.x + 20, y: top.position.y + 20 }
  expect(beginStackDrop(nodes, nodes[3])).toBeUndefined()
  const drag = beginStackDrop(nodes, nodes[1])!
  drag.preview(point)
  drag.dispose()
  drag.commit(update => {
    const result = update(nodes)
    expect(stackMembers(result, 'a').map(n => n.id)).toEqual(['b', 'c', 'a'])
  })
})

it('leaves multi-selection and frame drops on their existing paths', () => {
  const nodes = [card('a', 0), card('b', 400)].map(n => ({ ...n, selected: true }))
  expect(beginStackDrop(nodes, nodes[0])).toBeUndefined()
  expect(beginStackDrop([], { ...nodes[0], data: { frameId: 'f' } })).toBeUndefined()
})
