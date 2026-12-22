import { useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useReactFlow, useStore, type Node } from '@xyflow/react'
import DOMPurify from 'dompurify'
import { Layers2 } from 'lucide-react'
import { useCardStore } from '../../../stores/cardStore'
import { useViewStore } from '../../../stores/viewStore'
import { useLibraryStore } from '../../../stores/libraryStore'
import { DEFAULT_CARD_HEIGHT, DEFAULT_CARD_WIDTH, type CardColor, type CardRowMembership } from '../../../types/card'
import { rowMembers, rowOf, setRowAnnotation, setRowCollapsed } from '../utils/cardRow'
import { getCardFill, getCardStroke, getCardTextColor } from '../utils/cardStyles'
import { AnnotationContext } from './annotationContext'
import './rowFace.css'

interface Props {
  nodeId: string
  row: CardRowMembership
  color?: CardColor
  darkMode: boolean
  dragging?: boolean
}

interface DropPoint {
  x: number
  y: number
}

interface AnnotationDrag extends DropPoint {
  card: DOMRect
  top: number
}

function outsideCard(start: AnnotationDrag, { x, y }: DropPoint) {
  return Math.hypot(x - start.x, y - start.y) >= 12 &&
    (x < start.card.left || x > start.card.right || y < start.top || y > start.card.bottom)
}

function previewPosition(rect: DOMRect): CSSProperties {
  const width = Math.max(0, Math.min(640, window.innerWidth - 24))
  const left = Math.max(12, Math.min(rect.left - 12, window.innerWidth - width - 12))
  return rect.bottom + 208 < window.innerHeight
    ? { left, maxWidth: width, top: rect.bottom + 6 }
    : { left, maxWidth: width, bottom: window.innerHeight - rect.top + 6 }
}

