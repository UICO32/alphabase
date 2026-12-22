import { Fragment, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { Handle, Position, useNodeId, useUpdateNodeInternals } from '@xyflow/react'
import { connectionMediator } from '../utils/connectionMediator'

const handleClassName = '!opacity-0 !pointer-events-none !w-3 !h-3 !border-0'

const anchors: { position: Position; label: string; style: CSSProperties }[] = [
  { position: Position.Top, label: '上方链接点', style: { top: 0, left: '50%', transform: 'translate(-50%, -50%)' } },
  { position: Position.Bottom, label: '下方链接点', style: { bottom: 0, left: '50%', transform: 'translate(-50%, 50%)' } },
  { position: Position.Left, label: '左侧链接点', style: { left: 0, top: '50%', transform: 'translate(-50%, -50%)' } },
  { position: Position.Right, label: '右侧链接点', style: { right: 0, top: '50%', transform: 'translate(50%, -50%)' } },
]

interface CardHandlesProps {
  targetCardId?: string
  excludeHeader?: boolean
}

export function CardHandles({ targetCardId, excludeHeader = false }: CardHandlesProps) {
  const nodeId = useNodeId()
  const updateNodeInternals = useUpdateNodeInternals()
  const previousExcludeHeader = useRef(excludeHeader)
  useLayoutEffect(() => {
    if (previousExcludeHeader.current !== excludeHeader && nodeId) updateNodeInternals(nodeId)
    previousExcludeHeader.current = excludeHeader
  }, [excludeHeader, nodeId, updateNodeInternals])

  return (
    <div className={`pointer-events-none absolute inset-x-0 bottom-0 ${excludeHeader ? 'top-8' : 'top-0'}`}>
      {anchors.map(({ position, label, style }) => (
        <Fragment key={position}>
          <Handle type="source" position={position} id={position} className={handleClassName} style={style} />
          <Handle type="target" position={position} id={`${position}-target`} className={handleClassName} style={style} />
          {targetCardId && (
            <button
              type="button"
              aria-label={label}
              className="nodrag nopan pointer-events-auto absolute z-30 h-3.5 w-3.5 cursor-crosshair rounded-full border-2 border-[var(--brand)] bg-[var(--surface-app)] hover:bg-[var(--brand)] focus-visible:bg-[var(--brand)] after:absolute after:-inset-1"
              style={style}
              onPointerDown={event => event.stopPropagation()}
              onClick={event => {
                event.stopPropagation()
                connectionMediator.complete(targetCardId, `${position}-target`, { explicitTarget: true })
              }}
            />
          )}
        </Fragment>
      ))}
    </div>
  )
}
