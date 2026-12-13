import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useBoardStore } from '../stores/boardStore'
import { subscribeBoardStore } from './subscribeStores'
import { WorkspaceSyncEngine } from './syncEngine'

const engine = new WorkspaceSyncEngine()
const manifest = vi.spyOn(engine, 'scheduleWriteManifest').mockImplementation(() => {})
const metadata = vi.spyOn(engine, 'scheduleWriteMetadata').mockImplementation(() => {})
let unsubscribe: () => void

beforeEach(() => {
  useBoardStore.setState({
    boards: [{ id: 'a', name: 'A', createdAt: 1, updatedAt: 1 }],
    activeBoardId: 'a',
    isLoaded: true,
    boardData: {},
  })
  unsubscribe = subscribeBoardStore(engine)
  vi.clearAllMocks()
})

afterEach(() => {
  unsubscribe()
  useBoardStore.setState({ boards: [], activeBoardId: null, isLoaded: false, boardData: {} })
})

it('refreshes the manifest and metadata when a board is removed without deleting its snapshot', () => {
  useBoardStore.getState().deleteBoard('a')

  expect(manifest).toHaveBeenCalledWith({ boards: [] })
  expect(metadata).toHaveBeenCalledTimes(1)
})
