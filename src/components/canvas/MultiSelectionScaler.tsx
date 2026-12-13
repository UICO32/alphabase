import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, useStore, type Node } from '@xyflow/react'
import { computeBoundingBox } from './utils/alignment'

/**
 * 多选状态观察器：渲染在 <ReactFlow> 内部（useStore 需要 provider），
 * 计算"选中节点 > 1"并通过回调提升到 ReactFlowCanvas，
 * 由 ReactFlowCanvas 的 MultiSelectContext.Provider 下发给所有节点。
 */
export function MultiSelectWatcher({ onChange }: { onChange: (v: boolean) => void }) {
  const isMultiSelected = useStore(s => s.nodes.filter(n => n.selected).length > 1)
  useEffect(() => {
    onChange(isMultiSelected)
  }, [isMultiSelected, onChange])
  return null
}

// 多选整体缩放：选中 ≥2 个节点时显示包围盒 + 四角手柄，
// 拖动角按对角线等比缩放所有选中节点的位置与尺寸（类似 Figma 多选缩放）。

type Corner = 'nw' | 'ne' | 'sw' | 'se'

const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se']
const PAD = 6
export const MIN_SCALE = 0.05
// 角热区（hover 时 cursor 提示可缩放）
const CORNER_HOT_SIZE = 30

