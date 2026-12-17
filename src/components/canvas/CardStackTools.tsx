import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import DOMPurify from 'dompurify'
import { NodeToolbar, Position, useReactFlow, type Node } from '@xyflow/react'
import { Columns3, GripVertical } from 'lucide-react'
import { useCardStore } from '../../stores/cardStore'
import { reorderStack, stackMembers } from './utils/cardStack'
import { setStackCardDragging } from './card/stackCardPresentation'
import './cardStackTools.css'

interface Props {
  nodes: Node[]
  selected: Node
  setNodes: Dispatch<SetStateAction<Node[]>>
  snapshot: () => void
}

export function CardStackTools({ nodes, selected, setNodes, snapshot }: Props) {
  const members = stackMembers(nodes, selected.id)
  const ids = members.map(n => n.id)
  const { getZoom } = useReactFlow()
  const move = useRef<{x: number; y: number; zoom: number; start: Node[]} | undefined>(undefined)
  const [sorting, setSorting] = useState(false)
  const [from, setFrom] = useState<number>()
  const [over, setOver] = useState<number>()
  useEffect(() => () => {
    if (move.current) setStackCardDragging(false)
  }, [])
  useEffect(() => {
    if (!sorting) return
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSorting(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [sorting])

  function position(dx: number, dy: number) {
    const session = move.current
    if (!session) return
    setNodes(prev => prev.map(node => {
      const initial = session.start.find(n => n.id === node.id)
      if (!initial) return node
      return { ...node, position: {
        x: initial.position.x + dx / session.zoom,
        y: initial.position.y + dy / session.zoom,
      } }
    }))
  }

  function swap(a: number, b: number) {
    if (a === b) return
    const order = [...ids]
    order.splice(b, 0, ...order.splice(a, 1))
    snapshot()
    setNodes(prev => reorderStack(prev, order))
  }

  return <>
    <NodeToolbar nodeId={ids} position={Position.Bottom} isVisible offset={14}>
      <div className="stack-tools nodrag nopan" onDoubleClick={e => e.stopPropagation()} onMouseDown={e => e.preventDefault()}>
        {ids.length > 1 && <button type="button" aria-label="移动卡堆" title="拖动整个卡堆"
          onPointerDown={e => {
            if (e.button !== 0) return
            e.stopPropagation()
            e.currentTarget.setPointerCapture(e.pointerId)
            snapshot()
            move.current = { x: e.clientX, y: e.clientY, zoom: getZoom(), start: members }
            setStackCardDragging(true)
          }}
          onPointerMove={e => {
            if (move.current) position(e.clientX - move.current.x, e.clientY - move.current.y)
          }}
          onPointerCancel={() => position(0, 0)}
          onLostPointerCapture={() => { move.current = undefined; setStackCardDragging(false) }}>
          <GripVertical size={15} />{ids.length} / 3 层
        </button>}
        {ids.length > 1 && <button type="button" onClick={() => setSorting(true)}><Columns3 size={15} />横排整理</button>}
      </div>
    </NodeToolbar>
    {sorting && ids.length > 1 && createPortal(
      <div className="stack-sort" role="dialog" aria-label="横排整理" aria-modal="true"
        onMouseDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
        onClick={e => { if (e.currentTarget === e.target) setSorting(false) }}>
        <section>
          <header>从左到右，拖动调整前后顺序<button onClick={() => setSorting(false)}>完成</button></header>
          <div className="stack-row">{members.map((node, i) =>
            <article key={node.id} draggable
              style={{ translate: over === i && from !== undefined ? (i < from ? '12px' : '-12px') : undefined }}
              onDragStart={e => {
                e.dataTransfer.setData('application/x-stack-member', node.id)
                setFrom(i)
              }}
              onDragOver={e => { e.preventDefault(); setOver(i) }}
              onDrop={e => {
                e.preventDefault()
                e.stopPropagation()
                if (from !== undefined) swap(from, i)
              }}
              onDragEnd={() => { setFrom(undefined); setOver(undefined) }}>
              <header>第 {i + 1} 层
                {i > 0 && <button onClick={() => swap(i, i - 1)}>前移</button>}
                {i + 1 < ids.length && <button onClick={() => swap(i, i + 1)}>后移</button>}
              </header>
              <div className="stack-preview" dangerouslySetInnerHTML={{
                __html: DOMPurify.sanitize(useCardStore.getState().getPreviewHTML(String(node.data.cardId)) || '空白卡片'),
              }} />
            </article>
          )}</div>
        </section>
      </div>, document.body)}
  </>
}
