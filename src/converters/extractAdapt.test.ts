import { describe, it, expect } from 'vitest'
import {
  extractTitleFromJSON,
  extractPreviewTextFromHTML,
} from '../components/canvas/utils/cardPreview'

function nativeHeadingHTML(text: string, level = 1) {
  return `<div class="bn-block-group" data-node-type="blockGroup">
  <div class="bn-block-outer" data-node-type="blockOuter">
    <div class="bn-block" data-node-type="blockContainer">
      <div class="bn-block-content" data-content-type="heading">
        <h${level} class="bn-inline-content">${text}</h${level}>
      </div>
    </div>
  </div>
</div>`
}

function nativeParaHTML(text: string) {
  return `<div class="bn-block-group" data-node-type="blockGroup">
  <div class="bn-block-outer" data-node-type="blockOuter">
    <div class="bn-block" data-node-type="blockContainer">
      <div class="bn-block-content" data-content-type="paragraph">
        <p class="bn-inline-content">${text}</p>
      </div>
    </div>
  </div>
</div>`
}

describe('extractTitleFromJSON', () => {
  it('heading type', () => {
    expect(extractTitleFromJSON(JSON.stringify([
      { type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'My Title' }] },
    ]))).toBe('My Title')
  })

  it('优先第一个 heading', () => {
    expect(extractTitleFromJSON(JSON.stringify([
      { type: 'heading', props: { level: 2 }, content: [{ type: 'text', text: 'First' }] },
      { type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'Second' }] },
    ]))).toBe('First')
  })

  it('无 heading → ""', () => {
    expect(extractTitleFromJSON(JSON.stringify([
      { type: 'paragraph', content: [{ type: 'text', text: 'no heading' }] },
    ]))).toBe('')
  })

  it('空数组 → ""', () => {
    expect(extractTitleFromJSON('[]')).toBe('')
  })

  it('非法 JSON → ""', () => {
    expect(extractTitleFromJSON('bad json')).toBe('')
  })
})

describe('extractPreviewTextFromHTML', () => {
  it('合并多个正文块用于缩放预览', () => {
    const html = nativeParaHTML('第一段文本') + nativeParaHTML('第二段文本')
    expect(extractPreviewTextFromHTML(html)).toBe('第一段文本 第二段文本')
  })

  it('跳过 heading 并截断长正文', () => {
    const html = nativeHeadingHTML('标题', 1) + nativeParaHTML('abcdefghijklmnopqrstuvwxyz')
    expect(extractPreviewTextFromHTML(html, 10)).toBe('abcdefghi…')
  })
})
