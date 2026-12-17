import type { Node, XYPosition } from '@xyflow/react'
import { getCardNodeSize } from './cardNodeSize'

interface StackMembership {
  id: string
  index: number
}

const STACK_LIMIT = 3
const SECOND_SIZE = 324
const THIRD_SIZE = 302.4

function stackId(node: Node): string | undefined {
  const value = node.data.stack
  if (typeof value !== 'object' || value === null || !('id' in value)) return
  if (typeof value.id === 'string' && value.id.trim()) return value.id
}

export function stackOf(node: Node): StackMembership | undefined {
  const id = stackId(node)
  const value = node.data.stack
  if (!id || typeof value !== 'object' || value === null || !('index' in value)) return
  const { index } = value
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= STACK_LIMIT) return
  return { id, index }
}

export function canStack(node: Node): boolean {
  return node.type === 'card' && !node.parentId && !node.data.frameId
}

function orderedMembers(nodes: Node[]): Node[] {
  if (nodes.length < 2 || nodes.length > STACK_LIMIT || !nodes.every(canStack)) return []
  const slots: Node[] = []
  for (const node of nodes) {
    const stack = stackOf(node)
    if (!stack || slots[stack.index]) return []
    slots[stack.index] = node
  }
  return slots.filter(Boolean)
}

export function stackMembers(nodes: Node[], nodeId: string): Node[] {
  const node = nodes.find(item => item.id === nodeId)
  if (!node) return []
  const id = stackId(node)
  if (!id) return [node]
  const members = orderedMembers(nodes.filter(item => stackId(item) === id))
  return members.length ? members : [node]
}

function sizeAt(node: Node, index?: number): { width: number; height: number } {
  if (index === 1) return { width: SECOND_SIZE, height: SECOND_SIZE }
  if (index === 2) return { width: THIRD_SIZE, height: THIRD_SIZE }
  const { w, h } = getCardNodeSize(node)
  if (index === 0) {
    const measured = stackOf(node)?.index === 0 ? node.measured : undefined
    return {
      width: Math.max(152, Math.min(312, measured?.width || w)),
      height: Math.min(360, measured?.height || h),
    }
  }
  return { width: w, height: h }
}

export function stackSize(node: Node): { width: number; height: number } {
  return sizeAt(node, stackOf(node)?.index)
}

function clearMembership(node: Node): Node {
  if (!('stack' in node.data)) return node
  const data = { ...node.data }
  delete data.stack
  return { ...node, data }
}

function applyLayout(
  changes: Map<string, Node>,
  nodes: Node[],
  id: string,
  anchor: Node,
  anchorPosition = anchor.position,
): void {
  const { width, height } = sizeAt(nodes[0], 0)
  const offsets: XYPosition[] = [
    { x: (88 + SECOND_SIZE - width) / 2, y: -height },
    { x: 88, y: -Math.min(158, 0.62 * height) - SECOND_SIZE },
    { x: width - Math.min(72, 0.2 * width), y: 38 - THIRD_SIZE },
  ]
  const anchorOffset = offsets[nodes.indexOf(anchor)]
  nodes.forEach((node, index) => {
    const offset = offsets[index]
    const x = anchorPosition.x + (offset.x - anchorOffset.x)
    const y = anchorPosition.y + (offset.y - anchorOffset.y)
    const position = Math.abs(x - node.position.x) < 1e-6 && Math.abs(y - node.position.y) < 1e-6
      ? node.position
      : { x, y }
    const stack = stackOf(node)
    const data = stack?.id === id && stack.index === index
      ? node.data
      : { ...node.data, stack: { id, index } }
    if (position !== node.position || data !== node.data) changes.set(node.id, { ...node, position, data })
  })
}

function applyChanges(nodes: Node[], changes: Map<string, Node>): Node[] {
  return changes.size ? nodes.map(node => changes.get(node.id) ?? node) : nodes
}

function layoutRemainingMembers(changes: Map<string, Node>, source: Node, members: Node[]): void {
  const remaining = members.filter(node => node !== source)
  if (remaining.length === 1) {
    changes.set(remaining[0].id, clearMembership(remaining[0]))
  } else if (remaining.length > 1) {
    const id = stackId(remaining[0])
    if (id) applyLayout(changes, remaining, id, remaining[0])
  }
}

function nextStackId(nodes: Node[], targetId: string): string {
  const used = new Set(nodes.map(stackId))
  const base = `stack:${targetId}`
  if (!used.has(base)) return base
  let suffix = 2
  while (used.has(`${base}:${suffix}`)) suffix++
  return `${base}:${suffix}`
}

export function insertStack(nodes: Node[], sourceId: string, targetId: string): Node[] {
  if (sourceId === targetId) return nodes
  const source = nodes.find(node => node.id === sourceId)
  const target = nodes.find(node => node.id === targetId)
  if (!source || !target || !canStack(source) || !canStack(target)) return nodes

  const targetMembers = stackMembers(nodes, targetId)
  const withinStack = targetMembers.includes(source)
  if (!withinStack && targetMembers.length >= STACK_LIMIT) return nodes

  const changes = new Map<string, Node>()
  const ordered = targetMembers.filter(node => node !== source)
  ordered.splice(ordered.indexOf(target), 0, source)
  if (!withinStack) layoutRemainingMembers(changes, source, stackMembers(nodes, sourceId))

  const id = (targetMembers.length > 1 && stackId(target)) || nextStackId(nodes, targetId)
  const anchor = withinStack ? target : targetMembers[0]
  applyLayout(changes, ordered, id, anchor)
  return applyChanges(nodes, changes)
}

export function detachStack(nodes: Node[], id: string): Node[] {
  const source = nodes.find(node => node.id === id)
  if (!source) return nodes
  const independent = clearMembership(source)
  if (independent === source) return nodes
  const changes = new Map<string, Node>()
  changes.set(source.id, independent)
  layoutRemainingMembers(changes, source, stackMembers(nodes, id))
  return applyChanges(nodes, changes)
}

export function reorderStack(nodes: Node[], orderedIds: string[]): Node[] {
  const members = stackMembers(nodes, orderedIds[0])
  if (members.length < 2 || members.length !== orderedIds.length || new Set(orderedIds).size !== members.length) return nodes

  const byId = new Map(members.map(node => [node.id, node]))
  const ordered = orderedIds.map(id => byId.get(id)).filter((node): node is Node => !!node)
  if (ordered.length !== members.length || ordered.every((node, index) => node === members[index])) return nodes

  const id = stackId(members[0])
  if (!id) return nodes
  const changes = new Map<string, Node>()
  // Use the prior front's position, even when a different card becomes the front.
  applyLayout(changes, ordered, id, ordered[0], members[0].position)
  return applyChanges(nodes, changes)
}

export function normalizeStacks(nodes: Node[]): Node[] {
  const groups = new Map<string, Node[]>()
  const changes = new Map<string, Node>()
  for (const node of nodes) {
    if (!('stack' in node.data)) continue
    const id = stackId(node)
    if (!id) {
      changes.set(node.id, clearMembership(node))
      continue
    }
    const group = groups.get(id)
    if (group) group.push(node)
    else groups.set(id, [node])
  }

  for (const [id, group] of groups) {
    const ordered = orderedMembers(group)
    if (ordered.length) {
      applyLayout(changes, ordered, id, ordered[0])
    } else {
      for (const node of group) changes.set(node.id, clearMembership(node))
    }
  }
  return applyChanges(nodes, changes)
}
