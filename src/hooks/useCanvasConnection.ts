import { useCallback, useEffect } from 'react'
import { type Edge, type Connection } from '@xyflow/react'
import { addEdge } from '@xyflow/react'
import { connectionMediator } from '../components/canvas/utils/connectionMediator'

interface UseCanvasConnectionOptions {
  setEdges: (updater: Edge[] | ((edges: Edge[]) => Edge[])) => void
}

function handlePosition(handle: string | null | undefined) {
  return handle?.replace(/-target$/, '')
}

function sameConnection(edge: Edge, connection: Pick<Edge, 'source' | 'target' | 'sourceHandle' | 'targetHandle'>) {
  return edge.source === connection.source && edge.target === connection.target
    && handlePosition(edge.sourceHandle) === handlePosition(connection.sourceHandle)
    && handlePosition(edge.targetHandle) === handlePosition(connection.targetHandle)
}

export function useCanvasConnection({ setEdges }: UseCanvasConnectionOptions) {
  const onConnect = useCallback(
    (params: Connection) => {
      if (params.source === params.target) return
      setEdges((eds) => {
        const edge: Edge = {
          id: `edge-${crypto.randomUUID()}`,
          source: params.source,
          target: params.target,
          sourceHandle: params.sourceHandle ?? undefined,
          targetHandle: params.targetHandle ?? undefined,
          type: 'connection',
          data: { anchorsLocked: true },
        }
        return eds.some(existing => sameConnection(existing, edge)) ? eds : addEdge(edge, eds)
      })
    },
    [setEdges],
  )

  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      if (newConnection.source === newConnection.target) return
      setEdges((eds) => {
        if (eds.some(edge => edge.id !== oldEdge.id && sameConnection(edge, newConnection))) return eds
        return eds.map((e) =>
          e.id === oldEdge.id
            ? {
                ...e,
                source: newConnection.source,
                target: newConnection.target,
                sourceHandle: newConnection.sourceHandle ?? undefined,
                targetHandle: newConnection.targetHandle ?? undefined,
                data: { ...e.data, anchorsLocked: true },
              }
            : e,
        )
      })
    },
    [setEdges],
  )

  useEffect(() => {
    return connectionMediator.onComplete((request) => {
      onConnect({
        source: request.sourceNodeId,
        target: request.targetNodeId,
        sourceHandle: request.sourceHandleId || null,
        targetHandle: request.targetHandleId || null,
      })
    })
  }, [onConnect])

  return { onConnect, onReconnect }
}
