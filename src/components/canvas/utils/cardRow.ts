import type { Node } from '@xyflow/react'
import type { CardRowMembership } from '../../../types/card'
import { getCardNodeSize } from './cardNodeSize'

export const CARD_ROW_GAP = 12

export function eligible(node: Node): boolean {
  return node.type === 'card' && !node.parentId && !node.data.frameId && !node.data.stack
}

export function rowOf(node: Node): CardRowMembership | undefined {
  const row = node.data.row as Partial<CardRowMembership> | null | undefined
  if (!row || typeof row.id !== 'string' || !row.id.trim()) return
  if (typeof row.index !== 'number' || !Number.isInteger(row.index) || row.index < 0) return
  if (typeof row.collapsed !== 'boolean') return
  return row as CardRowMembership
}

function orderedMembers(nodes: Node[]): Node[] {
  return nodes.sort((a, b) => rowOf(a)!.index - rowOf(b)!.index)
}

export function rowMembers(nodes: Node[], nodeId: string): Node[] {
  const node = nodes.find(item => item.id === nodeId)
  const row = node && eligible(node) && rowOf(node)
  if (!row) return []
  return orderedMembers(nodes.filter(item => eligible(item) && rowOf(item)?.id === row.id))
}

function rowSize(node: Node): { w: number; h: number } {
  const { w, h } = getCardNodeSize(node)
  return { w: node.measured?.width || w, h: node.measured?.height || h }
}

function applyChanges(nodes: Node[], changes: Map<string, Node>): Node[] {
  return changes.size ? nodes.map(node => changes.get(node.id) ?? node) : nodes
}

function annotationOf(members: Node[]): string | undefined {
  for (const member of members) {
    const annotation = rowOf(member)?.annotation
    if (typeof annotation === 'string' && annotation.trim()) return annotation
  }
}

function layoutRow(
  changes: Map<string, Node>,
  members: Node[],
  row: Omit<CardRowMembership, 'index'>,
  anchor = members[0],
  startX = anchor.position.x,
): void {
  let x = startX
  const bottom = anchor.position.y + rowSize(anchor).h
  members.forEach((node, index) => {
    const { w, h } = rowSize(node)
    const y = bottom - h
    const position = Math.abs(node.position.x - x) < 1e-6 && Math.abs(node.position.y - y) < 1e-6
      ? node.position
      : { x, y }
    const previous = rowOf(node)
    const data = previous?.id === row.id && previous.index === index
      && previous.collapsed === row.collapsed && previous.annotation === row.annotation
      ? node.data
      : { ...node.data, row: { ...row, index } }
    if (data !== node.data || position !== node.position) changes.set(node.id, { ...node, data, position })
    x += w + CARD_ROW_GAP
  })
}

function clearMembership(node: Node): Node {
  if (!('row' in node.data)) return node
  const data = { ...node.data }
  delete data.row
  return { ...node, data }
}

function releaseRow(changes: Map<string, Node>, members: Node[], annotation?: string): void {
  for (const member of members) changes.set(member.id, clearMembership(member))
  if (!annotation) return
  const cards = members.filter(member => member.type === 'card')
  const recipient = cards.find(member => !member.data.annotationText) ?? cards[0]
  if (!recipient) return
  const node = changes.get(recipient.id) ?? recipient
  const data = { ...node.data }
  if (!data.annotationText) {
    data.annotationText = annotation
  } else {
    const previous = typeof data.detachedRowAnnotation === 'string' ? data.detachedRowAnnotation : undefined
    data.detachedRowAnnotation = previous ? `${previous}\n${annotation}` : annotation
  }
  changes.set(node.id, { ...node, data })
}

function removeFromRow(changes: Map<string, Node>, source: Node, members: Node[]): void {
  const row = rowOf(source)
  if (!row) return
  changes.set(source.id, clearMembership(source))
  const annotation = annotationOf(members)
  const remaining = members.filter(node => node.id !== source.id)
  if (remaining.length < 2) {
    releaseRow(changes, remaining.length ? remaining : [source], annotation)
  } else {
    layoutRow(changes, remaining, { id: row.id, collapsed: row.collapsed, annotation })
  }
}

export function createRow(nodes: Node[], ids: string[], rowId: string): Node[] {
  if (ids.length < 2 || new Set(ids).size !== ids.length || !rowId.trim()) return nodes
  if (nodes.some(node => rowOf(node)?.id === rowId)) return nodes
  const byId = new Map(nodes.map(node => [node.id, node]))
  const members: Node[] = []
  for (const id of ids) {
    const node = byId.get(id)
    if (!node || !eligible(node) || rowOf(node)) return nodes
    members.push(node)
  }
  const changes = new Map<string, Node>()
  layoutRow(changes, members, { id: rowId, collapsed: false })
  return applyChanges(nodes, changes)
}

