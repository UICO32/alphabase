import { memo, useState, useLayoutEffect, useCallback, useRef, useEffect, useSyncExternalStore, useContext } from 'react'
import { useReactFlow, NodeResizeControl, type NodeProps } from '@xyflow/react'
import type { Node } from '@xyflow/react'
import { ArrowUpRight, Trash2, AlignLeft, AlignCenter, AlignRight } from 'lucide-react'
import { connectionMediator } from './utils/connectionMediator'
import { useFrameInteraction } from './utils/frameInteraction'
import { MultiSelectContext } from './utils/multiSelectContext'
import { CardHandles } from './card/CardHandles'
import { AnnotationEditor, type AnnotationEditorHandle } from '../editor/AnnotationEditor'
import { useThemeStore } from '../../stores/themeStore'
import {
  ANNOTATION_FONT_SIZES,
  DEFAULT_ANNOTATION_HEIGHT,
  type CardColor,
  type TextAnnotationNodeData,
  type AnnotationFontSize,
  type AnnotationAlign,
} from '../../types/card'
import { createHeightBatcher } from './heightBatcher'
import { normalizeAnnotationContent } from '../../utils/annotationContent'

type TextAnnotationNodeType = Node<TextAnnotationNodeData, 'text'>

const TEXT_COLORS: Record<CardColor, { name: string; light: string; dark: string }> = {
  white:  { name: '默认', light: 'var(--fg-primary)', dark: 'var(--fg-primary)' },
  red:    { name: '红色', light: '#c62d39', dark: '#ff8585' },
  orange: { name: '橙色', light: '#b4490a', dark: '#ffab69' },
  yellow: { name: '黄色', light: '#936700', dark: '#facc45' },
  green:  { name: '绿色', light: '#16804a', dark: '#66d99a' },
  cyan:   { name: '青色', light: '#087889', dark: '#57d5df' },
  blue:   { name: '蓝色', light: '#2563d9', dark: '#80b2ff' },
  purple: { name: '紫色', light: '#833bc4', dark: '#c89aff' },
  pink:   { name: '粉色', light: '#bd3377', dark: '#fa8bc2' },
  gray:   { name: '灰色', light: '#666d78', dark: '#adb5c2' },
}

const FONT_SIZE_ORDER: AnnotationFontSize[] = ['sm', 'md', 'lg', 'xl']
const MIN_ANNOTATION_WIDTH = 28
const MAX_ANNOTATION_WIDTH = 720
const ANNOTATION_PADDING_X = 10
const ALIGN_OPTIONS: { value: AnnotationAlign; Icon: typeof AlignLeft; title: string }[] = [
  { value: 'left', Icon: AlignLeft, title: 'Align left' },
  { value: 'center', Icon: AlignCenter, title: 'Align center' },
  { value: 'right', Icon: AlignRight, title: 'Align right' },
]

function getNextFontSize(current: AnnotationFontSize): AnnotationFontSize {
  const idx = FONT_SIZE_ORDER.indexOf(current)
  return FONT_SIZE_ORDER[(idx + 1) % FONT_SIZE_ORDER.length]
}

