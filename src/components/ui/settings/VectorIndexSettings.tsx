import { useEffect } from 'react'
import { useEmbeddingStore } from '../../../stores/embeddingStore'
import { Slider } from '../shadcn/slider'
import { Button } from '../shadcn/button'
import { SettingGroup, SettingRow } from './SettingPrimitives'

export function VectorIndexSettings() {
  const {
    indexing,
    initialized,
    progress,
    total,
    indexed,
    cardCount,
    totalCards,
    emptyCount,
    failedCount,
    lastIndexedAt,
    modelAvailable,
    threshold,
    startIndexing,
    retryModelInitialization,
    cancelIndexing,
    setThreshold,
    checkStatus,
    indexError,
  } = useEmbeddingStore()

  useEffect(() => { checkStatus() }, [checkStatus])

  const percent = total > 0 ? Math.round((progress / total) * 100) : 0

  function formatTime(iso: string) {
    return new Date(iso).toLocaleString('zh-CN')
  }

  const coverageDetails = [
    emptyCount > 0 ? `${emptyCount} 张空白卡片` : null,
    failedCount > 0 ? `${failedCount} 张失败` : null,
    lastIndexedAt ? `更新于 ${formatTime(lastIndexedAt)}` : null,
  ].filter(Boolean).join(' · ') || undefined
  const runtimeUnavailable = modelAvailable && !initialized
  const runtimeError = runtimeUnavailable && indexError

  return (
    <SettingGroup title="向量索引">
      <SettingRow
        label={indexed ? `已索引（${cardCount}/${totalCards || cardCount} 张卡片）` : '未索引'}
        description={coverageDetails}
      >
        <span />
      </SettingRow>

      {(indexError === 'partial-index-failure' || indexError === 'incremental-index-failed') && (
        <div className="py-2.5 text-xs text-destructive">
          部分卡片向量化失败。可重试“向量化全部卡片”；失败卡片不会被误报为已索引。
        </div>
      )}

      {runtimeError && (
        <div className="space-y-1 py-2.5 text-xs text-destructive">
          <div>内置向量模型加载失败。请重试；如果仍然失败，请重启或重新安装应用。</div>
          <div className="break-all text-[11px] text-fg-tertiary">{indexError}</div>
        </div>
      )}

      {!modelAvailable && (
        <div className="space-y-3 py-2.5 text-xs text-fg-secondary">
          内置向量模型缺失，请重新安装应用。
        </div>
      )}

      {indexing && (
        <div className="py-2.5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm text-fg-primary">正在索引...</span>
            <span className="text-xs text-fg-secondary">{progress}/{total}（{percent}%）</span>
          </div>
          <div className="w-full h-2 rounded-full overflow-hidden bg-surface-card-active">
            <div className="h-full rounded-full transition-all bg-brand" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}

      <div className="py-2.5 flex gap-2">
        {!indexing ? (
          <Button
            onClick={() => void (runtimeUnavailable ? retryModelInitialization() : startIndexing())}
            disabled={!modelAvailable}
            className="flex-1"
          >
            {runtimeUnavailable ? (runtimeError ? '重试加载模型' : '加载模型并向量化') : '向量化全部卡片'}
          </Button>
        ) : (
          <Button onClick={cancelIndexing} variant="secondary" className="flex-1">
            取消
          </Button>
        )}
      </div>

      <SettingRow label="相似度阈值" description={threshold.toFixed(2)}>
        <div className="w-[120px]">
          <Slider
            value={[threshold]}
            onValueChange={([v]) => setThreshold(v)}
            min={0.5}
            max={0.95}
            step={0.05}
          />
        </div>
      </SettingRow>
    </SettingGroup>
  )
}
