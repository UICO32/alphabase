import { useRef, type Dispatch, type PointerEvent, type SetStateAction, type ReactNode } from 'react'
import { NodeToolbar, Position, useReactFlow, useStore, type Node } from '@xyflow/react'
import { ArrowLeft, ArrowRight, Columns3, GripVertical } from 'lucide-react'
import { getCardNodeSize } from './utils/cardNodeSize'
import { createRow, detachRow, dissolveRow, eligible, insertRow, moveRow, rowMembers, rowOf, setRowCollapsed } from './utils/cardRow'
import './cardRowTools.css'
import { useLibraryStore } from '../../stores/libraryStore'

interface Props {
  nodes: Node[]
  setNodes: Dispatch<SetStateAction<Node[]>>
  snapshot: () => void
  dragging: boolean
}

interface RowDrag {
  id: string
  pointerId: number
  x: number
  y: number
  zoom: number
  moved: boolean
}

function RowToolbar({ cards, preferBottom, children }: {
  cards: Node[]
  preferBottom?: boolean
  children: ReactNode
}) {
  const bottom = useStore(state => {
    const [, y, zoom] = state.transform
    const top = Math.min(...cards.map(n => n.position.y)) * zoom + y
    const end = Math.max(...cards.map(n => n.position.y + (n.measured?.height ?? getCardNodeSize(n).h))) * zoom + y
    return top < 100 || (!!preferBottom && end + 100 < state.height)
  })
  return <NodeToolbar nodeId={cards.map(n => n.id)} position={bottom ? Position.Bottom : Position.Top}
    offset={bottom ? 48 : 54} isVisible>{children}</NodeToolbar>
}

function selectCover(nodes: Node[], memberId: string): Node[] {
  const members = rowMembers(nodes, memberId)
  const ids = new Set(members.map(node => node.id))
  const cover = members[0]?.id
  return nodes.map(node => {
    const selected = node.id === cover
    return ids.has(node.id) && !!node.selected !== selected ? { ...node, selected } : node
  })
}

export function CardRowTools({ nodes, setNodes, snapshot, dragging }: Props) {
  const overview = useLibraryStore(s => s.isZoomPreviewVisible)
  const { getZoom } = useReactFlow()
  const drag = useRef<RowDrag | null>(null)
  if (dragging) return null

  const selection = nodes.filter(node => node.selected && !node.hidden)
  const first = selection[0]
  if (!first) return null

  function apply(update: (current: Node[]) => Node[]) {
    snapshot()
    setNodes(update)
  }

  const row = rowOf(first)
  if (!row) {
    if (selection.length < 2 || !selection.every(node => eligible(node) && !rowOf(node))) return null
    const ids = selection.sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y).map(node => node.id)
    return (
      <RowToolbar cards={selection} preferBottom>
        <div className="row-tools nodrag nopan" onDoubleClick={event => event.stopPropagation()} onMouseDown={event => event.preventDefault()}>
          <button type="button" onClick={() => {
            const id = crypto.randomUUID()
            apply(current => createRow(current, ids, id))
          }}><Columns3 size={15} />并列</button>
        </div>
      </RowToolbar>
    )
  }

  const members = rowMembers(nodes, first.id)
  if (members.length < 2 || (selection.length > 1 && (
    selection.length !== members.length || !selection.every(node => rowOf(node)?.id === row.id)
  ))) return null

  const { id: rowId, collapsed } = row
  const focused = selection.length === 1 ? first : undefined
  const index = members.findIndex(node => node.id === focused?.id)

  function startMove(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      id: members[0].id, pointerId: event.pointerId,
      x: event.clientX, y: event.clientY, zoom: getZoom(), moved: false,
    }
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const session = drag.current
    if (!session || session.pointerId !== event.pointerId) return
    const dx = event.clientX - session.x
    const dy = event.clientY - session.y
    if (!session.moved) {
      if (Math.hypot(dx, dy) < 2) return
      snapshot()
      session.moved = true
    }
    session.x = event.clientX
    session.y = event.clientY
    setNodes(current => moveRow(current, session.id, dx / session.zoom, dy / session.zoom))
  }

  function shift(direction: -1 | 1) {
    const adjacent = members[index + direction]
    if (!focused || !adjacent) return
    apply(current => {
      const updated = insertRow(current, focused.id, adjacent.id, direction === 1, rowId)
      return collapsed ? selectCover(updated, focused.id) : updated
    })
  }

  function detach() {
    if (!focused) return
    apply(current => {
      const peers = rowMembers(current, focused.id).filter(node => node.id !== focused.id)
      if (!peers.length) return current
      const peerIds = new Set(peers.map(node => node.id))
      const updated = detachRow(current, focused.id)
      const bottom = Math.max(...updated.filter(node => peerIds.has(node.id))
        .map(node => node.position.y + (node.measured?.height || getCardNodeSize(node).h)))
      return updated.map(node => node.id === focused.id ? {
        ...node,
        position: { x: collapsed ? members[0].position.x : node.position.x, y: bottom + 48 },
      } : node)
    })
  }

  return (
    <RowToolbar cards={collapsed ? [members[0]] : focused ? [focused] : members}>
      <div className="row-tools nodrag nopan" role="group" aria-label="并列组工具" onDoubleClick={event => event.stopPropagation()} onMouseDown={event => event.preventDefault()}>
        <button type="button" className="row-tools-grip" title="移动整组" aria-label="移动整组"
          onPointerDown={startMove} onPointerMove={move} onLostPointerCapture={() => { drag.current = null }}>
          <GripVertical size={15} />
        </button>
        <button type="button" onClick={() => apply(current => {
          const updated = setRowCollapsed(current, first.id, !collapsed)
          return collapsed ? updated : selectCover(updated, first.id)
        })}>{collapsed ? '展开' : '收起'}</button>
        {focused && <>
          <button type="button" title="向左排序" aria-label="向左排序" disabled={index <= 0} onClick={() => shift(-1)}><ArrowLeft size={15} /></button>
          <button type="button" title="向右排序" aria-label="向右排序" disabled={index < 0 || index === members.length - 1} onClick={() => shift(1)}><ArrowRight size={15} /></button>
          <button type="button" onClick={detach}>移出</button>
        </>}
        <button type="button" onClick={() => apply(current => dissolveRow(current, first.id))}>解组</button>
        {!overview && <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('edit-row-annotation', { detail: rowId }))}>整组批注</button>}
      </div>
    </RowToolbar>
  )
}
