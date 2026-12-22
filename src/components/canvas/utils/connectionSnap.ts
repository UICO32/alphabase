import { Position, type Node, type ReactFlowInstance } from '@xyflow/react'
import type { CanvasSpatialIndex } from './canvasSpatialIndex'
import { edgePointOnRect, positionToHandleId } from './geometry'
import { COLLAPSED_CARD_HEIGHT, DEFAULT_CARD_HEIGHT, DEFAULT_CARD_WIDTH } from '../../../types/card'

export const CONNECTION_SNAP_RADIUS = 72
const TARGET_HANDLE_RADIUS = 24
const TARGET_SWITCH_MARGIN = 8
const COMPACT_HEADER_HEIGHT = 32
const POSITIONS = [Position.Top, Position.Bottom, Position.Left, Position.Right]

export interface ConnectionSnapCandidate {
  targetNodeId: string
  sourceHandleId: string
  targetHandleId: string
  sourcePoint: { x: number; y: number }
  targetPoint: { x: number; y: number }
  sourcePosition: Position
  targetPosition: Position
  isNearTargetHandle?: true
}

export function getConnectionAnchorRadius(zoom: number) {
  return Math.max(TARGET_HANDLE_RADIUS, 7 * zoom)
}

function getScreenBounds(reactFlow: ReactFlowInstance, node: Node, zoom: number) {
  const data = node.data as Record<string, unknown>
  const collapsed = node.type === 'card' && data.collapsed === true
  const internal = reactFlow.getInternalNode?.(node.id)
  const handles = internal?.internals.handleBounds?.target
  const top = handles?.find(handle => handle.position === Position.Top)
  const bottom = handles?.find(handle => handle.position === Position.Bottom)
  const left = handles?.find(handle => handle.position === Position.Left)
  const right = handles?.find(handle => handle.position === Position.Right)
  if (internal && top && bottom && left && right) {
    const x = left.x + left.width / 2
    const y = top.y + top.height / 2
    const absolute = internal.internals.positionAbsolute
    return {
      ...reactFlow.flowToScreenPosition({ x: absolute.x + x, y: absolute.y + y }),
      width: (right.x + right.width / 2 - x) * zoom,
      height: (bottom.y + bottom.height / 2 - y) * zoom,
    }
  }
  const header = collapsed ? COMPACT_HEADER_HEIGHT : 0
  const width = (data.width as number | undefined) ?? node.width ?? node.measured?.width ?? DEFAULT_CARD_WIDTH
  const height = collapsed
    ? COLLAPSED_CARD_HEIGHT
    : (data.height as number | undefined) ?? node.height ?? node.measured?.height ?? DEFAULT_CARD_HEIGHT
  const position = internal?.internals.positionAbsolute ?? node.position
  return {
    ...reactFlow.flowToScreenPosition({ x: position.x, y: position.y + header }),
    width: width * zoom,
    height: Math.max(0, height - header) * zoom,
  }
}

function getHandlePoint(bounds: ReturnType<typeof getScreenBounds>, position: Position) {
  const { x, y, width, height } = bounds
  return {
    x: x + (position === Position.Left ? 0 : position === Position.Right ? width : width / 2),
    y: y + (position === Position.Top ? 0 : position === Position.Bottom ? height : height / 2),
  }
}

function nearestPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  targetX: number,
  targetY: number,
) {
  const dx = targetX - (x + width / 2)
  const dy = targetY - (y + height / 2)
  return Math.abs(dx) * height > Math.abs(dy) * width
    ? (dx > 0 ? Position.Right : Position.Left)
    : (dy > 0 ? Position.Bottom : Position.Top)
}

export function resolveSourceEndpoint(
  reactFlow: ReactFlowInstance,
  sourceNode: Node,
  mouse: { x: number; y: number },
) {
  const zoom = reactFlow.getViewport().zoom
  const { x, y, width, height } = getScreenBounds(reactFlow, sourceNode, zoom)
  return {
    point: edgePointOnRect(
      x,
      y,
      width,
      height,
      mouse.x,
      mouse.y,
    ),
    position: nearestPosition(
      x,
      y,
      width,
      height,
      mouse.x,
      mouse.y,
    ),
  }
}

export function resolveConnectionSnap(
  spatialIndex: CanvasSpatialIndex,
  reactFlow: ReactFlowInstance,
  mouse: { x: number; y: number },
  sourceNodeId: string,
  previousTargetId?: string,
  radius = CONNECTION_SNAP_RADIUS,
): ConnectionSnapCandidate | null {
  const sourceNode = reactFlow.getNode(sourceNodeId)
  if (!sourceNode) return null

  const zoom = reactFlow.getViewport().zoom
  const flowPoint = reactFlow.screenToFlowPosition(mouse)
  const candidates = spatialIndex
    .queryPoint(flowPoint, radius / zoom)
    .filter(item => (item.type === 'card' || item.type === 'text') && item.id !== sourceNodeId)

  type Target = { id: string; bounds: ReturnType<typeof getScreenBounds>; distance: number }
  let target: Target | undefined
  let previousTarget: Target | undefined
  let explicitTarget: { target: Target; point: { x: number; y: number }; position: Position } | undefined
  let closestHandleDistance = Math.min(radius, getConnectionAnchorRadius(zoom))
  for (const item of candidates) {
    const bounds = getScreenBounds(reactFlow, item.node, zoom)
    const { x, y, width, height } = bounds
    const nearestX = Math.max(x, Math.min(mouse.x, x + width))
    const nearestY = Math.max(y, Math.min(mouse.y, y + height))
    const distance = Math.hypot(mouse.x - nearestX, mouse.y - nearestY)
    if (distance >= radius) continue

    const candidate = { id: item.id, bounds, distance }
    if (!target || distance < target.distance || (distance === target.distance && item.id < target.id)) {
      target = candidate
    }
    if (item.id === previousTargetId) previousTarget = candidate

    for (const position of POSITIONS) {
      const point = getHandlePoint(bounds, position)
      const handleDistance = Math.hypot(mouse.x - point.x, mouse.y - point.y)
      if (handleDistance < closestHandleDistance) {
        closestHandleDistance = handleDistance
        explicitTarget = { target: candidate, point, position }
      }
    }
  }
  if (!target) return null
  if (explicitTarget) {
    target = explicitTarget.target
  } else if (previousTarget && (target.distance === 0
    ? previousTarget.distance === 0
    : previousTarget.distance <= target.distance + TARGET_SWITCH_MARGIN)) {
    target = previousTarget
  }

  const { x, y, width, height } = target.bounds
  const sourceEndpoint = resolveSourceEndpoint(reactFlow, sourceNode, { x: x + width / 2, y: y + height / 2 })
  const sourcePoint = sourceEndpoint.point
  const sourcePosition = sourceEndpoint.position

  const targetPosition = explicitTarget?.position ?? nearestPosition(
    x,
    y,
    width,
    height,
    sourcePoint.x,
    sourcePoint.y,
  )
  const targetPoint = explicitTarget?.point ?? getHandlePoint(target.bounds, targetPosition)

  return {
    targetNodeId: target.id,
    sourceHandleId: positionToHandleId(sourcePosition),
    targetHandleId: `${positionToHandleId(targetPosition)}-target`,
    sourcePoint,
    targetPoint,
    sourcePosition,
    targetPosition,
    ...(explicitTarget && { isNearTargetHandle: true }),
  }
}
