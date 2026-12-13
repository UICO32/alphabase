import { FolderOpen } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ConflictDiffItem } from '../../utils/workspace/types'
import { getBackupCapabilities } from '../../platform/electronCapabilities'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './shadcn/dialog'

export interface BackupSummary {
  timestamp: string
  createdAt: number
  cardCount: number
  boardCount: number
}

export interface ConflictData {
  /** 元数据记录的数量；没有记录时由调用方填入其他参照。 */
  expectedCards: number
  actualCards: number
  expectedBoards: number
  actualBoards: number
  /** 元数据记录时间。 */
  metadataTime?: number
  /** 磁盘文件最近修改时间。 */
  modifiedAt?: number | null
  diffItems: ConflictDiffItem[]
  latestBackup?: BackupSummary | null
}

interface WorkspaceConflictDialogProps {
  conflict?: ConflictData | null
  latestBackup?: BackupSummary | null
  onChoice: (choice: 'backup' | 'continue' | 'cancel', snapshot?: BackupSummary) => void
  onRepair?: () => void | Promise<void>
  onPick?: () => void
  workspacePath?: string | null
  loadError?: string | null
  mode?: 'startup' | 'settings'
  busy?: boolean
  checkingBackup?: boolean
}

type Choice = 'repair' | 'disk' | 'backup'

interface Version {
  cardCount: number
  boardCount: number
  time?: number | null
}

/** 按“今天下午3点 / 上周三下午3点”的口径描述时间，避免用户自己换算日期。 */
export function formatVersionTime(value?: number | null, now = new Date()) {
  if (!value || !Number.isFinite(value)) return '时间未知'
  const date = new Date(value)
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000
  const ago = day(now) - day(date)
  const weekDay = (now.getDay() + 6) % 7
  const weekday = '日一二三四五六'[date.getDay()]
  const prefix = ago === 0 ? '今天' : ago === 1 ? '昨天'
    : ago > 0 && ago <= weekDay ? '周' + weekday
    : ago > weekDay && ago <= weekDay + 7 ? '上周' + weekday
    : (date.getFullYear() === now.getFullYear() ? '' : date.getFullYear() + '年') + (date.getMonth() + 1) + '月' + date.getDate() + '日'
  const hours = date.getHours()
  const period = hours < 6 ? '凌晨' : hours < 12 ? '上午' : hours === 12 ? '中午' : hours < 18 ? '下午' : '晚上'
  return prefix + period + (hours % 12 || 12) + '点' + (date.getMinutes() ? String(date.getMinutes()).padStart(2, '0') + '分' : '')
}

