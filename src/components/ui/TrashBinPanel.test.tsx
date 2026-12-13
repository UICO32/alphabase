// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useCardStore } from '../../stores/cardStore'
import { useBoardStore } from '../../stores/boardStore'
import { embeddingStore } from '../../stores/embeddingStore'
import { useTrashStore } from '../../stores/trashStore'
import { subscribeCardStore, subscribeTrashStore } from '../../sync/subscribeStores'
import { WorkspaceSyncEngine } from '../../sync/syncEngine'
import { setActiveSyncEngine } from '../../sync/syncEngineRef'
import { TrashBinPanel } from './TrashBinPanel'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useCardStore.setState({ cards: {} })
  useBoardStore.setState({ boards: [], activeBoardId: null, isLoaded: false, boardData: {} })
  useTrashStore.setState({ items: [] })
  setActiveSyncEngine(null)
})

it('清空回收站只更新一次各表，仍逐卡调度文件和向量删除', () => {
  const live = { id: 'live', title: '保留', color: 'white' as const, createdAt: 1, content: '[]' }
  const deleted = Array.from({ length: 10 }, (_, i) => ({ ...live, id: 'c' + i, deletedAt: 2 }))
  useCardStore.setState({ cards: Object.fromEntries([live, ...deleted].map(c => [c.id, c])) })
  for (const card of deleted) useTrashStore.getState().addItem({ ...card, cardId: card.id })

  const engine = new WorkspaceSyncEngine()
  const removeCard = vi.spyOn(engine, 'scheduleDeleteCard').mockImplementation(() => {})
  const removeTrash = vi.spyOn(engine, 'scheduleDeleteTrashFile').mockImplementation(() => {})
  const metadata = vi.spyOn(engine, 'scheduleWriteMetadata').mockImplementation(() => {})
  const removeVector = vi.spyOn(embeddingStore.getState(), 'removeVector')
  const trashChanged = vi.fn()
  const stop = [subscribeCardStore(engine), subscribeTrashStore(engine), useTrashStore.subscribe(trashChanged)]
  try {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<TrashBinPanel onClose={vi.fn()} />)
    fireEvent.click(screen.getByText('清空回收站'))

    expect(useCardStore.getState().cards).toEqual({ live })
    expect(useTrashStore.getState().items).toEqual([])
    for (const remove of [removeCard, removeTrash, removeVector]) {
      expect(remove.mock.calls).toEqual(deleted.map(c => [c.id]))
    }
    expect([metadata.mock.calls.length, trashChanged.mock.calls.length]).toEqual([1, 1])
    expect(metadata).toHaveBeenCalledWith(expect.objectContaining({ cardCount: 1 }))
  } finally {
    stop.forEach(unsubscribe => unsubscribe())
  }
})

it('restores a trashed board and drops its trash entry', () => {
  useTrashStore.getState().addItem({
    id: 't1',
    cardId: 'b1',
    title: '画板一',
    content: '',
    color: 'white',
    kind: 'board',
    createdAt: 1,
    updatedAt: 2,
  })
  render(<TrashBinPanel onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /恢复/ }))

  expect(useBoardStore.getState().boards).toEqual([expect.objectContaining({ id: 'b1', name: '画板一' })])
  expect(useTrashStore.getState().items).toEqual([])
})

it('empties the trash by scheduling board snapshot deletion', () => {
  const engine = new WorkspaceSyncEngine()
  const removeBoard = vi.spyOn(engine, 'scheduleDeleteBoard').mockImplementation(() => {})
  const removeTrash = vi.spyOn(engine, 'scheduleDeleteTrashFile').mockImplementation(() => {})
  setActiveSyncEngine(engine)
  useTrashStore.getState().addItem({
    id: 't1',
    cardId: 'b1',
    title: '画板一',
    content: '',
    color: 'white',
    kind: 'board',
    createdAt: 1,
    updatedAt: 2,
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const stop = subscribeTrashStore(engine)
  try {
    render(<TrashBinPanel onClose={vi.fn()} />)
    fireEvent.click(screen.getByText('清空回收站'))

    expect(useTrashStore.getState().items).toEqual([])
    expect(removeBoard).toHaveBeenCalledWith('b1')
    expect(removeTrash).toHaveBeenCalledWith('b1')
  } finally {
    stop()
  }
})
