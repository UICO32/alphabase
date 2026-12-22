import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GlobalCard } from '../../stores/cardStore'
import { createLibraryBoard } from './createLibraryBoard'

export function useLibrarySelection(cards: GlobalCard[], workspace: string | undefined, suspended: boolean) {
  const [selected, setSelected] = useState<Set<string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const last = useRef<string | null>(null)
  const inFlight = useRef(false)
  const ids = useMemo(() => cards.map(card => card.id), [cards])
  const cancel = useCallback(() => {
    last.current = null
    setSelected(null)
    setMessage('')
  }, [])
  useEffect(cancel, [workspace, cancel])
  useEffect(() => {
    if (!selected) return
    const remaining = ids.filter(id => selected.has(id))
    if (remaining.length !== selected.size) {
      setMessage(`已移除 ${selected.size - remaining.length} 张不可见卡片`)
      setSelected(new Set(remaining))
    }
    if (suspended) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !inFlight.current) cancel()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [ids, selected, suspended, cancel])

  const toggle = useCallback((id: string, range: boolean) => {
    if (inFlight.current) return
    const start = last.current ? ids.indexOf(last.current) : -1
    const end = ids.indexOf(id)
    last.current = id
    setMessage('')
    setSelected(current => {
      const next = new Set(current)
      if (range && start >= 0 && end >= 0) {
        for (const key of ids.slice(Math.min(start, end), Math.max(start, end) + 1)) next.add(key)
      } else if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [ids])

  async function create() {
    if (!selected?.size || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      await createLibraryBoard(ids.filter(id => selected.has(id)))
      cancel()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '创建失败，请重试')
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }

  return {
    selected, toggle,
    switchMode: () => { if (!busy) { if (selected) cancel(); else setSelected(new Set()) } },
    bar: selected && (
      <div className="absolute bottom-5 left-1/2 z-20 flex w-max max-w-[95%] -translate-x-1/2 flex-wrap items-center justify-center gap-3 rounded-xl border border-line-default bg-surface-card px-4 py-2 text-sm text-fg-primary shadow-lg">
        {message && <span role="status" className="text-xs">{message}</span>}
        已选 {selected.size} 张
        <button disabled={busy} onClick={cancel}>取消</button>
        <button className="rounded-lg bg-brand px-3 py-1.5 text-fg-inverse disabled:opacity-50" disabled={busy || !selected.size} onClick={create}>
          {busy ? '创建中…' : '新建画板'}
        </button>
      </div>
    ),
  }
}
