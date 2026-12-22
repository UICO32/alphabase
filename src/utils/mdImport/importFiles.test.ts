// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import type { ElectronAPI } from '../../platform/electronCapabilities'
import type { GlobalCard } from '../../stores/cardStore'
import { importMarkdownFiles, type MarkdownImportSelection } from './importFiles'

const { getState, getActiveSyncEngine, isWorkspaceActive } = vi.hoisted(() => ({
  getState: vi.fn(),
  getActiveSyncEngine: vi.fn(),
  isWorkspaceActive: vi.fn(),
}))

vi.mock('../../stores/cardStore', () => ({ useCardStore: { getState } }))
vi.mock('../../sync/syncEngineRef', () => ({ getActiveSyncEngine }))
vi.mock('../../sync/workspaceGuard', () => ({ isWorkspaceActive }))
vi.mock('./parse', () => ({
  parseMarkdownImport: async (content: string, title: string) => ({ title, content, tags: ['tag'] }),
}))

const workspacePath = 'D:/workspace'
const selection: MarkdownImportSelection = {
  sessionId: 'session',
  skipped: 0,
  files: Array.from({ length: 9 }, (_, index) => ({
    id: String(index),
    relativePath: `folder/${index === 7 ? 0 : index}.md`,
  })),
}

function createAPI() {
  return {
    select: vi.fn(),
    read: vi.fn(async (_sessionId: string, ids: string[]) => selection.files
      .filter(file => ids.includes(file.id))
      .map(file => ({ ...file, content: ['6', '7'].includes(file.id) ? '0' : file.id }))),
    storeImages: vi.fn(),
    archive: vi.fn().mockResolvedValue('media/source.md'),
    close: vi.fn(),
  } satisfies ElectronAPI['markdownImport']
}

beforeEach(() => {
  vi.resetAllMocks()
  isWorkspaceActive.mockReturnValue(true)
  getActiveSyncEngine.mockReturnValue({})
})

it('persists separate batches and counts only saved cards as imported', async () => {
  const api = createAPI()
  const cards: Record<string, GlobalCard> = {}
  const persistImportedCards = vi.fn(async (batch: Record<string, GlobalCard>) => {
    const failed: Record<string, string> = {}
    for (const card of Object.values(batch)) {
      if (card.content === '8') failed[card.id] = '磁盘写入失败'
      else cards[card.id] = card
    }
    return { failed }
  })
  getState.mockReturnValue({ cards, persistImportedCards })

  const result = await importMarkdownFiles(api, selection, workspacePath, vi.fn())

  expect(result).toMatchObject({ total: 9, processed: 9, imported: 7, duplicates: 1, failed: 1 })
  expect(result.issues).toEqual([{ path: 'folder/8.md', message: '磁盘写入失败' }])
  expect(api.read.mock.calls.map(([, ids]) => ids.length)).toEqual([8, 1])
  expect(persistImportedCards.mock.calls.map(([batch]) => Object.keys(batch).length)).toEqual([7, 1])
  expect(Object.values(cards)[0].markdownSource).toMatchObject({
    relativePath: 'folder/0.md',
    archivePath: 'media/source.md',
  })
  expect(Object.values(cards).some(card => card.content === '0' && card.markdownSource?.relativePath === 'folder/6.md'))
    .toBe(true)

  const repeated = await importMarkdownFiles(api, selection, workspacePath, vi.fn())
  expect(repeated).toMatchObject({ imported: 0, duplicates: 8, failed: 1 })
})

it('stops before persisting if the sync engine changes during archiving', async () => {
  const api = createAPI()
  const persistImportedCards = vi.fn()
  getState.mockReturnValue({ cards: {}, persistImportedCards })
  api.archive.mockImplementationOnce(async () => {
    getActiveSyncEngine.mockReturnValue({})
    return 'media/source.md'
  })

  const result = await importMarkdownFiles(api, selection, workspacePath, vi.fn())

  expect(result).toMatchObject({ processed: 0, imported: 0, stopped: '工作区已切换，导入已停止' })
  expect(persistImportedCards).not.toHaveBeenCalled()
  expect(api.read).toHaveBeenCalledTimes(1)
})