export const TextAnnotationNode = memo(({ id, data, selected, dragging }: NodeProps<TextAnnotationNodeType>) => {
  // 多选状态由画布统一计算（context），多选时隐藏自身选中态
  const multiSelected = useContext(MultiSelectContext)
  const showSelected = selected && !multiSelected
  const { setNodes, setEdges } = useReactFlow()
  const isDarkMode = useThemeStore(s => s.isDarkMode)
  const [isEditing, setIsEditing] = useState(false)
  const editorRef = useRef<AnnotationEditorHandle>(null)
  const nodeRef = useRef<HTMLDivElement>(null)
  const measuredHeightRef = useRef<number>(data.height ?? DEFAULT_ANNOTATION_HEIGHT)

  const color: CardColor = data.color ?? 'white'
  const fontSize: AnnotationFontSize = data.fontSize ?? 'md'
  const align: AnnotationAlign = data.align ?? 'left'

  // ── 连接状态订阅（复刻 CardNode 模式）──
  const isConnecting = useSyncExternalStore(
    connectionMediator.subscribe.bind(connectionMediator),
    connectionMediator.isConnecting.bind(connectionMediator),
  )
  const isConnectingSource = useSyncExternalStore(
    (fn) => connectionMediator.subscribeCard(id, fn),
    () => connectionMediator.isConnectingFrom(id),
  )
  const isConnectionTarget = isConnecting && !isConnectingSource
  const isNearbyTarget = useSyncExternalStore(
    (fn) => connectionMediator.subscribeCard(id, fn),
    () => connectionMediator.getNearbyTarget() === id,
  )

  // ── autoEdit：工具放置后自动进入编辑态（参考 CardNode isAutoEdit 模式）──
  const isAutoEdit = useFrameInteraction((s) => s.autoEditAnnoId === id)
  useLayoutEffect(() => {
    if (!isAutoEdit) return
    setIsEditing(true)
    useFrameInteraction.setState({ autoEditAnnoId: null })
  }, [isAutoEdit])

  const handleFocus = useCallback(() => {
    setIsEditing(true)
    // 输入时不保留画布选区，点空白失焦不会闪出选中框。
    setNodes(nodes => nodes.some(n => n.selected)
      ? nodes.map(n => n.selected ? { ...n, selected: false } : n)
      : nodes)
  }, [setNodes])

  const handleFinish = useCallback(() => {
    setNodes(nodes => nodes.map(n => n.id === id ? { ...n, selected: true } : n))
  }, [id, setNodes])

  // React Flow may prevent the pane's pointerdown default, so relying on the
  // browser to blur the textarea leaves empty annotations behind. Blur from a
  // capture listener before the canvas handles the same pointer event.
  useEffect(() => {
    if (!isEditing) return
    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && nodeRef.current?.contains(target)) return
      editorRef.current?.blur()
    }
    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
  }, [isEditing])

  // ── 自动撑高：监听内容区高度变化写入 data.height（参考 CardNode MiniCard 模式）──
  useEffect(() => {
    const el = nodeRef.current
    if (!el) return
    const heightBatcher = createHeightBatcher({
      initialHeight: measuredHeightRef.current,
      threshold: 4,
      onCommit: (height) => {
        measuredHeightRef.current = height
        setNodes(nds => nds.map(n =>
          n.id === id ? { ...n, data: { ...n.data, height } } : n
        ))
      },
    })
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const measuredH = Math.round(entry.borderBoxSize[0].blockSize)
        if (measuredH < 10) return
        heightBatcher.schedule(measuredH)
      }
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      heightBatcher.dispose()
    }
  }, [id, setNodes])

  const handleFitText = useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    if (multiSelected || isConnecting) return
    const textWidth = editorRef.current?.measureWidth()
    if (!textWidth) return
    const width = Math.min(MAX_ANNOTATION_WIDTH, Math.max(MIN_ANNOTATION_WIDTH, textWidth + ANNOTATION_PADDING_X * 2 + 1))
    setNodes(nodes => nodes.map(n => n.id === id
      ? { ...n, width, height: undefined, data: { ...n.data, width } }
      : n))
  }, [id, isConnecting, multiSelected, setNodes])

  const handleNodeClick = useCallback((e: React.MouseEvent) => {
    if (!isConnectionTarget && !isNearbyTarget) return
    e.stopPropagation()
    const preview = connectionMediator.getPreviewCandidate()
    if (preview?.targetNodeId === id) connectionMediator.complete(id, preview.targetHandleId)
  }, [isConnectionTarget, isNearbyTarget, id])

  const handleStartConnection = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    connectionMediator.start(id, 'top')
  }, [id])

  const updateData = useCallback((patch: Partial<TextAnnotationNodeData>) => {
    setNodes(nds => nds.map(n => n.id === id ? { ...n, data: { ...n.data, ...patch } } : n))
  }, [id, setNodes])

  const handleFontSizeToggle = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    updateData({ fontSize: getNextFontSize(fontSize) })
  }, [fontSize, updateData])

  const handleAlignChange = useCallback((newAlign: AnnotationAlign) => {
    updateData({ align: newAlign })
  }, [updateData])

  const handleColorChange = useCallback((newColor: CardColor) => {
    updateData({ color: newColor })
  }, [updateData])

  const handleDelete = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    setNodes(nds => nds.filter(n => n.id !== id))
    setEdges(eds => eds.filter(e => e.source !== id && e.target !== id))
  }, [id, setNodes, setEdges])

  const handleEditorBlur = useCallback((finalContent: string) => {
    setIsEditing(false)
    const normalized = normalizeAnnotationContent(finalContent)
    if (normalized.isEmpty) {
      setNodes(nds => nds.filter(n => n.id !== id))
      setEdges(eds => eds.filter(edge => edge.source !== id && edge.target !== id))
      return
    }
    if (normalized.content !== finalContent) updateData({ content: normalized.content })
  }, [id, setEdges, setNodes, updateData])

  const showToolbar = showSelected && !isEditing && !isConnecting && !dragging
  const fontPx = ANNOTATION_FONT_SIZES[fontSize]
  const theme = isDarkMode ? 'dark' : 'light'
  const textColor = (TEXT_COLORS[color] ?? TEXT_COLORS.white)[theme]

  return (
    <div
      ref={nodeRef}
      className={`text-anno-node relative ${isEditing ? 'text-anno-node--editing' : ''}`}
      data-selected={showSelected}
      data-connecting={isConnecting}
      style={{ padding: `7px ${ANNOTATION_PADDING_X}px`, minWidth: MIN_ANNOTATION_WIDTH }}
      onClick={handleNodeClick}
      onDoubleClick={handleFitText}
      onContextMenu={(e) => e.preventDefault()}
    >
      {!multiSelected && !isConnecting && (
        <NodeResizeControl
          position="right"
          resizeDirection="horizontal"
          minWidth={MIN_ANNOTATION_WIDTH}
          maxWidth={MAX_ANNOTATION_WIDTH}
          autoScale={false}
          style={{ width: 14, height: '100%', background: 'transparent', border: 'none' }}
          className="text-anno-resize nopan"
          onResizeEnd={(_, params) => updateData({ width: Math.round(params.width) })}
        />
      )}

      {showToolbar && (
        <div
          className="ui-floating-surface ui-floating-content nodrag nopan"
          onClick={event => event.stopPropagation()}
          onDoubleClick={event => event.stopPropagation()}
          data-side="top"
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 8px)',
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '4px 6px',
            borderRadius: 8,
            whiteSpace: 'nowrap',
          }}
        >
          {/* 字号切换 */}
          <button
            onClick={handleFontSizeToggle}
            className="action-icon-btn"
            style={{ width: 26, height: 24, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}
            title={`字号 ${fontSize.toUpperCase()}`}
          >
            {fontPx}
          </button>

          <div style={{ width: 1, height: 14, background: isDarkMode ? '#3f3f46' : '#e4e4e7' }} />

          {/* 对齐 */}
          {ALIGN_OPTIONS.map(({ value, Icon, title }) => (
            <button
              key={value}
              onClick={(e) => { e.stopPropagation(); handleAlignChange(value) }}
              className="action-icon-btn"
              style={{
                width: 24, height: 24, cursor: 'pointer',
                background: align === value ? 'var(--surface-card-active, rgba(99,102,241,0.12))' : 'transparent',
                color: align === value ? 'var(--accent-blue, #3b82f6)' : undefined,
              }}
              title={title}
            >
              <Icon size={13} />
            </button>
          ))}

          <div style={{ width: 1, height: 14, background: isDarkMode ? '#3f3f46' : '#e4e4e7' }} />

          {/* 色板：小圆点 */}
          <ColorDotPicker color={color} theme={theme} onChange={handleColorChange} />

          <div style={{ width: 1, height: 14, background: isDarkMode ? '#3f3f46' : '#e4e4e7' }} />

          {/* 发起连接 */}
          <button
            onClick={handleStartConnection}
            className="action-icon-btn"
            style={{ width: 24, height: 24, cursor: 'pointer' }}
            title="发起连接"
          >
            <ArrowUpRight size={13} />
          </button>

          {/* 删除 */}
          <button
            onClick={handleDelete}
            className="action-icon-btn"
            style={{ width: 24, height: 24, cursor: 'pointer', color: 'var(--destructive, #ef4444)' }}
            title="删除注释"
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}

      <div style={{
        ['--anno-font-size' as string]: `${fontPx}px`,
        color: textColor,
        fontWeight: color === 'white' ? undefined : 500,
      }}>
        <AnnotationEditor
          ref={editorRef}
          content={data.content}
          align={align}
          editable={isEditing}
          onChange={(newContent) => updateData({ content: newContent })}
          onFocus={handleFocus}
          onFinish={handleFinish}
          onBlur={handleEditorBlur}
        />
      </div>

      <CardHandles />
    </div>
  )
})

