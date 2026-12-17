import { useEffect, useRef, useState } from 'react'
import { GripVertical, Plus } from 'lucide-react'
import { Selection } from '@tiptap/pm/state'
import { closeHistory } from 'prosemirror-history'
import type { EditorView } from '@tiptap/pm/view'
import type { cardSchema } from './blocknoteSchema'

type CardEditor = typeof cardSchema.BlockNoteEditor

// 在同一组内移动整个块（包括子块），保留 ID 和标记，撤销时只需一步。
function moveBlock(view: EditorView, source: HTMLElement, index: number) {
  const group = source.parentElement
  if (!group || !view.dom.contains(source)) return false
  const from = view.posAtDOM(group, Array.prototype.indexOf.call(group.children, source))
  const to = view.posAtDOM(group, index)
  const block = view.state.doc.nodeAt(from)
  if (!block || block.attrs.id !== source.dataset.id) return false
  if (to >= from && to <= from + block.nodeSize) return false
  const tr = closeHistory(view.state.tr).delete(from, from + block.nodeSize)
  const destination = tr.mapping.map(to)
  tr.insert(destination, block)
  tr.setSelection(Selection.near(tr.doc.resolve(destination + 1)))
  view.dispatch(tr)
  view.focus()
  return true
}

// 每帧只测二分命中的兄弟块，长卡片也不必逐个读取布局。
function insertionPoint(group: HTMLElement, y: number) {
  const blocks = group.children
  let low = 0
  let high = blocks.length
  while (low < high) {
    const mid = (low + high) >> 1
    const rect = blocks[mid].getBoundingClientRect()
    if (y < rect.top + rect.height / 2) high = mid
    else low = mid + 1
  }
  const next = blocks[low]
  const rect = (next ?? blocks[low - 1]).getBoundingClientRect()
  return { index: low, top: next ? rect.top : rect.bottom, left: rect.left, width: rect.width }
}

export function CardBlockTools({ editor, onMove }: { editor: CardEditor; onMove: () => void }) {
  const tools = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const source = useRef<HTMLElement | null>(null)
  const scrollFrame = useRef(0)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const view = editor.prosemirrorView
    if (!view) return
    const body = view.dom.closest<HTMLElement>('.card-body-text')
    const menu = tools.current
    if (!body || !menu) return
    let passage: DOMRect | undefined
    const hide = () => {
      menu.hidden = true
      source.current = null
      passage = undefined
    }
    const hover = (event: PointerEvent) => {
      if (dragging) return
      const target = event.target
      if (!(target instanceof Element) || menu.contains(target)) return
      if (event.buttons || view.composing) return hide()
      if (!menu.hidden && passage &&
          event.clientX >= passage.left && event.clientX <= passage.right &&
          event.clientY >= passage.top && event.clientY <= passage.bottom) return
      const block = target.closest<HTMLElement>('.bn-block-outer[data-id]')
      if (!block || !view.dom.contains(block)) return hide()
      if (source.current === block && !menu.hidden) return
      const content = block.querySelector<HTMLElement>('.bn-block-content')
      if (!content) return hide()
      const rect = content.getBoundingClientRect()
      const bounds = body.getBoundingClientRect()
      const scale = bounds.width / body.offsetWidth
      const height = (parseFloat(getComputedStyle(content).lineHeight) || 21) * scale
      const center = rect.top + Math.min(rect.height, height + 6 * scale) / 2
      if (center < bounds.top || center > bounds.bottom) return hide()
      source.current = block
      menu.hidden = false
      const rightSide = bounds.left < 58
      const gap = rightSide ? bounds.right - rect.right : rect.left - bounds.left
      menu.style.paddingLeft = rightSide ? gap + 4 + 'px' : ''
      menu.style.paddingRight = rightSide ? '' : gap + 4 + 'px'
      menu.style.left = (rightSide ? rect.right : rect.left - menu.offsetWidth) + 'px'
      menu.style.top = center - menu.offsetHeight / 2 + 'px'
      // 从整段正文斜移到按钮时保留当前块。只判断坐标，不遮挡卡片边框的缩放手势。
      const box = menu.getBoundingClientRect()
      const top = Math.min(box.top, rect.top) - 28
      const bottom = Math.max(box.bottom, rect.bottom) + 28
      passage = new DOMRect(box.left - (rightSide ? 1 : 16), top, box.width + 17, bottom - top)
    }
    const cancel = () => {
      hide()
      setDragging(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (!dragging) return hide()
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        cancel()
      }
    }
    document.addEventListener('pointermove', hover)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', cancel)
    window.addEventListener('resize', cancel)
    if (!dragging) {
      document.addEventListener('scroll', hide, true)
      document.addEventListener('wheel', hide, true)
    }
    return () => {
      cancelAnimationFrame(scrollFrame.current)
      document.removeEventListener('pointermove', hover)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('resize', cancel)
      document.removeEventListener('scroll', hide, true)
      document.removeEventListener('wheel', hide, true)
    }
  }, [editor, dragging])

  function insert() {
    const id = source.current?.dataset.id
    const block = id && editor.getBlock(id)
    if (!block) return
    const empty = block.type === 'paragraph' && !block.content.length && !block.children.length
    const target = empty ? block : editor.insertBlocks([{ type: 'paragraph' }], block, 'after')[0]
    editor.setTextCursorPosition(target, 'start')
    editor.openSuggestionMenu('/')
    if (tools.current) tools.current.hidden = true
  }

  function drag(x: number, y: number, finish: boolean) {
    cancelAnimationFrame(scrollFrame.current)
    const block = source.current
    const group = block?.parentElement
    const body = group?.closest('.card-body-text')
    if (!dragging || !group || !block || !body || !line.current) return
    const bounds = body.getBoundingClientRect()
    const inside = x >= bounds.left - 48 && x <= bounds.right + 48 && y >= bounds.top && y <= bounds.bottom
    line.current.hidden = !inside
    if (inside) {
      const point = insertionPoint(group, y)
      Object.assign(line.current.style, { top: point.top + 'px', left: point.left + 'px', width: point.width + 'px' })
      if (finish && editor.prosemirrorView && moveBlock(editor.prosemirrorView, block, point.index)) onMove()
      if (!finish && body.scrollHeight > body.clientHeight) {
        const step = Math.max(0, y - bounds.bottom + 24) - Math.max(0, bounds.top + 24 - y)
        const previous = body.scrollTop
        body.scrollTop += step / 2
        if (body.scrollTop !== previous) scrollFrame.current = requestAnimationFrame(() => drag(x, y, false))
      }
    }
    if (finish) {
      setDragging(false)
      if (tools.current) tools.current.hidden = true
    }
  }

  return (
    <div className="card-block-tools nodrag nopan" ref={tools} hidden>
      <button type="button" aria-label="插入块" onClick={insert}><Plus size={16} /></button>
      <button type="button" aria-label="拖动块"
        onPointerDown={event => {
          if (event.button !== 0) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          setDragging(true)
        }}
        onPointerMove={event => drag(event.clientX, event.clientY, false)}
        onPointerUp={event => drag(event.clientX, event.clientY, true)}
        onLostPointerCapture={() => setDragging(false)}
      ><GripVertical size={16} /></button>
      {dragging && <div className="card-block-drop-line" ref={line} hidden />}
    </div>
  )
}
