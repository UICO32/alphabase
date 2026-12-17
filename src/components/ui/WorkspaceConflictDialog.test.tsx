// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceConflictDialog, formatVersionTime, type BackupSummary, type ConflictData } from './WorkspaceConflictDialog'

afterEach(cleanup)

const DAY = 86_400_000
const now = Date.now()
const backup: BackupSummary = { timestamp: 'backup-1', createdAt: now - 7 * DAY, cardCount: 4, boardCount: 3 }
const conflict: ConflictData = {
  expectedCards: 5,
  actualCards: 6,
  expectedBoards: 3,
  actualBoards: 4,
  metadataTime: now,
  modifiedAt: now,
  diffItems: [],
}

function row(name: RegExp) {
  return screen.getByRole('button', { name })
}

describe('WorkspaceConflictDialog', () => {
  it('shows the newer record and disk without a redundant older backup', () => {
    render(<WorkspaceConflictDialog mode="settings" conflict={conflict} latestBackup={backup} onChoice={vi.fn()} onRepair={vi.fn()} />)

    const dialog = screen.getByRole('dialog', { name: '修复工作区' })
    expect(within(dialog).getByText('1')).toBeTruthy()
    expect(within(dialog).getByText('2')).toBeTruthy()
    expect(within(dialog).queryByText('最近备份')).toBeNull()
    expect(within(dialog).queryByText(/推荐/)).toBeNull()

    expect(row(/按记录修复/).textContent).toContain('5 张卡片')
    expect(row(/按记录修复/).textContent).toContain('今天')
    expect(row(/当前磁盘文件/).textContent).toContain('6 张卡片')
    expect(within(row(/当前磁盘文件/)).getAllByText('+1')).toHaveLength(2)
  })

  it('shows only disk and backup when the backup is at least as recent as the record', () => {
    render(<WorkspaceConflictDialog mode="settings" conflict={{ ...conflict, metadataTime: backup.createdAt }}
      latestBackup={backup} onChoice={vi.fn()} onRepair={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /按记录修复/ })).toBeNull()
    expect(row(/最近备份/).textContent).toContain('4 张卡片')
    expect(row(/最近备份/).textContent).toContain('上周')
    expect(within(row(/最近备份/)).getByText('−1')).toBeTruthy()
  })

  it('confirms repair before running it', () => {
    const onRepair = vi.fn()
    const onChoice = vi.fn()
    render(<WorkspaceConflictDialog mode="settings" conflict={conflict} latestBackup={backup} onChoice={onChoice} onRepair={onRepair} />)

    fireEvent.click(row(/按记录修复/))
    expect(screen.getByRole('dialog', { name: '确认修复工作区' })).toBeTruthy()
    expect(onRepair).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '确认修复工作区' }))
    expect(onRepair.mock.calls).toEqual([[]])
    expect(onChoice).not.toHaveBeenCalled()
  })

  it('confirms the backup with its snapshot and tracks busy state', () => {
    const onChoice = vi.fn()
    const { rerender } = render(<WorkspaceConflictDialog mode="settings" conflict={conflict} latestBackup={backup} onChoice={onChoice} />)

    rerender(<WorkspaceConflictDialog mode="settings" conflict={conflict} latestBackup={backup} onChoice={onChoice} busy />)
    expect(row(/最近备份/).hasAttribute('disabled')).toBe(true)
    rerender(<WorkspaceConflictDialog mode="settings" conflict={conflict} latestBackup={backup} onChoice={onChoice} />)

    fireEvent.click(row(/最近备份/))
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(screen.getByRole('dialog', { name: '修复工作区' })).toBeTruthy()
    expect(onChoice).not.toHaveBeenCalled()

    fireEvent.click(row(/最近备份/))
    fireEvent.click(screen.getByRole('button', { name: '确认恢复备份' }))
    expect(onChoice.mock.calls).toEqual([['backup', backup]])
  })

  it('confirms using the current files', () => {
    const onChoice = vi.fn()
    render(<WorkspaceConflictDialog conflict={conflict} onChoice={onChoice} />)

    fireEvent.click(row(/当前磁盘文件/))
    fireEvent.click(screen.getByRole('button', { name: '确认使用当前文件' }))
    expect(onChoice.mock.calls).toEqual([['continue']])
  })

  it('opens on load failure with the error detail and a workspace switch', () => {
    const onPick = vi.fn()
    render(<WorkspaceConflictDialog loadError="读取 cards/a.json 失败" onPick={onPick} onChoice={vi.fn()} onRepair={vi.fn()} />)

    const dialog = screen.getByRole('dialog', { name: '修复工作区' })
    expect(within(dialog).getByText('部分文件无法读取，请选择恢复方式。')).toBeTruthy()
    expect(within(dialog).getByText(/读取 cards\/a\.json 失败/)).toBeTruthy()
    expect(within(dialog).getByText('1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '选择工作区' }))
    expect(onPick).toHaveBeenCalledTimes(1)
  })
})

describe('formatVersionTime', () => {
  const reference = new Date(2026, 11, 13, 21, 0)

  it('names today, last week and older dates without ISO strings', () => {
    expect(formatVersionTime(new Date(2026, 11, 13, 15, 0).getTime(), reference)).toBe('今天下午3点')
    expect(formatVersionTime(new Date(2026, 11, 2, 15, 20).getTime(), reference)).toBe('上周三下午3点20分')
    expect(formatVersionTime(new Date(2026, 10, 4, 9, 0).getTime(), reference)).toBe('11月4日上午9点')
    expect(formatVersionTime(null, reference)).toBe('时间未知')
  })
})