export interface MultiScaleNode {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export interface MultiScaleResult {
  id: string
  x: number
  y: number
  w: number
  h: number
}

/**
 * 多选整体等比缩放的核心计算（纯函数，便于测试）：
 * 以锚点（拖拽角的对角）为不动点，按鼠标到锚点的对角线距离比例
 * 缩放所有节点的位置与尺寸。
 */
export function computeMultiScale(
  startNodes: MultiScaleNode[],
  anchorX: number,
  anchorY: number,
  startW: number,
  startH: number,
  mouseX: number,
  mouseY: number,
): MultiScaleResult[] {
  const diag = Math.hypot(startW, startH)
  const scale = Math.max(MIN_SCALE, Math.hypot(mouseX - anchorX, mouseY - anchorY) / diag)
  return startNodes.map(n => {
    const w = n.w * scale
    const h = n.h * scale
    return {
      id: n.id,
      x: anchorX + (n.x - anchorX) * scale,
      y: anchorY + (n.y - anchorY) * scale,
      w,
      h,
    }
  })
}

interface MultiSelectionScalerProps {
  /** 缩放开始（记录撤销前快照） */
  onScaleStart: () => void
  /** 缩放结束（记录撤销后快照） */
  onScaleEnd?: () => void
}

interface DragState {
  anchorX: number
  anchorY: number
  startW: number
  startH: number
  startNodes: { id: string; x: number; y: number; w: number; h: number }[]
}

export const MultiSelectionScaler = memo(function MultiSelectionScaler({
  onScaleStart,
  onScaleEnd,
}: MultiSelectionScalerProps) {
  const { setNodes, screenToFlowPosition } = useReactFlow()
  // 订阅完整 transform：包围盒/手柄用屏幕坐标渲染在 pane 固定层，
  // pan/zoom 时需跟随画布重新计算位置
  const transform = useStore(s => s.transform)
  // 直接从 store 订阅选中节点的最新状态（而非选择时的快照）：
  // 拖动缩放、图片加载完成、resize 等导致的尺寸变化，包围盒实时跟随
  const nodeMap = useStore(s => s.nodes)
  const nodes = useMemo(() => {
    const out: Node[] = []
    for (const n of nodeMap.values()) {
      if (n.selected && (n.type === 'card' || n.type === 'media' || n.type === 'text')) out.push(n)
    }
    return out
  }, [nodeMap])
  const dragRef = useRef<DragState | null>(null)
  const [dragging, setDragging] = useState(false)

  // 注意：所有 hooks（含下方 useCallback）必须在 early return 之前，
  // 否则多选→单选切换时 hooks 数量变化会触发 "Rendered fewer hooks" 错误。
  const bounds = computeBoundingBox(nodes)
  const invZoom = 1 / transform[2]
  const pad = PAD * invZoom

  // 缩放框渲染在 React Flow 容器内部，必须使用容器内坐标。
  // flowToScreenPosition 返回包含容器页面偏移的窗口坐标，直接用于 absolute
  // 定位会让框整体错开；这里直接应用 React Flow 的 viewport transform。
  const left = bounds.minX - pad
  const top = bounds.minY - pad
  const right = bounds.maxX + pad
  const bottom = bounds.maxY + pad
  const [translateX, translateY, zoom] = transform
  const boxLeft = left * zoom + translateX
  const boxTop = top * zoom + translateY
  const boxWidth = (right - left) * zoom
  const boxHeight = (bottom - top) * zoom
  const lineWidth = 1.5

  const cornerPos: Record<Corner, { x: number; y: number }> = {
    nw: { x: boxLeft, y: boxTop },
    ne: { x: boxLeft + boxWidth, y: boxTop },
    sw: { x: boxLeft, y: boxTop + boxHeight },
    se: { x: boxLeft + boxWidth, y: boxTop + boxHeight },
  }

  const handlePointerDown = useCallback((corner: Corner) => (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    // 锚点 = 拖拽角的对角（保持不动，flow 坐标）
    const anchor = {
      nw: { x: right, y: bottom },
      ne: { x: left, y: bottom },
      sw: { x: right, y: top },
      se: { x: left, y: top },
    }[corner]
    dragRef.current = {
      anchorX: anchor.x,
      anchorY: anchor.y,
      startW: bounds.maxX - bounds.minX + pad * 2,
      startH: bounds.maxY - bounds.minY + pad * 2,
      startNodes: nodes.map(n => ({
        id: n.id,
        x: n.position.x,
        y: n.position.y,
        w: Number((n.data as Record<string, unknown>).width ?? n.width ?? 100),
        h: Number((n.data as Record<string, unknown>).height ?? n.height ?? 100),
      })),
    }
    setDragging(true)
    onScaleStart()
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }, [bounds, nodes, onScaleStart, right, left, top, bottom, pad])

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag) return
    const p = screenToFlowPosition({ x: e.clientX, y: e.clientY })
    // 对角线等比：拖动距离 / 初始对角线（computeMultiScale 纯函数）
    const results = computeMultiScale(
      drag.startNodes,
      drag.anchorX,
      drag.anchorY,
      drag.startW,
      drag.startH,
      p.x,
      p.y,
    )
    setNodes(nds => nds.map(n => {
      const s = results.find(r => r.id === n.id)
      if (!s) return n
      return {
        ...n,
        position: { x: s.x, y: s.y },
        width: s.w,
        height: s.h,
        data: { ...n.data, width: s.w, height: s.h },
      }
    }))
  }, [screenToFlowPosition, setNodes])

  const handlePointerUp = useCallback(() => {
    if (!dragRef.current) return
    dragRef.current = null
    setDragging(false)
    onScaleEnd?.()
  }, [onScaleEnd])

  // early return 放在所有 hooks 之后（单节点用各自的 NodeResizer）
  if (nodes.length < 2) return null

  return (
    <>
      {/* 包围盒（屏幕坐标，pane 固定层）：与卡片选中态一致的蓝色圆角边框 */}
      <div
        style={{
          position: 'absolute',
          left: boxLeft,
          top: boxTop,
          width: boxWidth,
          height: boxHeight,
          border: `${lineWidth}px solid var(--card-selected-border)`,
          borderRadius: 10,
          boxShadow: '0 0 0 1px var(--card-selected-border), 0 0 0 2px var(--brand-ring), 0 4px 16px color-mix(in srgb, var(--brand) 14%, transparent)',
          pointerEvents: 'none',
          zIndex: 2000,
          boxSizing: 'border-box',
        }}
      />
      {CORNERS.map(corner => {
        const cx = cornerPos[corner].x
        const cy = cornerPos[corner].y
        return (
          <div
            key={corner}
            className="scaler-corner"
            onPointerDown={handlePointerDown(corner)}
            onPointerMove={dragging ? handlePointerMove : undefined}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{
              position: 'absolute',
              left: cx - CORNER_HOT_SIZE / 2,
              top: cy - CORNER_HOT_SIZE / 2,
              width: CORNER_HOT_SIZE,
              height: CORNER_HOT_SIZE,
              cursor: `${corner}-resize`,
              pointerEvents: 'auto',
              touchAction: 'none',
              zIndex: 2001,
            }}
          />
        )
      })}
    </>
  )
})
