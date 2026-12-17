import { useEffect } from 'react'
import type { ReactFlowInstance, Viewport } from '@xyflow/react'
import { on } from '../stores/eventBus'

interface UseCanvasZoomOptions {
  panOnScroll?: boolean
  canvasRef: React.RefObject<HTMLDivElement | null>
  reactFlowInstance: React.RefObject<ReactFlowInstance | null>
  minZoom?: number
  maxZoom?: number
  onViewportChange?: (viewport: Viewport) => void
  onViewportSettled?: (viewport: Viewport) => void
  onGestureStart?: () => void
  onGestureEnd?: () => void
}

const WHEEL_SENSITIVITY = 0.55
const FOLLOW_ALPHA = 0.62
const COMMIT_DELAY_MS = 96
const ZOOM_EPSILON = 0.001
// 按钮/快捷键缩放停在固定档位：常用比例干净，避免细线、预览阈值在边界附近来回抖。
const ZOOM_STEPS = [0.1, 0.25, 0.5, 1, 2, 4]

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function isViewportSettled(current: Viewport, target: Viewport) {
  return Math.abs(current.x - target.x) < ZOOM_EPSILON
    && Math.abs(current.y - target.y) < ZOOM_EPSILON
    && Math.abs(current.zoom - target.zoom) < ZOOM_EPSILON
}

function nextZoomStep(current: number, direction: 'in' | 'out') {
  const steps = direction === 'in' ? ZOOM_STEPS : [...ZOOM_STEPS].reverse()
  for (const step of steps) {
    if (direction === 'in' ? step > current + ZOOM_EPSILON : step < current - ZOOM_EPSILON) return step
  }
  return direction === 'in' ? ZOOM_STEPS[ZOOM_STEPS.length - 1] : ZOOM_STEPS[0]
}

