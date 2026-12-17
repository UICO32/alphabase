import DOMPurify from 'dompurify'

export const EMPTY_CARD_PREVIEW = '<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content" style="opacity:0.5">点击编辑...</p></div>'

const ALLOWED_PREVIEW_URI = /^(?:(?:hepta-media|https?|mailto|tel|data):|[^a-zA-Z]|[^a-zA-Z]javascript:)/i
const SANITIZED_CACHE_LIMIT = 60
const sanitizedPreviewCache = new Map<string, string>()

// 与 BlockNote TableView 的默认列宽和滚动容器一致，保留用户拖动后的列宽。
const DEFAULT_CELL_WIDTH = 120

function restoreTableLayout(table: HTMLTableElement) {
  const firstRow = table.rows[0]
  if (!firstRow) return
  const group = document.createElement('colgroup')
  let totalWidth = 0
  let fixed = true
  for (const cell of firstRow.cells) {
    const widths = cell.getAttribute('colwidth')?.split(',')
    for (let i = 0; i < cell.colSpan; i++) {
      const col = document.createElement('col')
      const width = Number(widths?.[i])
      if (Number.isFinite(width) && width > 0) {
        col.style.width = `${width}px`
        totalWidth += width
      } else {
        totalWidth += DEFAULT_CELL_WIDTH
        fixed = false
      }
      group.append(col)
    }
  }
  table.prepend(group)
  table.style.setProperty('--default-cell-min-width', `${DEFAULT_CELL_WIDTH}px`)
  table.style[fixed ? 'width' : 'minWidth'] = `${totalWidth}px`
  const wrapper = document.createElement('div')
  wrapper.className = 'tableWrapper'
  const inner = document.createElement('div')
  inner.className = 'tableWrapper-inner'
  table.replaceWith(wrapper)
  wrapper.append(inner)
  inner.append(table)
}

/**
 * 预览 HTML 的消毒结果缓存。
 *
 * 预览 HTML 由 renderBlocksToHTML 生成，内容变化后会得到新字符串；缓存按
 * 原始 HTML 做键，同一份 HTML 在卡片预览、弹窗预览、右侧面板之间共享一次
 * DOMPurify 结果。退出编辑后的后台预览生成会先调用这里预热缓存，避免预览
 * 挂载时在主线程重新做一次同步消毒（大卡片约 80ms）。
 */
export function sanitizePreviewHTML(raw: string): string {
  const cached = sanitizedPreviewCache.get(raw)
  if (cached !== undefined) {
    // 刷新插入顺序，维持近似 LRU。
    sanitizedPreviewCache.delete(raw)
    sanitizedPreviewCache.set(raw, cached)
    return cached
  }
  const options = {
    ALLOWED_URI_REGEXP: ALLOWED_PREVIEW_URI,
    ADD_URI_SAFE_ATTR: ['type'],
  }
  let clean: string
  if (raw.includes('<table')) {
    const body = DOMPurify.sanitize(raw, { ...options, ADD_ATTR: ['colwidth'], RETURN_DOM: true }) as HTMLBodyElement
    body.querySelectorAll<HTMLTableElement>('[data-content-type="table"] > table').forEach(restoreTableLayout)
    clean = body.innerHTML
  } else {
    clean = DOMPurify.sanitize(raw, options)
  }
  sanitizedPreviewCache.set(raw, clean)
  if (sanitizedPreviewCache.size > SANITIZED_CACHE_LIMIT) {
    const oldest = sanitizedPreviewCache.keys().next().value
    if (oldest !== undefined) sanitizedPreviewCache.delete(oldest)
  }
  return clean
}
