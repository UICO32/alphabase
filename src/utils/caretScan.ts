/** 在预览和编辑器间只传块内位置。段尾与下一段段首不能用同一个全文偏移表示。 */
export interface CaretAnchor {
  blockId?: string
  inlineIndex: number
  offset: number
}

export interface EditorFocusIntent {
  x: number
  y: number
  anchor?: CaretAnchor
  head?: CaretAnchor
  appendParagraph?: boolean
}

export function isBelowEditorContent(root: HTMLElement, y: number) {
  const group = root.querySelector(':scope > .bn-block-group')
  const lastBlock = (group ?? root).lastElementChild
  const bounds = lastBlock?.getBoundingClientRect()
  return !!bounds && bounds.height > 0 && y > bounds.bottom
}

export function nativeCaret(root: HTMLElement, x: number, y: number) {
  const doc = root.ownerDocument
  const position = doc.caretPositionFromPoint?.(x, y)
  const range = position ? null : doc.caretRangeFromPoint?.(x, y)
  const node = position?.offsetNode ?? range?.startContainer
  const offset = position?.offset ?? range?.startOffset
  return node && offset != null && root.contains(node) ? { node, offset } : null
}

export function captureCaret(root: HTMLElement, x: number, y: number): CaretAnchor | undefined {
  const sideAnchor = captureSideCaret(root, x, y)
  if (sideAnchor) return sideAnchor
  const hit = nativeCaret(root, x, y)
  if (hit) return capturePosition(root, hit.node, hit.offset)
}

// 预览把整个表格标为 inline，编辑器则为每个单元格创建独立段落。
const INLINE_SELECTOR = '.bn-inline-content:not(table), td > p, th > p'

function capturePosition(root: HTMLElement, node: Node, offset: number): CaretAnchor | undefined {
  const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement
  const inline = element?.closest(INLINE_SELECTOR)
  if (!inline || !root.contains(inline)) return
  const before = root.ownerDocument.createRange()
  before.selectNodeContents(inline)
  before.setEnd(node, offset)
  const breaks = inline.querySelector('br') ? before.cloneContents().querySelectorAll('br').length : 0
  return getCaretAnchor(root, inline, before.toString().length + breaks)
}

export function capturePreviewSelection(root: HTMLElement) {
  const selection = root.ownerDocument.getSelection()
  if (!selection?.anchorNode || !selection.focusNode || selection.isCollapsed) return
  const anchor = capturePosition(root, selection.anchorNode, selection.anchorOffset)
  const head = capturePosition(root, selection.focusNode, selection.focusOffset)
  if (anchor && head) return { anchor, head }
}

export function isTextHit(root: HTMLElement, x: number, y: number) {
  const hit = nativeCaret(root, x, y)
  if (!hit || hit.node.nodeType !== Node.TEXT_NODE) return false
  const range = root.ownerDocument.createRange()
  range.setStart(hit.node, Math.max(0, hit.offset - 1))
  range.setEnd(hit.node, Math.min(hit.node.textContent!.length, hit.offset + 1))
  return Array.from(range.getClientRects()).some(rect =>
    x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top && y <= rect.bottom,
  )
}

export function captureSideCaret(root: HTMLElement, x: number, y: number): CaretAnchor | undefined {
  const bounds = root.getBoundingClientRect()
  if ((x >= bounds.left && x <= bounds.right) || y < bounds.top || y >= bounds.bottom) return

  let closest: Element | undefined
  let closestDistance = Infinity
  for (const inline of root.querySelectorAll(INLINE_SELECTOR)) {
    const { left, right, top, bottom } = inline.getBoundingClientRect()
    if (y < top || y >= bottom) continue
    // 同一高度有分栏时，选靠近点击位置的那一列。
    const distance = Math.max(left - x, x - right, 0)
    if (distance >= closestDistance) continue
    closest = inline
    closestDistance = distance
  }
  if (closest) return getCaretAnchor(root, closest, 0)
}

function getCaretAnchor(root: HTMLElement, inline: Element, offset: number): CaretAnchor {
  const block = inline.closest('.bn-block[data-id]')
  const id = block?.getAttribute('data-id')
  // 表格等多文本区域按同一块内的次序匹配。旧卡没有有效 ID 时按预览次序匹配。
  const blockId = id && id !== 'null' && id !== 'undefined' ? id : undefined
  const scope = blockId && block ? block : root
  const inlineIndex = Array.prototype.indexOf.call(scope.querySelectorAll(INLINE_SELECTOR), inline)
  return { blockId, inlineIndex, offset }
}

export function resolveCaret(root: HTMLElement, anchor: CaretAnchor) {
  const scope = anchor.blockId
    ? root.querySelector(`.bn-block[data-id="${CSS.escape(anchor.blockId)}"]`)
    : root
  const inline = scope?.querySelectorAll(INLINE_SELECTOR)[anchor.inlineIndex]
  if (!inline) return null
  const walker = root.ownerDocument.createTreeWalker(inline, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let remaining = anchor.offset
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName === 'BR') {
      const index = Array.prototype.indexOf.call(node.parentNode!.childNodes, node)
      if (remaining === 0) return { node: node.parentNode!, offset: index }
      if (--remaining === 0) return { node: node.parentNode!, offset: index + 1 }
      continue
    }
    if (node.nodeType !== Node.TEXT_NODE) continue
    const length = node.textContent?.length ?? 0
    if (remaining <= length) return { node, offset: remaining }
    remaining -= length
  }
  return remaining === 0 ? { node: inline, offset: 0 } : null
}
