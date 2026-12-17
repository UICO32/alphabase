// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { getBackupCapabilities } from '../../../platform/electronCapabilities'
import { flushActiveSyncEngine, stopActiveSyncEngine } from '../../../sync/syncEngineRef'
import { cleanupSubscriptions } from '../../../sync/subscriptionManager'
import { readdir } from '../../../utils/workspace/fs'
import { emit } from '../../../stores/eventBus'
import { ExportSettings } from './ExportSettings'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../../platform/electronCapabilities', () => ({ getBackupCapabilities: vi.fn() }))
vi.mock('../../../sync/syncEngineRef', () => ({
  flushActiveSyncEngine: vi.fn().mockResolvedValue(undefined),
  stopActiveSyncEngine: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('../../../sync/subscriptionManager', () => ({ cleanupSubscriptions: vi.fn() }))
vi.mock('../../../utils/workspace/fs', () => ({ readdir: vi.fn() }))
vi.mock('../../../stores/eventBus', () => ({
  emit: vi.fn(),
  on: vi.fn((_event: string, listener: () => void) => {
    queueMicrotask(listener)
    return vi.fn()
  }),
}))

const summary: BackupSummary = {
  path: 'D:/backup/1700000000000',
  timestamp: '1700000000000',
  createdAt: 1_700_000_000_000,
  cardCount: 3,
  boardCount: 2,
  trashCount: 1,
  mediaCount: 4,
  format: 'current',
  warnings: [],
}

function backupAPI() {
  return {
    selectExternal: vi.fn().mockResolvedValue({ success: true, summary, path: summary.path }),
    createAutomatic: vi.fn(),
    listRecent: vi.fn().mockResolvedValue([summary]),
    inspectResidue: vi.fn().mockResolvedValue([]),
    exportCurrent: vi.fn().mockResolvedValue({ success: true, path: 'C:/Downloads/Abase Backups/export-1', summary }),
    exportRecent: vi.fn().mockResolvedValue({ success: true, path: 'C:/Downloads/Abase Backups/export-2', summary }),
    restoreExternal: vi.fn(),
    restoreRecent: vi.fn(),
    openExportDirectory: vi.fn().mockResolvedValue(undefined),
  }
}

describe('ExportSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.setItem('hepta-last-workspace-path', 'D:/workspace')
    vi.mocked(readdir).mockImplementation(async path => {
      if (path.endsWith('/cards')) return ['card.json', 'readme.txt']
      if (path.endsWith('/boards')) return ['_manifest.json', 'first.json', 'second.json', 'third.json', 'fourth.json']
      return []
    })
  })

  afterEach(() => cleanup())

  it('lists recent backups newest-first with counts and format status', async () => {
    const api = backupAPI()
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })

    render(createElement(ExportSettings))

    expect(await screen.findByText('3 张卡片 · 2 个画板 · 1 项回收站 · 4 个媒体文件')).toBeTruthy()
    expect(screen.getByText('当前格式')).toBeTruthy()
    expect(api.listRecent).toHaveBeenCalledWith('D:/workspace')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the repair dialog only after the user requests a workspace check', async () => {
    const api = { ...backupAPI(), repair: vi.fn() }
    api.listRecent.mockResolvedValue([
      summary,
      { ...summary, timestamp: '1600000000000', createdAt: 1_600_000_000_000, cardCount: 8 },
    ])
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    render(createElement(ExportSettings))

    await screen.findAllByText('当前格式')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '检查并修复工作区' }))

    const dialog = within(await screen.findByRole('dialog', { name: '修复工作区' }))
    const currentRow = dialog.getByRole('button', { name: /当前磁盘文件/ })
    const backupRow = dialog.getByRole('button', { name: /最近备份/ })
    expect(currentRow.textContent).toContain('1 张卡片')
    expect(currentRow.textContent).toContain('4 个画板')
    expect(backupRow.textContent).toContain('3 张卡片')
    expect(backupRow.textContent).toContain('2 个画板')
    expect(dialog.queryByText('8 张卡片')).toBeNull()

    fireEvent.click(dialog.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('flushes the current workspace and invokes repair only after confirmation', async () => {
    const repair = vi.fn().mockResolvedValue({ success: true, message: '已补回 1 个文件' })
    const api = { ...backupAPI(), repair }
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    render(createElement(ExportSettings))

    fireEvent.click(await screen.findByRole('button', { name: '检查并修复工作区' }))
    fireEvent.click(await screen.findByRole('button', { name: /当前磁盘文件/ }))
    expect(screen.getByRole('heading', { name: '确认修复工作区' })).toBeTruthy()
    expect(repair).not.toHaveBeenCalled()
    expect(flushActiveSyncEngine).not.toHaveBeenCalled()
    expect(stopActiveSyncEngine).not.toHaveBeenCalled()
    expect(cleanupSubscriptions).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(screen.getByRole('heading', { name: '修复工作区' })).toBeTruthy()
    expect(repair).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /当前磁盘文件/ }))
    fireEvent.click(screen.getByRole('button', { name: '确认修复工作区' }))
    await waitFor(() => expect(repair).toHaveBeenCalledWith('D:/workspace'))
    expect(vi.mocked(emit)).toHaveBeenCalledWith('reinit-workspace', expect.objectContaining({ skipValidation: true }))
    expect(flushActiveSyncEngine).toHaveBeenCalledWith(true)
    expect(vi.mocked(stopActiveSyncEngine).mock.invocationCallOrder[0]).toBeLessThan(repair.mock.invocationCallOrder[0])
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已补回 1 个文件'))
  })

  it('restores the latest backup from the repair dialog only after confirmation', async () => {
    const api = { ...backupAPI(), repair: vi.fn() }
    api.restoreRecent.mockResolvedValue({ success: true })
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    render(createElement(ExportSettings))

    fireEvent.click(await screen.findByRole('button', { name: '检查并修复工作区' }))
    fireEvent.click(await screen.findByRole('button', { name: /最近备份/ }))
    expect(screen.getByRole('heading', { name: '确认恢复备份' })).toBeTruthy()
    expect(api.restoreRecent).not.toHaveBeenCalled()
    expect(stopActiveSyncEngine).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '确认恢复备份' }))
    await waitFor(() => expect(api.restoreRecent).toHaveBeenCalledWith('D:/workspace', summary.timestamp))
    expect(vi.mocked(stopActiveSyncEngine).mock.invocationCallOrder[0])
      .toBeLessThan(api.restoreRecent.mock.invocationCallOrder[0])
    expect(api.repair).not.toHaveBeenCalled()
  })

  it('exports the current workspace to the fixed capability and offers to open the reported path', async () => {
    const api = { ...backupAPI(), repair: vi.fn() }
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    render(createElement(ExportSettings))

    fireEvent.click(screen.getByRole('button', { name: '导出完整备份' }))

    await waitFor(() => expect(api.exportCurrent).toHaveBeenCalledWith('D:/workspace'))
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('C:/Downloads/Abase Backups/export-1'))
    fireEvent.click(screen.getByRole('button', { name: '打开目录' }))
    await waitFor(() => expect(api.openExportDirectory).toHaveBeenCalledWith('C:/Downloads/Abase Backups/export-1'))
  })

  it('selects a directory backup and shows its validation summary before restore', async () => {
    const api = { ...backupAPI(), repair: vi.fn() }
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    render(createElement(ExportSettings))

    fireEvent.click(screen.getByRole('button', { name: '选择备份文件夹' }))

    expect(await screen.findByText('确认替换当前工作区')).toBeTruthy()
    expect(screen.getByRole('button', { name: '创建安全备份并恢复' })).toBeTruthy()
    expect(api.selectExternal).toHaveBeenCalledTimes(1)
    expect(api.repair).not.toHaveBeenCalled()
    expect(api.restoreExternal).not.toHaveBeenCalled()
  })

  it('still asks for confirmation before restoring a backup from history', async () => {
    const api = { ...backupAPI(), repair: vi.fn() }
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      render(createElement(ExportSettings))

      fireEvent.click(await screen.findByRole('button', { name: '恢复' }))

      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('替换当前工作区'))
      expect(api.restoreRecent).not.toHaveBeenCalled()
      expect(stopActiveSyncEngine).not.toHaveBeenCalled()
    } finally {
      confirm.mockRestore()
    }
  })

  it('includes the intended default destination in export failures', async () => {
    const api = backupAPI()
    api.exportCurrent.mockResolvedValue({
      success: false,
      stage: 'export',
      path: 'C:/Downloads/Abase Backups',
      error: 'disk full',
    })
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    render(createElement(ExportSettings))

    fireEvent.click(screen.getByRole('button', { name: '导出完整备份' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('C:/Downloads/Abase Backups')))
  })

  it('stops active workspace writers before replacing files', async () => {
    const api = backupAPI()
    api.restoreExternal.mockResolvedValue({
      success: false,
      stage: 'replacement',
      error: 'EBUSY',
      safetyBackupPath: 'D:/workspace/.backups/safety',
    })
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    render(createElement(ExportSettings))

    fireEvent.click(screen.getByRole('button', { name: '选择备份文件夹' }))
    fireEvent.click(await screen.findByRole('button', { name: '创建安全备份并恢复' }))

    await waitFor(() => expect(api.restoreExternal).toHaveBeenCalled())
    expect(vi.mocked(flushActiveSyncEngine).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(stopActiveSyncEngine).mock.invocationCallOrder[0])
    expect(vi.mocked(stopActiveSyncEngine).mock.invocationCallOrder[0])
      .toBeLessThan(api.restoreExternal.mock.invocationCallOrder[0])
    expect(cleanupSubscriptions).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('EBUSY'))
  })

  it('reports rejected backup IPC operations instead of failing silently', async () => {
    const api = backupAPI()
    api.exportCurrent.mockRejectedValue(new Error('IPC unavailable'))
    vi.mocked(getBackupCapabilities).mockReturnValue({ ok: true, value: api })
    render(createElement(ExportSettings))

    fireEvent.click(screen.getByRole('button', { name: '导出完整备份' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('IPC unavailable'))
  })
})
