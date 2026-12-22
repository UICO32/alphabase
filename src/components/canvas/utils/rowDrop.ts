import type { Node, XYPosition } from '@xyflow/react'
import { detachRow, eligible, insertRow, rowOf, rowMembers } from './cardRow'
import { getCardNodeSize } from './cardNodeSize'

export function isFoldedMember(node: Node) {
  const row = rowOf(node)
  return !!row?.collapsed && row.index > 0
}

// Freeze target geometry so the visual gap never moves the hit area.
export function beginRowDrop(nodes: Node[], source: Node, zoom: number) {
  if (!eligible(source) || nodes.some(n => n.selected && n.id !== source.id)) return
  const membership = rowOf(source)
  if (membership?.collapsed) return
  const targets = nodes.filter(n => n.id !== source.id && !n.hidden && eligible(n) && !isFoldedMember(n))
    .map(n => {
      const { w, h } = getCardNodeSize(n)
      const { x, y } = n.position
      return { node: n, x, y, right: x + (n.measured?.width ?? w), bottom: y + (n.measured?.height ?? h) }
    })
  const origin = { ...source.position }
  const marked: HTMLElement[] = []
  let hit: { id: string; after: boolean; target: string } | undefined
  let cancelled = false
  let timer: number | undefined
  let ready = false

  function clear() {
    window.clearTimeout(timer)
    for (const el of marked) {
      delete el.dataset.rowSide
      delete el.dataset.rowReady
    }
    marked.length = 0
    hit = undefined
    ready = false
  }
  function cancel(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    cancelled = true
    clear()
  }
  window.addEventListener('keydown', cancel, true)
  function preview(point?: XYPosition) {
    if (cancelled || !point) return clear()
    let best = 22 / zoom
    let target: Node | undefined
    let after = false
    for (const t of targets) {
      if (point.y < t.y || point.y > t.bottom) continue
      const left = Math.abs(point.x - t.x)
      const right = Math.abs(point.x - t.right)
      const distance = Math.min(left, right)
      if (distance >= best || distance > (t.right - t.x) * .22) continue
      best = distance
      target = t.node
      after = right < left
    }
    if (target && hit?.target === target.id && hit.after === after) return
    clear()
    if (!target) return
    hit = { id: target.id, after, target: target.id }
    const members = rowMembers(nodes, target.id).filter(n => n.id !== source.id)
    const index = members.findIndex(n => n.id === target.id)
    const adjacent = members[index + (after ? 1 : -1)]
    function mark(node: Node, right: boolean) {
      const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`)
      if (!el) return
      el.dataset.rowSide = right ? 'right' : 'left'
      marked.push(el)
    }
    mark(target, after)
    if (adjacent && !isFoldedMember(adjacent)) mark(adjacent, !after)
    if (after && rowOf(target)?.collapsed && members.length) hit.id = members[members.length - 1].id
    const arm = () => {
      ready = true
      if (marked[0]) marked[0].dataset.rowReady = 'true'
    }
    if (membership && membership.id === rowOf(target)?.id) arm()
    else timer = window.setTimeout(arm, 160)
  }
  return {
    preview,
    dispose() {
      window.removeEventListener('keydown', cancel, true)
      clear()
    },
    finish() {
      const drop = ready ? hit : undefined
      this.dispose()
      if (cancelled) return { stop: true, apply: (current: Node[]) =>
        current.map(n => n.id === source.id ? { ...n, position: origin } : n) }
      if (drop) {
        const newId = crypto.randomUUID()
        return { stop: true, apply: (current: Node[]) => {
          const restored = current.map(n => n.id === source.id ? { ...n, position: origin } : n)
          const updated = insertRow(restored, source.id, drop.id, drop.after, newId)
          const result = updated.find(n => n.id === source.id)
          if (!result || !isFoldedMember(result)) return updated
          const cover = rowMembers(updated, source.id)[0]
          return updated.map(n => {
            if (n.id === source.id) return { ...n, selected: false }
            return n.id === cover.id ? { ...n, selected: true } : n
          })
        } }
      }
      if (membership) return { stop: false, apply: (current: Node[]) => detachRow(current, source.id) }
    },
  }
}
