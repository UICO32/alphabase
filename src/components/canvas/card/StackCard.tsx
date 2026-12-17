import { useUpdateNodeInternals } from '@xyflow/react'
import type { ReactNode } from 'react'
import './stackCard.css'

interface StackCardProps {
  nodeId: string
  index: number
  width: number
  height: number
  active: boolean
  muted: boolean
  autoHeight: boolean
  autoWidth: boolean
  children: ReactNode
}

export function StackCard({
  nodeId,
  index,
  width,
  height,
  active,
  muted,
  autoHeight,
  autoWidth,
  children,
}: StackCardProps) {
  const updateNodeInternals = useUpdateNodeInternals()

  return (
    <div
      className="stack-card"
      data-stack-index={index}
      data-stack-active={active}
      data-stack-muted={muted}
      data-stack-auto-height={autoHeight}
      data-stack-auto-width={autoWidth}
      style={{ width: autoWidth ? 'fit-content' : width, height: autoHeight ? undefined : height }}
      onTransitionEnd={event => {
        if (event.propertyName === 'transform' && event.target instanceof Element
          && event.target.parentElement === event.currentTarget) {
          updateNodeInternals(nodeId)
        }
      }}
    >
      {children}
    </div>
  )
}
