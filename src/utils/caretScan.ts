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
  const hit = nativeCaret(root, x, y)
  if (!hit) return
  const element = hit.node.nodeType === Node.ELEMENT_NODE ? hit.node as Element : hit.node.parentElement
  const inline = element?.closest('.bn-inline-content')
  if (!inline || !root.contains(inline)) return
  const block = inline.closest('.bn-block[data-id]')
  const id = block?.getAttribute('data-id')
  // 表格等多文本区域按同一块内的次序匹配。旧卡没有有效 ID 时按预览次序匹配。
  const blockId = id && id !== 'null' && id !== 'undefined' ? id : undefined
  const scope = blockId && block ? block : root
  const inlineIndex = Array.prototype.indexOf.call(scope.getElementsByClassName('bn-inline-content'), inline)
  const before = root.ownerDocument.createRange()
  before.selectNodeContents(inline)
  before.setEnd(hit.node, hit.offset)
  return { blockId, inlineIndex, offset: before.toString().length }
}

export function resolveCaret(root: HTMLElement, anchor: CaretAnchor) {
  const scope = anchor.blockId
    ? root.querySelector(`.bn-block[data-id="${CSS.escape(anchor.blockId)}"]`)
    : root
  const inline = scope?.getElementsByClassName('bn-inline-content')[anchor.inlineIndex]
  if (!inline) return null
  const walker = root.ownerDocument.createTreeWalker(inline, NodeFilter.SHOW_TEXT)
  let remaining = anchor.offset
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (remaining <= length) return { node, offset: remaining }
    remaining -= length
  }
  return remaining === 0 ? { node: inline, offset: 0 } : null
}
