import { Sparkles } from 'lucide-react'

interface CardLibraryRelevanceButtonProps {
  active: boolean
  indexed: boolean
  indexing?: boolean
  progress?: number
  total?: number
  indexError?: string | null
  editingCardId: string | null
  onActivate: () => void
}

function getIndexStatus({
  indexing,
  progress,
  total,
  indexError,
}: Pick<CardLibraryRelevanceButtonProps, 'indexing' | 'progress' | 'total' | 'indexError'>) {
  if (indexing) {
    return total && total > 0
      ? `正在建立卡片索引 ${progress ?? 0}/${total}`
      : '正在建立卡片索引'
  }
  if (indexError === 'model-missing') return '请先在设置中下载向量模型'
  if (indexError === 'model-timeout') return '向量模型加载超时，请在设置中重试'
  if (indexError) return '卡片索引初始化失败，请在设置中重试'
  return '卡片索引尚未建立'
}

export function CardLibraryRelevanceButton({
  active,
  indexed,
  indexing = false,
  progress = 0,
  total = 0,
  indexError = null,
  editingCardId,
  onActivate,
}: CardLibraryRelevanceButtonProps) {
  const disabledReason = active
    ? undefined
    : !editingCardId
      ? '请先选择一张卡片'
      : !indexed
        ? getIndexStatus({ indexing, progress, total, indexError })
        : undefined

  return (
    <button
      type="button"
      className="shrink-0 whitespace-nowrap"
      aria-pressed={active}
      aria-label={disabledReason ? `相关性：${disabledReason}` : '按当前卡片的相关性排序'}
      disabled={Boolean(disabledReason)}
      title={disabledReason ?? (active ? '已按当前卡片的相关性排序' : '按当前卡片的相关性排序')}
      onClick={() => onActivate()}
    >
      <Sparkles size={12} aria-hidden="true" />
      相关性
    </button>
  )
}
