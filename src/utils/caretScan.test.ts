import { describe, expect, it, vi } from 'vitest'
import { isBelowEditorContent } from './caretScan'

describe('isBelowEditorContent', () => {
  it('uses the bottom of the final top-level block, including nested content', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div class="bn-block-group">
        <div class="bn-block-outer">First paragraph</div>
        <div class="bn-block-outer">
          Last paragraph
          <div class="bn-block-group"><div class="bn-block-outer">Nested paragraph</div></div>
        </div>
      </div>
      <div class="bn-ui-container"></div>
    `
    const lastBlock = root.firstElementChild!.lastElementChild!
    const getBounds = vi.spyOn(lastBlock, 'getBoundingClientRect').mockReturnValue(new DOMRect(25, 100, 200, 65))
    expect(isBelowEditorContent(root, 100)).toBe(false)
    expect(isBelowEditorContent(root, 165)).toBe(false)
    expect(isBelowEditorContent(root, 166)).toBe(true)
    getBounds.mockReturnValue(new DOMRect())
    expect(isBelowEditorContent(root, 166)).toBe(false)
  })
})
