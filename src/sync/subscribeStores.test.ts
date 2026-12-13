// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCardStore, type GlobalCard } from '../stores/cardStore'
import { subscribeCardStore } from './subscribeStores'
import { WorkspaceSyncEngine } from './syncEngine'

const card: GlobalCard = { id: 'a', color: 'white', content: '[]', createdAt: 1 }
const engine = new WorkspaceSyncEngine()
const write = vi.spyOn(engine, 'scheduleWriteCard').mockImplementation(() => {})
const remove = vi.spyOn(engine, 'scheduleDeleteCard').mockImplementation(() => {})
const metadata = vi.spyOn(engine, 'scheduleWriteMetadata').mockImplementation(() => {})
let unsubscribe: () => void

beforeEach(() => {
  useCardStore.setState({ cards: { a: card } })
  unsubscribe = subscribeCardStore(engine)
})

afterEach(() => {
  unsubscribe()
  useCardStore.setState({ cards: {} })
  vi.clearAllMocks()
})

it('补齐或清除预览缓存不会重写卡片', () => {
  useCardStore.setState({ cards: { a: { ...card, previewHTML: '<p></p>' } } })
  useCardStore.setState({ cards: { a: card } })
  expect(write).not.toHaveBeenCalled()
  expect(metadata).not.toHaveBeenCalled()
})

it('预览与正文或标题同时变化时仍保存最新数据', () => {
  const updated = { ...card, content: '[{"type":"paragraph"}]', previewHTML: '<p></p>' }
  useCardStore.setState({ cards: { a: updated } })
  useCardStore.setState({ cards: { a: { ...updated, title: '新标题', previewHTML: undefined } } })
  expect(write).toHaveBeenNthCalledWith(1, expect.objectContaining({ content: updated.content }))
  expect(write).toHaveBeenNthCalledWith(2, expect.objectContaining({ title: '新标题' }))
  expect(metadata).not.toHaveBeenCalled()
})

it('同一批次新增和删除卡片时仍分别排盘并刷新元数据', () => {
  useCardStore.setState({ cards: { b: { ...card, id: 'b', previewHTML: '<p></p>' } } })
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  expect(remove).toHaveBeenCalledWith('a')
  expect(metadata).toHaveBeenCalledTimes(1)
})