export function useCanvasZoom({
  panOnScroll = false,
  canvasRef,
  reactFlowInstance,
  minZoom = 0.1,
  maxZoom = 4,
  onViewportChange,
  onViewportSettled,
  onGestureStart,
  onGestureEnd,
}: UseCanvasZoomOptions) {
  useEffect(() => {
    const stepZoom = (direction: 'in' | 'out') => {
      const instance = reactFlowInstance.current
      if (!instance) return
      const { x, y, zoom } = instance.getViewport()
      const next = nextZoomStep(zoom, direction)
      if (next === zoom) return
      const rect = canvasRef.current?.getBoundingClientRect()
      if (!rect) {
        void instance.zoomTo(next, { duration: 200 })
        return
      }
      // 围绕画布中心缩放，和滚轮的指针锚定互不干扰。
      const centerX = rect.width / 2
      const centerY = rect.height / 2
      const flowX = (centerX - x) / zoom
      const flowY = (centerY - y) / zoom
      void instance.setViewport(
        { x: centerX - flowX * next, y: centerY - flowY * next, zoom: next },
        { duration: 200 },
      )
    }
    const off1 = on('zoom-in', () => stepZoom('in'))
    const off2 = on('zoom-out', () => stepZoom('out'))
    const off3 = on('fit-view', () => reactFlowInstance.current?.fitView({ duration: 200 }))
    return () => { off1(); off2(); off3() }
  }, [canvasRef, reactFlowInstance])

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return

    // 注意：不能依赖 pane 存在——React Flow 内部二次渲染后才挂载 pane，
    // effect 首跑时 querySelector 返回 null 会导致整个监听永不绑定。
    // wheel 监听改绑到始终存在的画布容器 el（capture 阶段仍先于 pane 上的 d3-zoom）。
    let viewportEl: HTMLElement | null = null

    // Allow right-click pan on nodes by temporarily removing 'nopan' class.
    // React Flow adds 'nopan' to draggable nodes, which makes d3-zoom reject
    // pointer events on them. By removing it during right-click, the pan
    // gesture reaches d3-zoom even when the cursor is over a node.
    const NOPAN = 'nopan'
    const rightDownNodes: Element[] = []

    const onRightDown = (e: MouseEvent) => {
      if (e.button !== 2) return
      const target = e.target as Element
      const node = target.closest('.react-flow__node')
      if (!node || !node.classList.contains(NOPAN)) return
      node.classList.remove(NOPAN)
      rightDownNodes.push(node)
    }

    const onRightUp = (e: MouseEvent) => {
      if (e.button !== 2) return
      // Re-add nopan after a microtask so d3-zoom finishes its mouseup handling
      const nodes = rightDownNodes.splice(0)
      queueMicrotask(() => {
        for (const n of nodes) n.classList.add(NOPAN)
      })
    }

    let animationFrame: number | null = null
    let targetViewport: Viewport | null = null
    let visualViewport: Viewport | null = null
    let commitTimer: number | null = null
    let lastFrame = 0
    let bounds: DOMRect | null = null

    const applyVisualViewport = (viewport: Viewport) => {
      if (viewportEl) {
        viewportEl.style.transform = `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`
      }
      onViewportChange?.(viewport)
    }

    // 滚轮手势期间把视口提升为合成层：浏览器缓存一张位图，运动时只缩放位图，
    // 停手后再移除缓存并按最终比例重新栅格化（边框恢复 1px）。
    const endGesture = () => {
      viewportEl?.style.removeProperty('will-change')
      onGestureEnd?.()
    }

    const commitTargetViewport = () => {
      const instance = reactFlowInstance.current
      const target = targetViewport
      if (!instance || !target) return
      if (commitTimer !== null) {
        window.clearTimeout(commitTimer)
        commitTimer = null
      }
      if (animationFrame !== null) cancelAnimationFrame(animationFrame)
      animationFrame = null
      lastFrame = 0
      bounds = null
      applyVisualViewport(target)
      visualViewport = null
      targetViewport = null
      endGesture()
      onViewportSettled?.(target)
      void instance.setViewport(target, { duration: 0 })
    }

    const animateToTarget = (timestamp: number) => {
      animationFrame = null
      const instance = reactFlowInstance.current
      const target = targetViewport
      if (!instance || !target) return

      const current = visualViewport ?? instance.getViewport()
      if (isViewportSettled(current, target)) {
        commitTargetViewport()
        return
      }

      // 以 60Hz 手感为基准，掉帧时及时追上鼠标，避免停滚时大幅跳到目标。
      const elapsed = lastFrame ? timestamp - lastFrame : 1000 / 60
      lastFrame = timestamp
      const alpha = 1 - (1 - FOLLOW_ALPHA) ** clamp(elapsed * 0.06, 0.5, 3)
      const next = {
        x: current.x + (target.x - current.x) * alpha,
        y: current.y + (target.y - current.y) * alpha,
        zoom: current.zoom + (target.zoom - current.zoom) * alpha,
      }
      visualViewport = next
      applyVisualViewport(next)
      animationFrame = requestAnimationFrame(animateToTarget)
    }

    const scheduleAnimation = () => {
      if (animationFrame !== null) return
      animationFrame = requestAnimationFrame(animateToTarget)
    }

    // 新手势从用户当前看到的位置开始，避免旧动画的尾帧覆盖拖动或触控板缩放。
    const finishAtCurrentPosition = () => {
      if (!visualViewport) return
      targetViewport = visualViewport
      commitTargetViewport()
    }
    const smoothWheel = (event: WheelEvent) => {
      // 卡片正文自行滚动，普通平移和触控板捏合交给 React Flow。
      if (event.ctrlKey || (panOnScroll && !event.metaKey) ||
          (event.target instanceof Element && event.target.closest('.nowheel'))) {
        finishAtCurrentPosition()
        return
      }
      if (event.deltaY === 0) return

      const instance = reactFlowInstance.current
      if (!instance) return

      const current = targetViewport ?? visualViewport ?? instance.getViewport()
      if (!visualViewport) {
        visualViewport = current
        viewportEl = el.querySelector<HTMLElement>('.react-flow__viewport')
        if (viewportEl) viewportEl.style.willChange = 'transform'
        onGestureStart?.()
      }
      // 同一轮滚动只测量一次，避免每次滚轮事件都同步读取布局。
      const rect = bounds ??= el.getBoundingClientRect()
      const pointerX = event.clientX - rect.left
      const pointerY = event.clientY - rect.top
      const flowX = (pointerX - current.x) / current.zoom
      const flowY = (pointerY - current.y) / current.zoom
      const deltaFactor = event.deltaMode === 1 ? 0.05 : event.deltaMode === 2 ? 1 : 0.002
      const zoomDelta = -event.deltaY * deltaFactor * WHEEL_SENSITIVITY
      const nextZoom = clamp(current.zoom * (2 ** zoomDelta), minZoom, maxZoom)

      targetViewport = {
        x: pointerX - flowX * nextZoom,
        y: pointerY - flowY * nextZoom,
        zoom: nextZoom,
      }
      if (commitTimer !== null) window.clearTimeout(commitTimer)
      commitTimer = window.setTimeout(() => {
        commitTimer = null
        commitTargetViewport()
      }, COMMIT_DELAY_MS)

      // React Flow's d3-zoom applies a discrete step immediately. Stop that
      // handler and let the rAF loop converge on the accumulated target instead.
      event.preventDefault()
      event.stopImmediatePropagation()
      scheduleAnimation()
    }

    el.addEventListener('wheel', smoothWheel, { capture: true, passive: false })
    el.addEventListener('pointerdown', finishAtCurrentPosition, true)
    el.addEventListener('mousedown', onRightDown, true)
    window.addEventListener('mouseup', onRightUp, true)
    return () => {
      el.removeEventListener('wheel', smoothWheel, true)
      el.removeEventListener('pointerdown', finishAtCurrentPosition, true)
      endGesture()
      if (animationFrame !== null) cancelAnimationFrame(animationFrame)
      if (commitTimer !== null) window.clearTimeout(commitTimer)
      targetViewport = null
      visualViewport = null
      el.removeEventListener('mousedown', onRightDown, true)
      window.removeEventListener('mouseup', onRightUp, true)
      // Restore any remaining nopan classes
      for (const n of rightDownNodes) n.classList.add(NOPAN)
    }
  }, [canvasRef, maxZoom, minZoom, onViewportChange, onViewportSettled, panOnScroll, reactFlowInstance])
}
