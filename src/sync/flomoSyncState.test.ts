import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteFile, exists, readJSON, rename, writeJSON } from '../utils/workspace/fs'
import { removeLegacyFlomoCredentials, writeFlomoSyncProgress } from './flomoSyncState'

vi.mock('../utils/workspace/fs', () => ({
  deleteFile: vi.fn(),
  exists: vi.fn(),
  readJSON: vi.fn(),
  rename: vi.fn(),
  writeJSON: vi.fn(),
}))

const workspace = '/workspace'
const statePath = `${workspace}/flomo-sync.json`
const progress = { lastSyncTime: '2026-12-22T00:00:00Z', importedCount: 2, importedSlugs: ['a', 'b'] }
const oldState = { ...progress, accessToken: 'legacy-test-token', email: 'test@example.com' }

beforeEach(() => {
  vi.resetAllMocks()
})

describe('flomo sync progress', () => {
  it('removes legacy credentials while preserving import progress', async () => {
    vi.mocked(exists).mockResolvedValue(true)
    vi.mocked(readJSON).mockResolvedValue(oldState)

    await removeLegacyFlomoCredentials(workspace)

    const temporaryPath = vi.mocked(writeJSON).mock.calls[0]?.[0]
    expect(writeJSON).toHaveBeenCalledWith(temporaryPath, progress)
    expect(rename).toHaveBeenCalledWith(temporaryPath, statePath)
  })

  it('leaves clean progress alone on subsequent workspace opens', async () => {
    vi.mocked(exists).mockResolvedValue(true)
    vi.mocked(readJSON).mockResolvedValue(progress)

    await removeLegacyFlomoCredentials(workspace)

    expect(writeJSON).not.toHaveBeenCalled()
  })

  it('excludes credentials from new saves and removes a temporary file on failure', async () => {
    vi.mocked(rename).mockRejectedValue(new Error('locked'))
    vi.mocked(deleteFile).mockResolvedValue(undefined)

    await expect(writeFlomoSyncProgress(workspace, oldState)).rejects.toThrow('locked')

    const temporaryPath = vi.mocked(writeJSON).mock.calls[0]?.[0]
    expect(writeJSON).toHaveBeenCalledWith(temporaryPath, progress)
    expect(deleteFile).toHaveBeenCalledWith(temporaryPath)
  })
})