export function RowFace({ nodeId, row, color, darkMode, dragging }: Props) {
  const actions = useContext(AnnotationContext)
  const overview = useLibraryStore(s => s.isZoomPreviewVisible)
  const { getNodes, screenToFlowPosition } = useReactFlow()
  const selectCount = useCallback((state: { nodes: Node[] }) => row.collapsed
    ? state.nodes.filter(node => rowOf(node)?.id === row.id).length
    : 0, [row.collapsed, row.id])
  const count = useStore(selectCount)
  const previewId = useId()
  const badge = useRef<HTMLButtonElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [position, setPosition] = useState<CSSProperties>()
  const [draft, setDraft] = useState<string>()
  const cancelled = useRef(false)
  const origin = useRef<AnnotationDrag | undefined>(undefined)
  const [ghost, setGhost] = useState<DropPoint>()
  const detached = row.id === `detached:${nodeId}`
  const annotation = row.annotation
  const showPreview = count > 1 && !dragging && !!position
  const moving = !!ghost

  const beginEdit = useCallback(() => {
    if (useLibraryStore.getState().isZoomPreviewVisible) return
    const view = useViewStore.getState()
    if (view.canvasEditingCardId) {
      view.closeCardEditor()
      actions?.setNodes(nodes => nodes.map(node => node.id === nodeId ? { ...node, selected: true } : node))
    }
    cancelled.current = false
    setDraft(annotation ?? '')
  }, [actions, annotation, nodeId])

  useEffect(() => {
    function edit(event: Event) {
      if ((event as CustomEvent<string>).detail === row.id) beginEdit()
    }
    window.addEventListener('edit-row-annotation', edit)
    return () => window.removeEventListener('edit-row-annotation', edit)
  }, [beginEdit, row.id])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  useEffect(() => {
    if (!showPreview && !moving) return
    function close() {
      window.clearTimeout(timer.current)
      setPosition(undefined)
      origin.current = undefined
      setGhost(undefined)
    }
    function press(event: KeyboardEvent) {
      if (event.key === 'Escape') close()
    }
    function clickOutside(event: globalThis.PointerEvent) {
      const target = event.target as HTMLElement
      if (!badge.current?.contains(target) && !preview.current?.contains(target)) close()
    }
    window.addEventListener('keydown', press, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    window.addEventListener('pointerdown', clickOutside)
    return () => {
      window.removeEventListener('keydown', press, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('pointerdown', clickOutside)
    }
  }, [showPreview, moving])

  function openPreview() {
    window.clearTimeout(timer.current)
    if (badge.current) setPosition(previewPosition(badge.current.getBoundingClientRect()))
  }

  function scheduleClose() {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setPosition(undefined), 180)
  }

  function updateAnnotation(nodes: Node[], value: string | undefined) {
    return detached
      ? nodes.map(node => node.id === nodeId
        ? { ...node, data: { ...node.data, detachedRowAnnotation: value } }
        : node)
      : setRowAnnotation(nodes, nodeId, value ?? '')
  }

  function saveAnnotation() {
    setDraft(undefined)
    const value = draft?.trim() || undefined
    if (cancelled.current || value === annotation || !actions) return
    actions.snapshotNow()
    actions.setNodes(nodes => updateAnnotation(nodes, value))
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary) return
    const card = event.currentTarget.closest('.react-flow__node')?.getBoundingClientRect()
    if (!card) return
    event.stopPropagation()
    setPosition(undefined)
    const top = event.currentTarget.getBoundingClientRect().top - 4
    origin.current = { x: event.clientX, y: event.clientY, card, top }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveAnnotation(event: PointerEvent<HTMLButtonElement>) {
    const start = origin.current
    if (!start) return
    if (ghost || Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 6) {
      setGhost({ x: event.clientX, y: event.clientY })
    }
  }

  function cancelDrag() {
    origin.current = undefined
    setGhost(undefined)
  }

  function dropAnnotation(event: PointerEvent<HTMLButtonElement>) {
    const start = origin.current
    cancelDrag()
    const point = { x: event.clientX, y: event.clientY }
    if (!start || !outsideCard(start, point) || !annotation || !actions) return

    const flowPoint = screenToFlowPosition(point)
    const id = crypto.randomUUID()
    const card: Node = {
      id,
      type: 'card',
      selected: true,
      position: { x: flowPoint.x - DEFAULT_CARD_WIDTH / 2, y: flowPoint.y - 30 },
      initialWidth: DEFAULT_CARD_WIDTH,
      initialHeight: DEFAULT_CARD_HEIGHT,
      data: { cardId: id, color: 'white', width: DEFAULT_CARD_WIDTH, height: DEFAULT_CARD_HEIGHT },
    }
    actions.snapshotNow()
    useCardStore.getState().addCard({
      id,
      color: 'white',
      createdAt: Date.now(),
      content: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: annotation, styles: {} }] }]),
    })
    actions.setNodes(nodes => [
      ...updateAnnotation(nodes, undefined).map(node => node.selected ? { ...node, selected: false } : node),
      card,
    ])
  }

  const tone = {
    '--row-fill': getCardFill(color, darkMode),
    '--row-stroke': getCardStroke(color, darkMode),
    '--row-text': getCardTextColor(color, darkMode),
  } as CSSProperties

  return <>
    {count > 1 && <>
      <span className="row-face-layers" data-count={count} style={tone} aria-hidden="true" />
      <button ref={badge} type="button" className="row-face-count nodrag nopan" style={tone}
        aria-label={`展开组内 ${count} 张卡片`} title="点击展开横排" aria-expanded={showPreview}
        aria-controls={showPreview ? previewId : undefined}
        onPointerEnter={openPreview} onPointerLeave={scheduleClose}
        onFocus={openPreview} onBlur={scheduleClose}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' && preview.current) {
            event.preventDefault()
            event.stopPropagation()
            preview.current.focus()
          }
        }}
        onClick={event => {
          event.stopPropagation()
          if (!actions) return
          window.clearTimeout(timer.current)
          setPosition(undefined)
          actions.snapshotNow()
          actions.setNodes(nodes => setRowCollapsed(nodes, nodeId, false))
        }}
        onDoubleClick={event => event.stopPropagation()}>
        <Layers2 size={13} aria-hidden="true" /> {count}
      </button>
    </>}
    {actions && (draft !== undefined || annotation) &&
      <div className="row-face-annotation nodrag nopan" style={tone}
        onDoubleClick={event => event.stopPropagation()}>
        <span className="row-face-label">组</span>
        {overview ? <span>{annotation}</span> : draft !== undefined
          ? <input autoFocus aria-label="组批注" placeholder="添加组批注" value={draft} maxLength={detached ? undefined : 40}
              onFocus={event => event.currentTarget.select()}
              onChange={event => setDraft(event.target.value)}
              onBlur={saveAnnotation}
              onKeyDown={event => {
                event.stopPropagation()
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape') {
                  cancelled.current = true
                  event.currentTarget.blur()
                } else if (event.key === 'Enter') {
                  event.currentTarget.blur()
                }
              }} />
          : <button type="button" title={`${annotation} · 双击编辑，拖出成卡`} aria-label={`组批注：${annotation}`}
              onDoubleClick={beginEdit}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.stopPropagation()
                  beginEdit()
                }
              }}
              onPointerDown={startDrag} onPointerMove={moveAnnotation}
              onPointerUp={dropAnnotation} onPointerCancel={cancelDrag}
              onLostPointerCapture={cancelDrag}>{annotation}</button>}
      </div>}
    {ghost && createPortal(
      <div className="row-face-ghost" style={{ ...tone, left: ghost.x + 12, top: ghost.y + 12 }}>{annotation}</div>,
      document.body,
    )}
    {showPreview && createPortal(
      <div id={previewId} ref={preview} className="row-face-preview nowheel nodrag nopan"
        role="region" aria-label="组内卡片" tabIndex={0} style={{ ...tone, ...position }}
        onPointerEnter={openPreview} onPointerLeave={scheduleClose}
        onFocus={() => window.clearTimeout(timer.current)}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) scheduleClose()
        }}
        onPointerDown={event => event.stopPropagation()}
        onWheel={event => {
          event.stopPropagation()
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY
        }}
        onDoubleClick={event => event.stopPropagation()}>
        {rowMembers(getNodes(), nodeId).map(node => {
          const cardId = String(node.data.cardId ?? node.id)
          const cardStore = useCardStore.getState()
          const cardColor = cardStore.cards[cardId]?.color ?? color
          const html = DOMPurify.sanitize(cardStore.getPreviewHTML(cardId) || '空白卡片')
          return <article key={node.id} style={{
            backgroundColor: getCardFill(cardColor, darkMode),
            borderColor: getCardStroke(cardColor, darkMode),
            color: getCardTextColor(cardColor, darkMode),
          }} dangerouslySetInnerHTML={{ __html: html }} />
        })}
      </div>,
      document.body,
    )}
  </>
}
