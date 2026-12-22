import { Position, type Node, type ReactFlowInstance } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasSpatialIndex } from './canvasSpatialIndex'
import { CONNECTION_SNAP_RADIUS, resolveConnectionSnap, resolveSourceEndpoint } from './connectionSnap'

describe('resolveConnectionSnap', () => {
  it.each([0.25, 1, 2])('honors the nearer anchor 20 screen pixels away at zoom %s', (zoom) => {
    const source: Node = { id: 'source', type: 'card', position: { x: 0, y: 100 }, width: 100, height: 100, data: {} }
    const target: Node = { id: 'target', type: 'card', position: { x: 300, y: 100 }, width: 120, height: 100, data: {} }
    const spatialIndex = {
      queryPoint: () => [{ id: target.id, type: target.type, node: target }],
    } as unknown as CanvasSpatialIndex
    const reactFlow = {
      getNode: () => source,
      getViewport: () => ({ zoom }),
      screenToFlowPosition: ({ x, y }: Node['position']) => ({ x: x / zoom, y: y / zoom }),
      flowToScreenPosition: ({ x, y }: Node['position']) => ({ x: x * zoom, y: y * zoom }),
    } as unknown as ReactFlowInstance

    const result = resolveConnectionSnap(spatialIndex, reactFlow, { x: 360 * zoom, y: 100 * zoom - 20 }, source.id)

    expect(result).toMatchObject({ targetHandleId: 'top-target', isNearTargetHandle: true })
  })

  it('holds the previous target across small pointer shifts between two cards', () => {
    const source: Node = { id: 'source', type: 'card', position: { x: 0, y: 240 }, width: 100, height: 100, data: {} }
    const [left, right] = [0, 140].map((x, index): Node => ({
      id: `target-${index}`, type: 'card', position: { x, y: 0 }, width: 100, height: 100, data: {},
    }))
    const spatialIndex = {
      queryPoint: () => [left, right].map(node => ({ id: node.id, type: node.type, node })),
    } as unknown as CanvasSpatialIndex
    const reactFlow = {
      getNode: () => source,
      getViewport: () => ({ zoom: 1 }),
      screenToFlowPosition: (point: Node['position']) => point,
      flowToScreenPosition: (point: Node['position']) => point,
    } as unknown as ReactFlowInstance

    expect(resolveConnectionSnap(spatialIndex, reactFlow, { x: 122, y: 10 }, source.id)?.targetNodeId).toBe(right.id)
    expect(resolveConnectionSnap(spatialIndex, reactFlow, { x: 122, y: 10 }, source.id, left.id)?.targetNodeId).toBe(left.id)
    expect(resolveConnectionSnap(spatialIndex, reactFlow, { x: 130, y: 10 }, source.id, left.id)?.targetNodeId).toBe(right.id)
  })

  it('keeps the hit area at 72 screen pixels and returns deterministic preview geometry', () => {
    const source = {
      id: 'source',
      type: 'card',
      position: { x: 0, y: 0 },
      width: 100,
      height: 80,
      data: {},
    } as Node
    const target = {
      id: 'target',
      type: 'card',
      position: { x: 200, y: 20 },
      width: 120,
      height: 100,
      data: {},
    } as Node
    const queryPoint = vi.fn(() => [
      { id: target.id, type: target.type, x: 200, y: 20, width: 120, height: 100, node: target },
    ])
    const spatialIndex = { queryPoint } as unknown as CanvasSpatialIndex
    const reactFlow = {
      getNode: vi.fn((id: string) => id === source.id ? source : target),
      getViewport: vi.fn(() => ({ x: 0, y: 0, zoom: 2 })),
      screenToFlowPosition: vi.fn(() => ({ x: 195, y: 70 })),
      flowToScreenPosition: vi.fn(({ x, y }: { x: number; y: number }) => ({ x: x * 2, y: y * 2 })),
    } as unknown as ReactFlowInstance

    const result = resolveConnectionSnap(
      spatialIndex,
      reactFlow,
      { x: 390, y: 140 },
      source.id,
    )

    expect(CONNECTION_SNAP_RADIUS).toBe(72)
    expect(queryPoint).toHaveBeenCalledWith({ x: 195, y: 70 }, 36)
    expect(result).toEqual({
      targetNodeId: target.id,
      sourceHandleId: 'right',
      targetHandleId: 'left-target',
      sourcePoint: { x: 200, y: 80 },
      targetPoint: { x: 400, y: 140 },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      isNearTargetHandle: true,
    })
  })

  it('keeps the free preview anchored to the source edge before a target is found', () => {
    const source = {
      id: 'source',
      type: 'card',
      position: { x: 0, y: 0 },
      width: 100,
      height: 80,
      data: {},
    } as Node
    const reactFlow = {
      getViewport: vi.fn(() => ({ x: 0, y: 0, zoom: 2 })),
      flowToScreenPosition: vi.fn(() => ({ x: 0, y: 0 })),
    } as unknown as ReactFlowInstance

    expect(resolveSourceEndpoint(reactFlow, source, { x: 390, y: 140 })).toEqual({
      point: { x: 200, y: 80 },
      position: Position.Right,
    })
  })

  it('measures a collapsed card from its content area, excluding the toolbar', () => {
    const source = {
      id: 'source',
      type: 'card',
      position: { x: 0, y: 0 },
      width: 100,
      height: 80,
      data: {},
    } as Node
    const target = {
      id: 'target',
      type: 'card',
      position: { x: 200, y: 20 },
      width: 120,
      height: 80,
      data: { collapsed: true, width: 120 },
    } as Node
    const spatialIndex = {
      queryPoint: vi.fn(() => [
        { id: target.id, type: target.type, x: 200, y: 20, width: 120, height: 80, node: target },
      ]),
    } as unknown as CanvasSpatialIndex
    const reactFlow = {
      getNode: vi.fn((id: string) => id === source.id ? source : target),
      getViewport: vi.fn(() => ({ x: 0, y: 0, zoom: 2 })),
      screenToFlowPosition: vi.fn(() => ({ x: 300, y: 90 })),
      flowToScreenPosition: vi.fn(({ x, y }: { x: number; y: number }) => ({ x: x * 2, y: y * 2 })),
    } as unknown as ReactFlowInstance

    const result = resolveConnectionSnap(spatialIndex, reactFlow, { x: 600, y: 180 }, source.id)

    expect(result).toMatchObject({
      targetNodeId: target.id,
      targetPosition: Position.Left,
      // 80 高的收起卡片扣除 32 高工具栏：顶部 104，内容区中点 152（zoom=2）。
      targetPoint: { x: 400, y: 152 },
    })
  })
})
