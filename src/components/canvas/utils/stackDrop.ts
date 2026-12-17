import type { Node, XYPosition } from '@xyflow/react'
import { canStack, detachStack, insertStack, stackMembers, stackOf, stackSize } from './cardStack'

// Freeze hit areas at drag start. A card sliding aside must not change the drop target.
export function beginStackDrop(nodes: Node[], source: Node) {
  // 只保留旧堆内部的排序和拆出，普通卡片重叠不再创建堆。
  const legacy = stackOf(source)
  if (!legacy || !canStack(source) || nodes.filter(n => n.selected).length > 1) return
  const origin = { ...source.position }
  const targets = nodes.filter(n => n.id !== source.id && !n.hidden && stackOf(n)?.id === legacy.id && canStack(n))
    .map(node => {
      const size = stackOf(node) ? stackSize(node) : {
        width: node.measured?.width ?? Number(node.data.width),
        height: node.measured?.height ?? Number(node.data.height),
      }
      return { node, ...size }
    })
    .sort((a, b) => (stackOf(a.node)?.index ?? 3) - (stackOf(b.node)?.index ?? 3))
  let target: Node | undefined
  let blocked = false
  let cancelled = false
  const marked: HTMLElement[] = []
  const reset = () => {
    for (const el of marked) {
      delete el.dataset.stackShift
      delete el.dataset.stackHint
    }
    marked.length = 0
  }
  function cancel(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    cancelled = true
    reset()
  }
  window.addEventListener('keydown', cancel, true)
  function mark(id: string, side: string, hint?: string) {
    const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id.replace(/["\\]/g, '\\$&')}"]`)
    if (!el) return
    marked.push(el)
    el.dataset.stackShift = side
    if (hint) el.dataset.stackHint = hint
  }
  return {
    preview(point?: XYPosition) {
      if (cancelled) return
      const next = point && targets.find(({ node: { position }, width, height }) =>
        point.x >= position.x && point.x <= position.x + width &&
        point.y >= position.y && point.y <= position.y + height)?.node
      if (next === target) return
      reset()
      target = next
      blocked = false
      if (!target) return
      const members = stackMembers(nodes, target.id).filter(n => n.id !== source.id)
      const index = members.findIndex(n => n.id === target?.id)
      blocked = members.length >= 3
      if (blocked) {
        mark(target.id, 'full', '已满 3 层，请先移出一张')
        return
      }
      if (index > 0) mark(members[index - 1].id, 'left')
      mark(target.id, 'right', `叠到第 ${index + 1} 层`)
    },
    dispose() {
      reset()
      window.removeEventListener('keydown', cancel, true)
    },
    commit(setNodes: (fn: (prev: Node[]) => Node[]) => void) {
      const id = target?.id
      if (cancelled || blocked) {
        setNodes(prev => prev.map(n => n.id === source.id ? { ...n, position: origin } : n))
      } else if (id) {
        setNodes(prev => insertStack(prev, source.id, id))
      } else {
        if (stackOf(source)) setNodes(prev => detachStack(prev, source.id))
        return false
      }
      return true
    },
  }
}
