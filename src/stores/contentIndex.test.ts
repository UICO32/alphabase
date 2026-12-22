// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { keywordHit, startContentIndex, useContentIndex } from './contentIndex'
import { useCardStore, type GlobalCard } from './cardStore'
import { embeddingStore } from './embeddingStore'

const media = 'hepta-media://test.png'
const card: GlobalCard = {
  id: 'note', color: 'white', createdAt: 1,
  content: JSON.stringify([
    { id: 'b', type: 'paragraph', content: [{ text: '深度' }, { text: '学习' }] },
    { id: 'img', type: 'imageRow', props: { urlsJson: JSON.stringify([media]) } },
  ]),
}
const result = { width: 100, height: 50, lines: [{ text: '图片内容', x: 1, y: 2, width: 50, height: 10 }] }

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useCardStore.setState({ cards: {} })
})

it('跨样式正文可检索，编辑器字段不可检索', () => {
  expect(keywordHit(card, '深度学习')?.blockId).toBe('b')
  expect(keywordHit(card, 'paragraph')).toBeUndefined()
})

it('共享图片只识别一次，删除引用后不再命中，也不回写正文', async () => {
  vi.useFakeTimers()
  const recognize = vi.fn(async () => result)
  vi.stubGlobal('electronAPI', { ocr: { recognize } })
  const enqueue = vi.spyOn(embeddingStore.getState(), 'indexCardDebounced').mockImplementation(() => {})
  useCardStore.setState({ cards: { note: card, other: { ...card, id: 'other' } } })
  const stop = startContentIndex('A')
  try {
    await vi.advanceTimersByTimeAsync(110)
    expect(recognize).toHaveBeenCalledTimes(1)
    expect(enqueue).toHaveBeenCalledTimes(2)
    expect(keywordHit(card, '图片', 'A')?.blockId).toBe('ocr:' + media)
    expect(keywordHit(card, '图片', 'B')).toBeUndefined()
    expect(card.content).not.toContain('图片内容')
    useCardStore.setState({ cards: {} })
    await vi.advanceTimersByTimeAsync(650)
    expect(keywordHit(card, '图片', 'A')).toBeUndefined()
    expect(useContentIndex.getState().pending).toBe(0)
  } finally { stop() }
})

it('切换工作区后丢弃旧的识别响应', async () => {
  vi.useFakeTimers()
  let finish!: (data: typeof result) => void
  vi.stubGlobal('electronAPI', { ocr: { recognize: () => new Promise(resolve => { finish = resolve }) } })
  useCardStore.setState({ cards: { note: card } })
  const stop = startContentIndex('A')
  await vi.advanceTimersByTimeAsync(110)
  stop()
  const close = startContentIndex('B')
  try {
    finish(result)
    await Promise.resolve()
    expect(keywordHit(card, '图片', 'B')).toBeUndefined()
  } finally { close() }
})
