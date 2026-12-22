import type { Node } from '@xyflow/react'
import {
  COLLAPSED_CARD_HEIGHT,
  DEFAULT_CARD_HEIGHT,
  DEFAULT_CARD_WIDTH,
  type CardNodeData,
} from '../../../types/card'

export interface CardNodeSize {
  w: number
  h: number
}

export function fitCollapsedCard(node: Node): Node {
  if (node.data.stack) return node

  const data = node.data as CardNodeData
  const measuredWidth = node.measured?.width
  const measuredHeight = node.measured?.height
  const width = data.width ?? node.width ?? measuredWidth
  const height = data.height ?? data.prevHeight
    ?? (data.collapsed && (node.height === COLLAPSED_CARD_HEIGHT || measuredHeight === COLLAPSED_CARD_HEIGHT)
      ? undefined
      : node.height ?? measuredHeight)
  if (width === undefined && height === undefined) return node
  if (node.width === undefined && node.height === undefined && data.width === width && data.height === height) {
    return node
  }
  return { ...node, width: undefined, height: undefined, data: { ...data, width, height } }
}

export function getCardNodeSize(node: Node): CardNodeSize {
  const data = node.data as CardNodeData
  const w = data.width ?? node.width ?? node.measured?.width ?? DEFAULT_CARD_WIDTH
  const h = data.collapsed
    ? COLLAPSED_CARD_HEIGHT
    : (data.height ?? node.height ?? node.measured?.height ?? DEFAULT_CARD_HEIGHT)
  return { w, h }
}
