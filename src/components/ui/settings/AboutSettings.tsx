import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '../shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../shadcn/select'

function renderChangelogLine(line: string, index: number): ReactNode {
  const trimmed = line.trim()
  if (!trimmed) return <div key={index} className="h-3" />

  const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed)
  if (heading) {
    const level = heading[1].length
    return (
      <div
        key={index}
        className={level === 1
          ? 'mb-3 text-xl font-semibold text-fg-primary'
          : level === 2
            ? 'mb-2 mt-5 text-base font-semibold text-fg-primary'
            : 'mb-1.5 mt-4 text-sm font-semibold text-fg-primary'}
      >
        {heading[2]}
      </div>
    )
  }

  const listItem = /^[-*]\s+(.+)$/.exec(trimmed)
  if (listItem) {
    return (
      <div key={index} className="flex gap-2 py-0.5 text-sm leading-6 text-fg-secondary">
        <span aria-hidden className="text-fg-tertiary">•</span>
        <span>{listItem[1]}</span>
      </div>
    )
  }

  return <p key={index} className="text-sm leading-6 text-fg-secondary">{trimmed}</p>
}

export function AboutSettings() {
  const [version, setVersion] = useState('')
  const [changelog, setChangelog] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const [diagnosticsSource, setDiagnosticsSource] = useState<'recent' | 'incident'>('recent')
  const [diagnosticsFilter, setDiagnosticsFilter] = useState<'stalls' | 'all'>('stalls')
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false)
  const [diagnosticsResult, setDiagnosticsResult] = useState('')
  const appApi = window.electronAPI?.app

  async function handleExportDiagnostics() {
    if (!appApi?.exportDiagnostics || exportingDiagnostics) return
    setExportingDiagnostics(true)
    setDiagnosticsResult('')
    try {
      const result = await appApi.exportDiagnostics(diagnosticsSource, diagnosticsFilter)
      const messages = {
        saved: '诊断 JSON 已保存。',
        cancelled: '已取消导出。',
        missing: diagnosticsSource === 'incident'
          ? '本机暂无上次异常快照。'
          : '最近 5 分钟没有符合当前筛选条件的记录。',
        failed: '导出失败，请重试。',
      }
      setDiagnosticsResult(messages[result])
    } catch {
      setDiagnosticsResult('导出失败，请重试。')
    } finally {
      setExportingDiagnostics(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const appApi = window.electronAPI?.app
    if (!appApi) {
      setLoadFailed(true)
      return
    }

    void Promise.all([appApi.getVersion(), appApi.readChangelog()])
      .then(([nextVersion, nextChangelog]) => {
        if (cancelled) return
        setVersion(nextVersion)
        setChangelog(nextChangelog)
        setLoadFailed(!nextChangelog)
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true)
      })

    return () => { cancelled = true }
  }, [])

  return (
    <div className="space-y-6">
      <section>
        <div className="text-lg font-semibold text-fg-primary">AlphaBase</div>
        <div className="mt-1 text-sm text-fg-secondary">版本 {version || '读取中…'}</div>
      </section>

      {typeof appApi?.exportDiagnostics === 'function' && (
        <section>
          <div className="mb-3 text-sm font-medium text-fg-primary">运行诊断</div>
          <div className="space-y-3 rounded-lg border border-line-default bg-surface-panel-alt px-5 py-4">
            <p className="text-sm text-fg-secondary">诊断文件保存在本机，不含卡片正文，不会自动上传。</p>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={diagnosticsSource} disabled={exportingDiagnostics} onValueChange={value => {
                setDiagnosticsSource(value === 'incident' ? 'incident' : 'recent')
                setDiagnosticsResult('')
              }}>
                <SelectTrigger aria-label="诊断时间范围" className="w-auto min-w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="recent">最近 5 分钟</SelectItem>
                  <SelectItem value="incident">上次异常快照</SelectItem>
                </SelectContent>
              </Select>
              <Select value={diagnosticsFilter} disabled={exportingDiagnostics} onValueChange={value => {
                setDiagnosticsFilter(value === 'all' ? 'all' : 'stalls')
                setDiagnosticsResult('')
              }}>
                <SelectTrigger aria-label="诊断记录类型" className="w-auto min-w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="stalls">仅异常与卡顿</SelectItem>
                  <SelectItem value="all">全部，含性能采样</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="secondary" disabled={exportingDiagnostics} onClick={() => void handleExportDiagnostics()}>
                {exportingDiagnostics ? '正在导出…' : '导出 JSON'}
              </Button>
            </div>
            {diagnosticsSource === 'incident' && (
              <p className="text-sm text-fg-secondary">应用未响应、崩溃或长时间失联时会在本机保留快照，重启后仍可导出。</p>
            )}
            <div role="status" className="empty:sr-only text-sm text-fg-secondary">{diagnosticsResult}</div>
          </div>
        </section>
      )}

      <section>
        <div className="mb-3 text-sm font-medium text-fg-primary">更新日志</div>
        <div className="rounded-lg border border-line-default bg-surface-panel-alt px-5 py-4">
          {changelog
            ? changelog.split(/\r?\n/).map(renderChangelogLine)
            : <div className="text-sm text-fg-tertiary">{loadFailed ? '暂时无法读取更新日志' : '正在读取更新日志…'}</div>}
        </div>
      </section>
    </div>
  )
}