TextAnnotationNode.displayName = 'TextAnnotationNode'

// ── 色板小圆点选择器 ──
const ColorDotPicker = memo(function ColorDotPicker({
  color,
  theme,
  onChange,
}: {
  color: CardColor
  theme: 'light' | 'dark'
  onChange: (c: CardColor) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ position: 'relative' }}>
      <button
        onClick={(e) => { e.stopPropagation(); setOpen(v => !v) }}
        className="action-icon-btn"
        style={{ width: 24, height: 24, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
        title="颜色"
      >
        <span style={{
          display: 'block',
          width: 12, height: 12, borderRadius: '50%',
          backgroundColor: (TEXT_COLORS[color] ?? TEXT_COLORS.white)[theme],
          flexShrink: 0,
        }} />
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 'var(--z-dropdown)' }} onClick={(e) => { e.stopPropagation(); setOpen(false) }} />
          <div className="ui-floating-surface ui-floating-content" data-side="bottom" style={{
            position: 'absolute',
            top: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'grid',
            gridTemplateColumns: 'repeat(5, 1fr)',
            gap: 6,
            padding: 6,
            borderRadius: 8,
            width: 110,
          }}>
            {(Object.keys(TEXT_COLORS) as CardColor[]).map((c) => (
              <button
                key={c}
                onClick={(e) => { e.stopPropagation(); onChange(c); setOpen(false) }}
                style={{
                  width: 14, height: 14, borderRadius: '50%',
                  backgroundColor: TEXT_COLORS[c][theme],
                  border: color === c ? '2px solid #fff' : '2px solid transparent',
                  boxShadow: color === c ? `0 0 0 1.5px ${TEXT_COLORS[c][theme]}` : 'none',
                  cursor: 'pointer',
                }}
                title={TEXT_COLORS[c].name}
                aria-pressed={color === c}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
})

