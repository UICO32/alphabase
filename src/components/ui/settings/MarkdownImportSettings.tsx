import { useEffect, useRef, useState } from 'react'
import { FileUp, FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import type { ElectronAPI } from '../../../platform/electronCapabilities'
import { useWorkspaceStore } from '../../../stores/workspaceStore'
import { getActiveSyncEngine } from '../../../sync/syncEngineRef'
import { isWorkspaceActive } from '../../../sync/workspaceGuard'
import { importMarkdownFiles, type MarkdownImportSelection, type MarkdownImportSummary } from '../../../utils/mdImport/importFiles'
import { Button } from '../shadcn/button'
import { SettingGroup } from './SettingPrimitives'

interface PendingImport {
  api: ElectronAPI['markdownImport']
  selection: MarkdownImportSelection
  workspacePath: string
  engine: ReturnType<typeof getActiveSyncEngine>
}

function closeSelection({ api, selection }: PendingImport) {
  void api.close(selection.sessionId).catch(() => {})
}

export function MarkdownImportSettings({ disabled, onImportingChange }: {
  disabled: boolean
  onImportingChange: (importing: boolean) => void
}) {
  const workspacePath = useWorkspaceStore(state => state.currentWorkspace?.path)
  const [pending, setPending] = useState<PendingImport | null>(null)
  const [busy, setBusy] = useState<'files' | 'folder' | 'import' | null>(null)
  const [summary, setSummary] = useState<MarkdownImportSummary | null>(null)
  const pendingRef = useRef<PendingImport | null>(null)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (pendingRef.current) closeSelection(pendingRef.current)
      pendingRef.current = null
    }
  }, [])

  function setSelection(next: PendingImport | null) {
    if (pendingRef.current) closeSelection(pendingRef.current)
    pendingRef.current = next
    setPending(next)
  }

  async function handleSelect(mode: 'files' | 'folder') {
    const api = window.electronAPI?.markdownImport
    if (!api || !workspacePath || !isWorkspaceActive(workspacePath)) {
      toast.error('请先打开工作区')
      return
    }
    const engine = getActiveSyncEngine()
    setBusy(mode)
    try {
      const selection = await api.select(mode)
      if (!selection) return
      const next = { api, selection, workspacePath, engine }
      if (!mounted.current || engine !== getActiveSyncEngine() || !isWorkspaceActive(workspacePath)) {
        closeSelection(next)
        if (mounted.current) toast.error('工作区已切换，请重新选择 Markdown 文件')
        return
      }
      if (selection.files.length === 0) {
        closeSelection(next)
        toast.info('未找到可导入的 Markdown 文件')
        return
      }
      setSummary(null)
      setSelection(next)
    } catch (error) {
      if (mounted.current) toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      if (mounted.current) setBusy(null)
    }
  }

  async function handleConfirm() {
    const current = pendingRef.current
    if (!current) return
    pendingRef.current = null
    setPending(null)
    setBusy('import')
    onImportingChange(true)
    try {
      if (current.engine !== getActiveSyncEngine() || !isWorkspaceActive(current.workspacePath)) {
        throw new Error('工作区已切换，请重新选择 Markdown 文件')
      }
      const result = await importMarkdownFiles(current.api, current.selection, current.workspacePath, progress => {
        if (mounted.current) setSummary(progress)
      })
      const message = `已导入 ${result.imported} 张卡片，重复 ${result.duplicates} 篇，失败 ${result.failed} 篇`
      if (result.stopped || result.failed || result.imageWarnings) {
        toast.warning(result.stopped ? `${message}。${result.stopped}` : message)
      } else {
        toast.success(message)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      closeSelection(current)
      if (mounted.current) setBusy(null)
      onImportingChange(false)
    }
  }

  const available = !!window.electronAPI?.markdownImport && !!workspacePath

  return (
    <SettingGroup title="导入 Markdown">
      <div className="space-y-3 py-2.5">
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" disabled={disabled || !!busy || !available}
            onClick={() => void handleSelect('files')}>
            <FileUp size={18} /> {busy === 'files' ? '正在读取…' : '选择 Markdown 文件'}
          </Button>
          <Button variant="secondary" className="flex-1" disabled={disabled || !!busy || !available}
            onClick={() => void handleSelect('folder')}>
            <FolderOpen size={18} /> {busy === 'folder' ? '正在扫描…' : '选择文件夹'}
          </Button>
        </div>
        <p className="text-xs text-fg-tertiary">每篇文档生成一张资料库卡片，并保留 Markdown 原文。文件夹会扫描子目录。</p>
        {pending && (
          <div className="space-y-2 rounded-md border border-line-default p-3">
            <p className="text-sm text-fg-primary">待导入 {pending.selection.files.length} 篇文档</p>
            <ul className="space-y-1 text-xs text-fg-secondary">
              {pending.selection.files.slice(0, 5).map(file => (
                <li key={file.id} className="break-all">{file.relativePath}</li>
              ))}
            </ul>
            {pending.selection.files.length > 5 && (
              <p className="text-xs text-fg-tertiary">另有 {pending.selection.files.length - 5} 篇</p>
            )}
            {pending.selection.skipped > 0 && (
              <p className="text-xs text-warning">扫描时跳过 {pending.selection.skipped} 项</p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSelection(null)} disabled={!!busy}>取消</Button>
              <Button size="sm" disabled={disabled || !!busy} onClick={() => void handleConfirm()}>确认导入</Button>
            </div>
          </div>
        )}
        {summary && (
          <div className="space-y-2 rounded-md border border-line-default p-3 text-xs text-fg-secondary" aria-live="polite">
            {busy === 'import' && <p>正在导入 {summary.processed} / {summary.total}</p>}
            <p>已导入 {summary.imported} 张卡片，重复 {summary.duplicates} 篇，失败 {summary.failed} 篇</p>
            {summary.imageWarnings > 0 && <p className="text-warning">{summary.imageWarnings} 张图片未能导入</p>}
            {summary.stopped && <p className="text-warning">{summary.stopped}</p>}
            {summary.issues.length > 0 && busy !== 'import' && (
              <details>
                <summary className="cursor-pointer">查看详情</summary>
                <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto break-all">
                  {summary.issues.map((issue, index) => <li key={index}>{issue.path} · {issue.message}</li>)}
                </ul>
                {summary.failed + summary.imageWarnings > summary.issues.length && (
                  <p className="mt-2 text-fg-tertiary">显示前 {summary.issues.length} 项</p>
                )}
              </details>
            )}
          </div>
        )}
      </div>
    </SettingGroup>
  )
}
