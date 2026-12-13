import { useEffect } from 'react'
import type { EditorView } from '@tiptap/pm/view'
import { nativeCaret } from '../../utils/caretScan'

/** React Flow 缩放后优先使用浏览器在实际文本上的命中。空白、图片等交回 PM。 */
export function usePosAtCoordsScalePatch(editor: unknown) {
  useEffect(() => {
    const view = (editor as { prosemirrorView?: EditorView }).prosemirrorView
    if (!view) return
    const original = view.posAtCoords
    view.posAtCoords = function (coords) {
      const dom = view.dom
      const width = dom.offsetWidth
      if (width && Math.abs(dom.getBoundingClientRect().width / width - 1) >= 0.002) {
        const hit = nativeCaret(dom, coords.left, coords.top)
        if (hit?.node.nodeType === Node.TEXT_NODE) {
          try {
            return { pos: view.posAtDOM(hit.node, hit.offset), inside: -1 }
          } catch { /* 浮层节点可能没有对应的文档位置 */ }
        }
      }
      return original.call(view, coords)
    }
    return () => { view.posAtCoords = original }
  }, [editor])
}
