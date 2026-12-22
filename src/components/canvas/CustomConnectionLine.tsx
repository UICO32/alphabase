import { useEffect } from 'react'
import { getBezierPath, BaseEdge, useStoreApi, type ConnectionLineComponentProps } from '@xyflow/react'
import { getConnectionAnchorRadius } from './utils/connectionSnap'

export function EdgeReconnectSnap() {
  const store = useStoreApi()

  useEffect(() => {
    const syncRadius = ({ transform: [, , zoom], connectionRadius }: ReturnType<typeof store.getState>) => {
      // React Flow measures the reconnect radius in canvas units.
      const radius = getConnectionAnchorRadius(zoom) / zoom
      if (connectionRadius !== radius) store.setState({ connectionRadius: radius })
    }

    syncRadius(store.getState())
    return store.subscribe(syncRadius)
  }, [store])

  return null
}

export function CustomConnectionLine({
  fromX,
  fromY,
  fromPosition,
  fromHandle,
  toX,
  toY,
  toPosition,
}: ConnectionLineComponentProps) {
  const [edgePath] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    sourcePosition: fromPosition,
    targetX: toX,
    targetY: toY,
    targetPosition: toPosition,
  })
  const arrow = 'url(#arrow-drawing)'

  return (
    <g className="react-flow__connectionline">
      <defs>
        <marker
          id="arrow-drawing"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--brand)" />
        </marker>
      </defs>
      <BaseEdge
        path={edgePath}
        style={{
          stroke: 'var(--brand)',
          strokeWidth: 2,
          strokeDasharray: '6,4',
          fill: 'none',
        }}
        markerStart={fromHandle.type === 'target' ? arrow : undefined}
        markerEnd={fromHandle.type === 'source' ? arrow : undefined}
      />
    </g>
  )
}
