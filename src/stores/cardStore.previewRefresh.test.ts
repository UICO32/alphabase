// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../sync/syncEngineRef', () => ({
  flushActiveSyncEngine: vi.fn(),
}))

vi.mock('../converters/renderBlocks', () => ({
  renderBlocksToHTML: vi.fn((content: string) => `<p>${content}</p>`),
}))

import { useCardStore, type GlobalCard } from './cardStore'
import { useViewStore } from './viewStore'
import { renderBlocksToHTML } from '../converters/renderBlocks'

const idleCallbacks: Array<() => void> = []

function makeCard(overrides: Partial<GlobalCard> = {}): GlobalCard {
  return {
    id: 'card-1',
    content: '[a]',
    color: 'white',
    createdAt: 1000,
    ...overrides,
  }
}

function flushIdleCallbacks() {
  while (idleCallbacks.length > 0) {
    idleCallbacks.shift()!()
  }
}

beforeEach(() => {
  idleCallbacks.length = 0
  vi.mocked(renderBlocksToHTML).mockClear()
  vi.mocked(renderBlocksToHTML).mockImplementation((content: string) => `<p>${content}</p>`)
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => {
    idleCallbacks.push(callback)
    return idleCallbacks.length
  })
  useViewStore.setState({ editingCardId: null, canvasEditingCardId: null })
  useCardStore.setState({ cards: {}, isLoaded: true })
})

afterEach(() => {
  vi.unstubAllGlobals()
  useViewStore.setState({ editingCardId: null, canvasEditingCardId: null })
  useCardStore.setState({ cards: {}, isLoaded: false })
})

describe('schedulePreviewHTMLRefresh', () => {
  it('退出编辑后先复用上一次预览，空闲时再写入新预览', () => {
    const cardId = 'refresh-deferred'
    useCardStore.setState({ cards: { [cardId]: makeCard({ id: cardId, content: '[a]' }) } })
    expect(useCardStore.getState().getPreviewHTML(cardId)).toBe('<p>[a]</p>')
    expect(renderBlocksToHTML).toHaveBeenCalledTimes(1)

    useCardStore.getState().updateCard(cardId, { content: '[current]' })
    useCardStore.getState().schedulePreviewHTMLRefresh(cardId)
    expect(idleCallbacks).toHaveLength(1)
    expect(useCardStore.getState().getPreviewHTML(cardId)).toBe('<p>[a]</p>')
    expect(renderBlocksToHTML).toHaveBeenCalledTimes(1)

    // 画布正文不能复用旧文字。后台提交时应复用本次渲染结果。
    expect(useCardStore.getState().getPreviewHTML(cardId, { requireCurrent: true })).toBe('<p>[current]</p>')
    expect(renderBlocksToHTML).toHaveBeenCalledTimes(2)
    flushIdleCallbacks()
    expect(useCardStore.getState().cards[cardId].previewHTML).toBe('<p>[current]</p>')
    expect(renderBlocksToHTML).toHaveBeenCalledTimes(2)
  })

  it('正文在后台刷新前被撤销/改写时，丢弃过期结果', () => {
    const cardId = 'refresh-stale'
    useCardStore.setState({ cards: { [cardId]: makeCard({ id: cardId, content: '[a]' }) } })
    useCardStore.getState().updateCard(cardId, { content: '[b]' })
    useCardStore.getState().schedulePreviewHTMLRefresh(cardId)
    useCardStore.getState().updateCard(cardId, { content: '[c]' })

    flushIdleCallbacks()
    const card = useCardStore.getState().cards[cardId]
    expect(card.content).toBe('[c]')
    expect(card.previewHTML).toBeUndefined()
    expect(renderBlocksToHTML).not.toHaveBeenCalledWith('[b]')
  })

  it('后台刷新前重新进入编辑时不写入预览', () => {
    const cardId = 'refresh-reenter'
    useCardStore.setState({ cards: { [cardId]: makeCard({ id: cardId, content: '[b]' }) } })
    useCardStore.getState().schedulePreviewHTMLRefresh(cardId)
    useViewStore.setState({ canvasEditingCardId: cardId })

    flushIdleCallbacks()
    expect(useCardStore.getState().cards[cardId].previewHTML).toBeUndefined()
    expect(renderBlocksToHTML).not.toHaveBeenCalled()
  })

  it('重复调度时仅最新一代结果生效', () => {
    const cardId = 'refresh-token'
    useCardStore.setState({ cards: { [cardId]: makeCard({ id: cardId, content: '[b]' }) } })
    useCardStore.getState().schedulePreviewHTMLRefresh(cardId)
    useCardStore.getState().schedulePreviewHTMLRefresh(cardId)
    expect(idleCallbacks).toHaveLength(2)

    flushIdleCallbacks()
    expect(useCardStore.getState().cards[cardId].previewHTML).toBe('<p>[b]</p>')
    expect(renderBlocksToHTML).toHaveBeenCalledTimes(1)
  })

  it('待刷新期间 ensurePreviewHTMLBatch 不固化旧预览', () => {
    const cardId = 'refresh-batch'
    useCardStore.setState({ cards: { [cardId]: makeCard({ id: cardId, content: '[a]' }) } })
    expect(useCardStore.getState().getPreviewHTML(cardId)).toBe('<p>[a]</p>')
    useCardStore.getState().updateCard(cardId, { content: '[b]' })
    useCardStore.getState().schedulePreviewHTMLRefresh(cardId)

    useCardStore.getState().ensurePreviewHTMLBatch([cardId])
    expect(useCardStore.getState().cards[cardId].previewHTML).toBeUndefined()

    flushIdleCallbacks()
    expect(useCardStore.getState().cards[cardId].previewHTML).toBe('<p>[b]</p>')
  })

  it('删除卡片后丢弃待处理的后台刷新', () => {
    const cardId = 'refresh-deleted'
    useCardStore.setState({ cards: { [cardId]: makeCard({ id: cardId, content: '[b]' }) } })
    useCardStore.getState().schedulePreviewHTMLRefresh(cardId)
    useCardStore.getState().deleteCard(cardId)

    expect(() => flushIdleCallbacks()).not.toThrow()
    expect(useCardStore.getState().cards[cardId]).toBeUndefined()
  })
})
