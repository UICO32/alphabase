import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useLibraryStore } from '../../stores/libraryStore'

export function LibraryTags({ tags, selected, expanded, onExpand }: {
  tags: { name: string; count: number }[]
  selected: string[]
  expanded: boolean
  onExpand: (expanded: boolean) => void
}) {
  const toggle = useLibraryStore(s => s.toggleTagFilter)
  const row = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  const counts = new Map(tags.map(t => [t.name, t.count]))
  const names = [...new Set([...selected, ...counts.keys()])]

  useLayoutEffect(() => {
    const el = row.current!
    const measure = () => {
      const buttons = Array.from(el.children) as HTMLElement[]
      const width = buttons.reduce((sum, button) => sum + button.offsetWidth + 4, -4)
      setOverflow(width > el.clientWidth)
      let firstRowEnd = 0
      for (const button of buttons) {
        const firstRow = button.offsetTop === 0
        button.inert = !expanded && !firstRow
        if (firstRow) firstRowEnd = button.offsetLeft + button.offsetWidth
      }
      el.parentElement?.style.setProperty('--library-expand-left', `${firstRowEnd ? firstRowEnd + 4 : 0}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [tags, selected, expanded, overflow])

  return (
    <div className="library-tags" data-expanded={expanded} data-overflow={overflow}>
      <div className="library-tag-row" ref={row}>
        {names.map(name => (
          <button type="button" key={name} aria-pressed={selected.includes(name)}
            title={`#${name} · ${counts.get(name) ?? 0} 张卡片`} onClick={() => toggle(name)}>
            #{name}
          </button>
        ))}
      </div>
      {overflow && <button type="button" className="library-expand" aria-expanded={expanded}
        aria-label={expanded ? '收起标签' : '展开标签'} onClick={() => onExpand(!expanded)}>
        <ChevronDown size={13} />
      </button>}
    </div>
  )
}
