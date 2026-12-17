import { describe, expect, it, vi } from 'vitest'
import { captureSideCaret, isBelowEditorContent } from './caretScan'

describe('captureSideCaret', () => {
  it('uses the start of the paragraph at the clicked height and prefers the nearer column', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div class="bn-block" data-id="title"><h1 class="bn-inline-content">Title</h1></div>
      <div class="bn-block" data-id="left"><p class="bn-inline-content">Left paragraph</p></div>
      <div class="bn-block" data-id="right"><p class="bn-inline-content">Right paragraph</p></div>
    `
    const [title, left, right] = root.querySelectorAll('.bn-inline-content')
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 200, 90))
    vi.spyOn(title, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 200, 24))
    vi.spyOn(left, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 72, 90, 42))
    vi.spyOn(right, 'getBoundingClientRect').mockReturnValue(new DOMRect(130, 72, 90, 42))

    expect(captureSideCaret(root, 12, 108)).toEqual({ blockId: 'left', inlineIndex: 0, offset: 0 })
    expect(captureSideCaret(root, 228, 108)).toEqual({ blockId: 'right', inlineIndex: 0, offset: 0 })
    expect(captureSideCaret(root, 48, 108)).toBeUndefined()
    expect(captureSideCaret(root, 12, 37)).toBeUndefined()
    expect(captureSideCaret(root, 228, 125)).toBeUndefined()
  })
})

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
