export type CardColor = 'white' | 'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple' | 'pink' | 'gray'

export interface CardColorDef {
  stroke: string
  /** 可选：暗色模式下覆盖描边色（仅默认白卡配置，其他颜色沿用 stroke） */
  strokeDark?: string
  fillLight: string
  fillDark: string
  textLight: string
  textDark: string
  mutedLight: string
  mutedDark: string
}

export const CARD_COLORS: Record<CardColor, CardColorDef> = {
  white:  { stroke: '#D4D4D4', strokeDark: '#4B4B52', fillLight: '#FFFFFF', fillDark: '#2A2A2D', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#9CA3AF', mutedDark: '#D4D4D8A6' },
  red:    { stroke: '#EF4444', fillLight: '#FDE8E8', fillDark: '#34211F', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
  orange: { stroke: '#F97316', fillLight: '#FEF0E0', fillDark: '#342A20', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
  yellow: { stroke: '#EAB308', fillLight: '#FDF8E1', fillDark: '#34301F', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
  green:  { stroke: '#22C55E', fillLight: '#E4F9EC', fillDark: '#203427', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
  cyan:   { stroke: '#06B6D4', fillLight: '#E0F5FA', fillDark: '#203035', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
  blue:   { stroke: '#3B82F6', fillLight: '#E8F0FE', fillDark: '#202636', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
  purple: { stroke: '#A855F7', fillLight: '#F3E8FE', fillDark: '#2A2036', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
  pink:   { stroke: '#EC4899', fillLight: '#FDE8F2', fillDark: '#34202A', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
  gray:   { stroke: '#9CA3AF', fillLight: '#F3F4F6', fillDark: '#232326', textLight: '#18181B', textDark: '#D4D4D8', mutedLight: '#18181B99', mutedDark: '#D4D4D8A6' },
}

export const DEFAULT_CARD_WIDTH = 364
export const DEFAULT_CARD_HEIGHT = 200
export const CARD_HEADER_HEIGHT = 36
export const DEFAULT_CARD_CONTENT = '[{"type":"heading","props":{"level":2},"content":[]}]'

export const COLLAPSED_CARD_HEIGHT = 80
export const PROXIMITY_THRESHOLD = 60

// ─── 文本注释节点 (Text Annotation Node) ───
// 画布级文字标注，不进入卡片库，内容内联存储在节点 data 中。
export type AnnotationFontSize = 'sm' | 'md' | 'lg' | 'xl'
export type AnnotationAlign = 'left' | 'center' | 'right'

export const ANNOTATION_FONT_SIZES: Record<AnnotationFontSize, number> = {
  sm: 12,
  md: 14,
  lg: 18,
  xl: 24,
}

export const DEFAULT_ANNOTATION_WIDTH = 200
export const DEFAULT_ANNOTATION_HEIGHT = 28
// 单段落 BlockNote 文档（空段落）
export const DEFAULT_ANNOTATION_CONTENT = '[{"type":"paragraph","content":[]}]'

import type { FrameLayout } from '../components/canvas/utils/frameLayouts'

export interface LayoutSnapshot {
  localX: number
  localY: number
  width?: number
  height?: number
}

export interface MediaNodeData extends Record<string, unknown> {
  url: string
  type: 'image' | 'video' | 'embed'
  name?: string
  assetId?: string
  mimeType?: string
  width?: number
  height?: number
  durationMs?: number
  posterUrl?: string
  variants?: Array<{ width: number; url: string }>
}

export interface TextAnnotationNodeData extends Record<string, unknown> {
  label?: string
  /** 单段落 BlockNote 文档 JSON 字符串 */
  content: string
  fontSize: AnnotationFontSize
  align: AnnotationAlign
  color: CardColor
  width?: number
  height?: number
}

export interface CardRowMembership {
  id: string
  index: number
  collapsed: boolean
  annotation?: string
}

export interface CardNodeData extends Record<string, unknown> {
  cardId: string
  color: CardColor
  width?: number
  lightWidth?: number
  heightBeforeShrink?: number
  height?: number
  fixedHeight?: boolean
  collapsed?: boolean
  prevHeight?: number
  thought?: 'auto' | 'open'
  stack?: { id: string; index: number }
  row?: CardRowMembership
  detachedRowAnnotation?: string
  annotationText?: string
  frameId?: string
  frameLayout?: FrameLayout
  localX?: number
  localY?: number
  layoutSnapshots?: Partial<Record<FrameLayout, LayoutSnapshot>>
}
export const FIXED_CARD_HEIGHT = 280
export const MIN_AUTO_CARD_HEIGHT = 120
export const MAX_AUTO_CARD_HEIGHT = 6000

/** 剪藏卡片的内容类型；文章卡仍是普通文本卡，网页/视频卡使用封面标题摘要外观。 */
export type CardContentKind = 'article' | 'web' | 'video'

export type CardLayout = 'wide' | 'standard' | 'square'

export const CARD_LAYOUTS: Record<CardLayout, { label: string; width: number; height: number }> = {
  wide: { label: '长条', width: 400, height: 160 },
  standard: { label: '圆角', width: 200, height: 208 },
  square: { label: '方形', width: 240, height: 240 },
}

export interface CardShapeProps {
  w: number
  h: number
  cardId: string
  content?: string
  title?: string
  color?: CardColor
  createdAt?: number
}