export function setRowCollapsed(nodes: Node[], nodeId: string, collapsed: boolean): Node[] {
  return updateRowData(nodes, nodeId, row => ({ ...row, collapsed }))
}

export function setRowAnnotation(nodes: Node[], nodeId: string, annotation: string): Node[] {
  return updateRowData(nodes, nodeId, row => ({ ...row, annotation: annotation.trim() || undefined }))
}

function updateRowData(
  nodes: Node[],
  nodeId: string,
  update: (row: CardRowMembership) => CardRowMembership,
): Node[] {
  const members = rowMembers(nodes, nodeId)
  if (members.length < 2) return nodes
  const changes = new Map<string, Node>()
  for (const node of members) {
    const row = rowOf(node)!
    const updated = update(row)
    if (updated.collapsed !== row.collapsed || updated.annotation !== row.annotation) {
      changes.set(node.id, { ...node, data: { ...node.data, row: updated } })
    }
  }
  return applyChanges(nodes, changes)
}

export function insertRow(nodes: Node[], sourceId: string, targetId: string, after: boolean, newRowId: string): Node[] {
  if (sourceId === targetId) return nodes
  const source = nodes.find(node => node.id === sourceId)
  const target = nodes.find(node => node.id === targetId)
  if (!source || !target || !eligible(source) || !eligible(target)) return nodes

  const sourceRow = rowOf(source)
  const targetRow = rowOf(target)
  if (!targetRow && (!newRowId.trim() || nodes.some(node => rowOf(node)?.id === newRowId))) return nodes
  const peers = targetRow ? rowMembers(nodes, targetId) : [target]
  const members = peers.filter(node => node.id !== sourceId)
  const index = members.findIndex(node => node.id === targetId) + (after ? 1 : 0)
  members.splice(index, 0, source)

  const changes = new Map<string, Node>()
  if (sourceRow && sourceRow.id !== targetRow?.id) {
    removeFromRow(changes, source, rowMembers(nodes, sourceId))
    members[index] = changes.get(source.id) ?? source
  }
  const anchor = peers[0]
  const startX = !targetRow && !after ? anchor.position.x - rowSize(source).w - CARD_ROW_GAP : anchor.position.x
  layoutRow(changes, members, {
    id: targetRow?.id ?? newRowId,
    collapsed: targetRow?.collapsed ?? false,
    annotation: annotationOf(peers),
  }, anchor, startX)
  return applyChanges(nodes, changes)
}

export function detachRow(nodes: Node[], nodeId: string): Node[] {
  const source = nodes.find(node => node.id === nodeId)
  if (!source || !eligible(source) || !rowOf(source)) return nodes
  const changes = new Map<string, Node>()
  removeFromRow(changes, source, rowMembers(nodes, nodeId))
  return applyChanges(nodes, changes)
}

export function dissolveRow(nodes: Node[], nodeId: string): Node[] {
  const members = rowMembers(nodes, nodeId)
  const changes = new Map<string, Node>()
  releaseRow(changes, members, annotationOf(members))
  return applyChanges(nodes, changes)
}

export function normalizeRows(nodes: Node[]): Node[] {
  const groups = new Map<string, Node[]>()
  const changes = new Map<string, Node>()
  for (const node of nodes) {
    const row = rowOf(node)
    if (!row) {
      if ('row' in node.data) changes.set(node.id, clearMembership(node))
      continue
    }
    const group = groups.get(row.id)
    if (group) group.push(node)
    else groups.set(row.id, [node])
  }

  for (const [id, group] of groups) {
    const ordered = orderedMembers(group)
    const members = ordered.filter(eligible)
    const annotation = annotationOf(ordered)
    if (members.length === 0) {
      releaseRow(changes, ordered, annotation)
      continue
    }
    for (const node of ordered) {
      if (!eligible(node)) changes.set(node.id, clearMembership(node))
    }
    if (members.length === 1) releaseRow(changes, members, annotation)
    else layoutRow(changes, members, { id, collapsed: rowOf(members[0])!.collapsed, annotation })
  }
  return applyChanges(nodes, changes)
}

export function moveRow(nodes: Node[], nodeId: string, dx: number, dy: number): Node[] {
  if ((!dx && !dy) || !Number.isFinite(dx) || !Number.isFinite(dy)) return nodes
  const changes = new Map<string, Node>()
  for (const node of rowMembers(nodes, nodeId)) {
    changes.set(node.id, { ...node, position: { x: node.position.x + dx, y: node.position.y + dy } })
  }
  return applyChanges(nodes, changes)
}