function FileCount({ count, baseline, unit }: { count: number; baseline?: number; unit: string }) {
  const delta = baseline === undefined ? 0 : count - baseline
  return (
    <span className="whitespace-nowrap">
      {count} {unit}
      {delta !== 0 && (
        <span className={delta > 0 ? 'ml-1 text-green-600 dark:text-green-400' : 'ml-1 text-fg-danger'}>
          {delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`}
        </span>
      )}
    </span>
  )
}

export function WorkspaceConflictDialog({
  conflict, latestBackup, onChoice, onRepair, onPick, mode = 'startup', busy = false,
  checkingBackup = false, workspacePath, loadError,
}: WorkspaceConflictDialogProps) {
  const [action, setAction] = useState<Choice | null>(null)
  const [pending, setPending] = useState(false)
  const [files, setFiles] = useState<WorkspaceCurrentSummary | null>(null)
  const [inspecting, setInspecting] = useState(false)
  const [recovery, setRecovery] = useState<BackupSummary | null>()
  const safe = useRef<HTMLButtonElement>(null)
  const settings = mode === 'settings'
  const failed = !!loadError

  // 加载失败时调用方拿不到磁盘摘要，这里直接读一次；它同时提供元数据记录时间。
  useEffect(() => {
    setFiles(null)
    if (!workspacePath) {
      setRecovery(null)
      return
    }
    const api = getBackupCapabilities()
    if (!api.ok) {
      setRecovery(null)
      return
    }
    let live = true
    if (api.value.inspectCurrent) {
      setInspecting(true)
      void api.value.inspectCurrent(workspacePath)
        .then(data => { if (live) setFiles(data) })
        .catch(() => {})
        .finally(() => { if (live) setInspecting(false) })
    }
    if (failed) {
      void api.value.listRecent(workspacePath)
        .then(list => { if (live) setRecovery(list[0] ?? null) })
        .catch(() => { if (live) setRecovery(null) })
    }
    return () => { live = false }
  }, [failed, workspacePath])

  const disk: Version | null = files
    ? { cardCount: files.cardCount, boardCount: files.boardCount, time: files.modifiedAt }
    : conflict
      ? {
        cardCount: conflict.actualCards,
        boardCount: conflict.actualBoards,
        time: conflict.modifiedAt,
      }
      : null
  const metadata: Version | null = files?.metadata
    ? { cardCount: files.metadata.cardCount, boardCount: files.metadata.boardCount, time: files.metadata.lastModified }
    : conflict?.metadataTime
      ? { cardCount: conflict.expectedCards, boardCount: conflict.expectedBoards, time: conflict.metadataTime }
      : null
  const backup = failed ? recovery : latestBackup ?? conflict?.latestBackup ?? null
  // 差额统一对照元数据记录；没有记录时对照备份。两者都没有就不显示差额。
  const baseline = metadata ?? backup
  const checking = failed ? recovery === undefined : checkingBackup
  const consistent = !!metadata && !!disk
    && metadata.cardCount === disk.cardCount && metadata.boardCount === disk.boardCount

  const rows: Array<{ choice: Choice; title: string; version: Version | null; description: string }> = []
  if (onRepair) {
    rows.push({
      choice: 'repair',
      title: metadata ? '用元数据记录' : '修复工作区',
      version: metadata,
      description: metadata ? '保留可读文件，补回缺失和损坏的文件。' : '从备份和临时文件补回缺失或损坏的文件。',
    })
  }
  if (disk) {
    rows.push({
      choice: 'disk',
      title: '当前磁盘文件',
      version: disk,
      description: '直接使用磁盘上的文件，不补回缺失。',
    })
  }
  if (backup) {
    rows.push({
      choice: 'backup',
      title: '最近备份',
      version: { cardCount: backup.cardCount, boardCount: backup.boardCount, time: backup.createdAt },
      description: '用备份替换当前文件，备份之后的改动会丢失。',
    })
  }

  const chosen: Version | null = action === 'repair'
    ? metadata
    : action === 'backup'
      ? backup ? { cardCount: backup.cardCount, boardCount: backup.boardCount, time: backup.createdAt } : null
      : disk
  const confirmLabel = action === 'repair' ? '确认修复工作区' : action === 'backup' ? '确认恢复备份' : '确认使用当前文件'
  const title = action ? confirmLabel : '修复工作区'
  const consequence = action === 'repair'
    ? '保留磁盘上可读的文件，从最近备份补回缺失和损坏的文件；已删除的文件也可能被找回。'
    : action === 'backup'
      ? '用备份替换当前工作区，备份之后的编辑将被撤回。'
      : '按磁盘现状使用，缺失的文件不会补回。'
  const disabled = busy || pending
  const back = () => {
    if (action) setAction(null)
    else if (settings) onChoice('cancel')
    else onPick?.()
  }
  useLayoutEffect(() => { safe.current?.focus() }, [action])
  const choose = async () => {
    if (!action || disabled) return
    setPending(true)
    try {
      if (action === 'repair') await onRepair?.()
      else if (action === 'backup' && backup) await onChoice('backup', backup)
      else await onChoice('continue')
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open>
      <DialogContent size="lg" showCloseButton={false}
        className="flex max-h-[calc(100vh-2rem)] flex-col gap-0 overflow-y-auto p-0 glass-panel"
        onOpenAutoFocus={event => { event.preventDefault(); safe.current?.focus() }}
        onEscapeKeyDown={event => {
          event.preventDefault()
          if (disabled) return
          if (action) setAction(null)
          else if (settings) onChoice('cancel')
        }}
        onMouseDownCapture={event => { if (action && event.detail > 1) event.preventDefault() }}
        onInteractOutside={event => event.preventDefault()}>
        <div className="border-b border-line-default px-6 py-4">
          <DialogTitle className="text-base font-semibold text-fg-primary">{title}</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-fg-secondary">
            {action
              ? '请核对所选版本。'
              : failed ? '工作区无法完整加载。请选择要保留的文件版本，或换一个工作区。'
                : consistent ? '记录和磁盘文件数量一致，内容仍可能不同。' : '记录和磁盘文件不一致，请选择一个版本继续。'}
          </DialogDescription>
        </div>
        <div className="grid px-6 py-5">
          <div className="col-start-1 row-start-1 space-y-3" style={{ visibility: action ? 'hidden' : undefined }}>
            {rows.map((row, index) => (
              <button key={row.choice} type="button" disabled={disabled} onClick={() => setAction(row.choice)}
                className="flex w-full items-center gap-3 rounded-xl border border-line-default p-4 text-left hover:border-line-focus hover:bg-surface-card disabled:opacity-60">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line-default text-xs font-semibold text-fg-secondary">
                  {index + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-sm font-semibold text-fg-primary">{row.title}</strong>
                    {!!row.version?.time && (
                      <span className="text-xs text-fg-secondary" title={new Date(row.version.time).toLocaleString('zh-CN')}>
                        {formatVersionTime(row.version.time)}
                      </span>
                    )}
                  </span>
                  {row.version && (
                    <span className="flex flex-wrap gap-x-4 text-sm text-fg-primary">
                      <FileCount count={row.version.cardCount}
                        baseline={row.choice === 'repair' ? undefined : baseline?.cardCount} unit="张卡片" />
                      <FileCount count={row.version.boardCount}
                        baseline={row.choice === 'repair' ? undefined : baseline?.boardCount} unit="个画板" />
                    </span>
                  )}
                  <span className="text-xs text-fg-secondary">{row.description}</span>
                </span>
              </button>
            ))}
            {inspecting && rows.length === 0 && <p role="status" className="text-sm text-fg-secondary">正在检查文件…</p>}
            {checking && <p role="status" className="text-sm text-fg-secondary">正在检查备份…</p>}
            {loadError && <details className="break-words text-xs text-fg-secondary"><summary className="cursor-pointer">查看错误详情</summary>{loadError}</details>}
          </div>
          {action && <div className="col-start-1 row-start-1 self-center space-y-3 text-sm text-fg-primary">
            <p className="font-semibold">{rows.find(row => row.choice === action)?.title ?? ''}{chosen?.time ? ` · ${formatVersionTime(chosen.time)}` : ''}</p>
            {chosen && <p>{chosen.cardCount} 张卡片 · {chosen.boardCount} 个画板</p>}
            <p>{consequence}</p>
          </div>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line-default px-6 py-4">
          <button type="button" ref={safe} onClick={back} disabled={disabled}
            className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm text-fg-secondary hover:bg-surface-card">
            {action ? '返回' : settings ? '取消' : <><FolderOpen size={16} />选择工作区</>}
          </button>
          {action && <button type="button" onClick={() => void choose()} disabled={disabled}
            className={`rounded-lg border px-4 py-2 text-sm ${action === 'backup' ? 'border-line-danger text-fg-danger' : 'border-line-focus text-brand'}`}>
            {disabled ? '处理中…' : confirmLabel}
          </button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
