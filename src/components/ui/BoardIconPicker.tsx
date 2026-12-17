import { useMemo, useState } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'
import { BOARD_ICONS, resolveBoardIcon } from './boardIcons'

interface BoardIconPickerProps {
  boardName: string
  value?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (icon: string | undefined) => void
}

export function BoardIconPicker({ boardName, value, open, onOpenChange, onSelect }: BoardIconPickerProps) {
  const [query, setQuery] = useState('')
  const currentIcon = resolveBoardIcon(value)

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return BOARD_ICONS
    return BOARD_ICONS.filter((def) =>
      `${def.name} ${def.label} ${def.keywords}`.toLowerCase().includes(keyword),
    )
  }, [query])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="flex max-h-[min(620px,calc(100vh-2rem))] flex-col gap-3">
        <DialogTitle className="text-base">更换画板图标 · {boardName}</DialogTitle>
        <div className="flex items-center gap-2 rounded-lg border border-line-default bg-surface-card px-2.5 py-2">
          <Search size={14} className="shrink-0 text-fg-secondary" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索图标，支持中英文"
            className="min-w-0 flex-1 bg-transparent text-sm text-fg-primary outline-none"
          />
        </div>
        <div className="grid grid-cols-6 gap-1.5 overflow-y-auto pr-1">
          {filtered.map((def) => {
            const Icon = def.icon
            const active = value === def.name
            return (
              <button
                key={def.name}
                type="button"
                title={`${def.label}（${def.name}）`}
                aria-label={def.label}
                aria-pressed={active}
                onClick={() => {
                  onSelect(def.name)
                  onOpenChange(false)
                }}
                className={`flex aspect-square items-center justify-center rounded-lg border transition-colors ${
                  active
                    ? 'border-line-strong bg-surface-card-hover text-fg-primary'
                    : 'border-transparent text-fg-secondary hover:border-line-default hover:bg-surface-card-hover hover:text-fg-primary'
                }`}
              >
                <Icon size={20} />
              </button>
            )
          })}
          {filtered.length === 0 && (
            <p className="col-span-6 py-8 text-center text-sm text-fg-secondary">没有匹配的图标</p>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line-default pt-3">
          <span className="flex items-center gap-2 text-xs text-fg-secondary">
            当前
            {(() => {
              const Current = currentIcon
              return <Current size={15} />
            })()}
            {value || 'Layers'}
          </span>
          <button
            type="button"
            onClick={() => {
              onSelect(undefined)
              onOpenChange(false)
            }}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary"
          >
            <RotateCcw size={12} />
            恢复默认
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
