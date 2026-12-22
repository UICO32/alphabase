import { useContext, useEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { NodeToolbar, Position, useReactFlow, type Node } from '@xyflow/react'
import { MessageSquarePlus } from 'lucide-react'
import { useCardStore } from '../../../stores/cardStore'
import { useViewStore } from '../../../stores/viewStore'
import { emit } from '../../../stores/eventBus'
import { DEFAULT_CARD_HEIGHT, DEFAULT_CARD_WIDTH, type CardColor } from '../../../types/card'
import { MultiSelectContext } from '../utils/multiSelectContext'
import { getAnnotationColors } from '../utils/cardStyles'
import { AnnotationContext } from './annotationContext'
import './annotationStrip.css'

type Point = { x: number; y: number }
type DragStart = Point & { owner: DOMRect; top: number }
type Props = { nodeId: string; text?: string; dragging?: boolean; color?: CardColor; darkMode: boolean; editing: boolean; overview?: boolean }

const MAX_LENGTH = 40

function selectedExcerpt(nodeId: string) {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return ''
  const common = selection.getRangeAt(0).commonAncestorContainer
  const element = common instanceof Element ? common : common.parentElement
  const owner = element?.closest('.ProseMirror')?.closest('.react-flow__node')
  if (owner?.getAttribute('data-id') !== nodeId) return ''
  const excerpt = selection.toString().replace(/\s+/g, ' ').trim()
  return excerpt.length <= MAX_LENGTH ? excerpt : ''
}

function outside(start: DragStart, x: number, y: number) {
  const { owner, top } = start
  return Math.hypot(x - start.x, y - start.y) >= 12 &&
    (x < owner.left || x > owner.right || y < top || y > owner.bottom)
}

export function AnnotationStrip({ nodeId, text, dragging, color, darkMode, editing, overview }: Props) {
  const actions = useContext(AnnotationContext)
  const multi = useContext(MultiSelectContext)
  const { screenToFlowPosition } = useReactFlow()
  const [draft, setDraft] = useState<string>()
  const [ghost, setGhost] = useState<Point & { detach: boolean }>()
  const start = useRef<DragStart | undefined>(undefined)
  const cancelled = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const finished = useRef(false)
  const finishRef = useRef<() => void>(() => {})
  const moving = !!ghost
  const [excerpt, setExcerpt] = useState('')
  const canExtract = !overview && editing && !text && draft === undefined && !multi && !dragging

  useEffect(() => {
    if (!canExtract) return
    const refresh = () => setExcerpt(selectedExcerpt(nodeId))
    refresh()
    document.addEventListener('selectionchange', refresh)
    return () => document.removeEventListener('selectionchange', refresh)
  }, [canExtract, nodeId])

  useEffect(() => {
    if (!moving) return
    function cancel() {
      start.current = undefined
      setGhost(undefined)
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', cancel)
    }
  }, [moving])

  const editingDraft = draft !== undefined
  useEffect(() => {
    if (!editingDraft) return
    // 画布的 pointerdown 会 preventDefault，输入框不一定收到 blur；在捕获阶段兜底提交。
    const finishOutside = (event: globalThis.PointerEvent) => {
      const target = event.target
      if (input.current && target instanceof Node && input.current.contains(target)) return
      finishRef.current()
    }
    const finishWindowBlur = () => finishRef.current()
    window.addEventListener('pointerdown', finishOutside, true)
    window.addEventListener('blur', finishWindowBlur)
    return () => {
      window.removeEventListener('pointerdown', finishOutside, true)
      window.removeEventListener('blur', finishWindowBlur)
    }
  }, [editingDraft])

  if (!actions) return null
  const { setNodes, snapshotNow } = actions

  function edit() {
    const view = useViewStore.getState()
    if (view.canvasEditingCardId) {
      emit('flush-card-editors', undefined)
      view.closeCardEditor()
      setNodes(nodes => nodes.map(n => n.id === nodeId ? { ...n, selected: true } : n))
    }
    cancelled.current = false
    finished.current = false
    setDraft(text ?? (canExtract ? excerpt : ''))
  }

  function finish() {
    if (finished.current) return
    finished.current = true
    setDraft(undefined)
    const value = draft?.trim() || undefined
    if (cancelled.current || value === text) return
    snapshotNow()
    setNodes(nodes => nodes.map(n => n.id === nodeId
      ? { ...n, data: { ...n.data, annotationText: value } } : n))
  }
  finishRef.current = finish

  function release(e: PointerEvent<HTMLButtonElement>) {
    const origin = start.current
    start.current = undefined
    setGhost(undefined)
    if (!origin || !text || !outside(origin, e.clientX, e.clientY)) return
    const point = screenToFlowPosition({ x: e.clientX, y: e.clientY })
    const id = crypto.randomUUID()
    const card: Node = {
      id, type: 'card', selected: true,
      position: { x: point.x - DEFAULT_CARD_WIDTH / 2, y: point.y - 30 },
      initialWidth: DEFAULT_CARD_WIDTH, initialHeight: DEFAULT_CARD_HEIGHT,
      data: { cardId: id, color: 'white', width: DEFAULT_CARD_WIDTH, height: DEFAULT_CARD_HEIGHT },
    }
    snapshotNow()
    useCardStore.getState().addCard({
      id, color: 'white', createdAt: Date.now(),
      content: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text, styles: {} }] }]),
    })
    setNodes(nodes => [...nodes.map(n => {
      if (n.id === nodeId) return { ...n, selected: false, data: { ...n.data, annotationText: undefined } }
      return n.selected ? { ...n, selected: false } : n
    }), card])
  }

  // 批注底色沿用卡片描边色；只做填充，不画边框。
  const colors = getAnnotationColors(color, darkMode)
  if (overview) return text ? (
    <div className="annotation-anchor" style={{ pointerEvents: 'none' }}>
      <span className="annotation-pill" style={colors}>{text}</span>
    </div>
  ) : null
  const label = canExtract && excerpt ? '提为批注' : '添加批注'
  if (!text && draft === undefined) return multi || dragging ? null : (
    <NodeToolbar nodeId={nodeId} position={Position.Top} align="start" isVisible offset={10}>
      <button type="button" title={label} className="annotation-add nodrag nopan"
        onMouseDown={e => e.preventDefault()} onClick={edit}>
        <MessageSquarePlus size={15} /> {label}
      </button>
    </NodeToolbar>
  )

  return <div className="annotation-anchor nodrag nopan"
    onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}
    onDoubleClick={e => e.stopPropagation()}>
    {draft !== undefined ? (
      <input autoFocus ref={input} data-annotation-input="" aria-label="编辑批注" style={colors}
        className="annotation-pill" value={draft} maxLength={MAX_LENGTH} placeholder="写一句批注"
        onChange={e => setDraft(e.target.value)} onBlur={finish}
        onKeyDown={e => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') cancelled.current = true
          if (e.key === 'Enter' || e.key === 'Escape') input.current?.blur()
        }} />
    ) : (
      <button type="button" data-annotation-strip="" className="annotation-pill"
        title={text + ' · 双击编辑，拖出成卡'} style={{ ...colors, opacity: moving ? 0.38 : 1 }}
        onDoubleClick={edit} onKeyDown={e => {
          if (e.key === 'Enter') { e.stopPropagation(); edit() }
        }}
        onPointerDown={e => {
          if (e.button !== 0) return
          e.stopPropagation()
          const owner = e.currentTarget.closest('.react-flow__node')?.getBoundingClientRect()
          if (!owner) return
          start.current = { x: e.clientX, y: e.clientY, owner, top: e.currentTarget.getBoundingClientRect().top }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={e => {
          const from = start.current
          if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) >= 6)
            setGhost({ x: e.clientX, y: e.clientY, detach: outside(from, e.clientX, e.clientY) })
        }}
        onLostPointerCapture={() => { start.current = undefined; setGhost(undefined) }}
        onPointerUp={release}>{text}</button>
    )}
    {ghost && createPortal(<div className="annotation-ghost" style={{ left: ghost.x, top: ghost.y }}>
      <div className="annotation-pill" style={colors}>{text}</div>
      <span>{ghost.detach ? '松开生成独立卡片' : '拖出卡片以独立'}</span>
    </div>, document.body)}
  </div>
}
