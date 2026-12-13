/**
 * Converts BlockNote JSON blocks array to preview HTML.
 * Prioritizes BlockNote native serialization (createInternalHTMLSerializer)
 * to produce DOM-identical structure to the editor, falling back to
 * hand-written HTML for compatibility.
 */

import { BlockNoteEditor, createInternalHTMLSerializer } from '@blocknote/core'
import { cardSchema } from '../components/editor/blocknoteSchema'

// ─── Native BlockNote serialization (headless editor singleton) ───

let headlessEditor: BlockNoteEditor | null = null
function getHeadlessEditor(): BlockNoteEditor | null {
  if (headlessEditor) return headlessEditor
  try {
    headlessEditor = BlockNoteEditor.create({ schema: cardSchema as any, _headless: true } as any)
    return headlessEditor
  } catch (e) {
    console.warn('[renderBlocks] headless editor 创建失败，回退到手写渲染器', e)
    return null
  }
}

function renderBlocksToHTMLNative(content: string): string | null {
  try {
    const editor = getHeadlessEditor()
    if (!editor) return null
    const blocks = JSON.parse(content)
    if (!Array.isArray(blocks) || blocks.length === 0) return ''
    const serializer = createInternalHTMLSerializer(editor.pmSchema, editor as any)
    return serializer.serializeBlocks(blocks as any, {})
  } catch (e) {
    console.warn('[renderBlocks] 原生 HTML 生成失败，回退到手写渲染器', e)
    return null
  }
}

// ─── Legacy hand-written HTML renderer (fallback) ───

const BLOCK_STYLE = 'padding:3px 0;margin:0;line-height:1.5'
const FONT =
  "font-family:Inter,'SF Pro Display',-apple-system,BlinkMacSystemFont,'Open Sans','Segoe UI',Roboto,Oxygen,Ubuntu,Cantarell,'Fira Sans','Droid Sans','Helvetica Neue',sans-serif"
const CODE_FONT = "font-family:ui-monospace,'SF Mono',Monaco,'Cascadia Code',Consolas,monospace"

const BN_TEXT_COLORS: Record<string, string> = {
  default: 'inherit',
  gray: '#9b9a97',
  brown: '#64473a',
  red: '#e03e3e',
  orange: '#d9730d',
  yellow: '#dfab01',
  green: '#4d6461',
  blue: '#0b6e99',
  purple: '#6940a5',
  pink: '#ad1a72',
}

const BN_BG_COLORS: Record<string, string> = {
  default: 'transparent',
  gray: '#ebeced',
  brown: '#e9e5e3',
  red: '#fbe4e4',
  orange: '#f6e9d9',
  yellow: '#fbf3db',
  green: '#ddedea',
  blue: '#ddebf1',
  purple: '#eae4f2',
  pink: '#f4dfeb',
}

function preprocessBlocks(blocks: Record<string, unknown>[]): Record<string, unknown>[] {
  let counter = 1
  return blocks.map((b) => {
    const type = b.type as string
    if (type === 'numberedListItem') {
      const result = { ...b, _numIndex: counter }
      counter++
      return result
    }
    counter = 1
    return b
  })
}

const BULLET_CHARS = ['•', '◦', '▪']

function renderMediaLink(url: string | undefined, name: string | undefined): string {
  if (!url) return ''
  return `<a href="${escapeHTML(url)}" style="color:inherit;text-decoration:underline">${escapeHTML(name || url)}</a>`
}

function renderMediaWrapper(cs: string, mediaHtml: string, caption: string | undefined, renderedChildren: string): string {
  const cap = caption
    ? `<p style="font-size:0.85em;opacity:0.6;${cs}">${escapeHTML(caption)}</p>`
    : ''
  return `<div style="${cs}">${mediaHtml}${cap}</div>${renderedChildren}`
}

function renderBlock(block: Record<string, unknown>, depth = 0): string {
  const type = block.type as string
  const props = (block.props as Record<string, unknown>) || {}
  const rawContent = block.content
  const contentArray = Array.isArray(rawContent) ? (rawContent as unknown[]) : undefined
  const rawChildren = (block.children as unknown[]) || undefined
  const childrenArray = rawChildren
    ? preprocessBlocks(rawChildren as Record<string, unknown>[])
    : undefined

  const renderedContent = contentArray
    ? contentArray.map((c) => renderInlineContent(c as Record<string, unknown>)).join('')
    : ''
  const renderedChildren = childrenArray
    ? childrenArray.map((c) => renderBlock(c as Record<string, unknown>, depth + 1)).join('')
    : ''

  const textAlign = (props.textAlignment as string) || undefined
  const alignStyle = textAlign && textAlign !== 'left' ? `text-align:${textAlign};` : ''
  const cs = `${BLOCK_STYLE};${FONT};${alignStyle}`

  switch (type) {
    case 'heading': {
      const level = (props.level as number) || 2
      const sizes: Record<number, string> = { 1: '3em', 2: '2em', 3: '1.3em' }
      return `<h${level} style="font-size:${sizes[level] || '1.3em'};font-weight:700;${BLOCK_STYLE};${FONT}">${renderedContent}</h${level}>${renderedChildren}`
    }

    case 'paragraph':
      return `<p style="${cs}">${renderedContent || '<br />'}</p>${renderedChildren}`

    case 'quote':
      return `<blockquote style="${cs};border-left:3px solid var(--line-default);padding-left:12px;margin:0;color:var(--fg-secondary);font-style:italic">${renderedContent || '<br />'}</blockquote>${renderedChildren}`

    case 'codeBlock': {
      const lang = (props.language as string) || 'text'
      return `<pre style="${BLOCK_STYLE};margin:0;background:var(--surface-panel);border-radius:8px;padding:24px;overflow-x:auto"><code class="language-${escapeHTML(lang)}" style="${CODE_FONT};font-size:0.875em;line-height:1.6;color:var(--fg-primary);tab-size:2;-moz-tab-size:2">${renderedContent || ''}</code></pre>${renderedChildren}`
    }

    case 'bulletListItem': {
      const bullet = BULLET_CHARS[Math.min(depth, BULLET_CHARS.length - 1)]
      const inner = renderedContent || ''
      const nested = renderedChildren ? `<div style="margin-left:1.5em">${renderedChildren}</div>` : ''
      return `<div style="${cs};display:flex;gap:0.5em"><span style="flex-shrink:0">${bullet}</span><div style="min-width:0;width:100%">${inner}</div></div>${nested}`
    }

    case 'numberedListItem': {
      const idx = (block as Record<string, unknown>)._numIndex as number || 1
      const inner = renderedContent || ''
      const nested = renderedChildren ? `<div style="margin-left:1.5em">${renderedChildren}</div>` : ''
      return `<div style="${cs};display:flex;gap:0.5em"><span style="flex-shrink:0">${idx}.</span><div style="min-width:0;width:100%">${inner}</div></div>${nested}`
    }

    case 'checkListItem': {
      const checked = !!props.checked
      const inner = renderedContent || '<br />'
      const nested = renderedChildren ? `<div style="margin-left:1.5em">${renderedChildren}</div>` : ''
      const textStyle = checked ? 'text-decoration:line-through' : ''
      const boxStyle = 'display:inline-block;width:20px;height:20px;min-width:20px;flex-shrink:0;border-radius:4px;margin-inline-end:8px;vertical-align:middle;line-height:20px;text-align:center;font-size:14px;font-weight:700'
      const box = checked
        ? `<span style="${boxStyle};background:var(--brand);border:2px solid var(--brand);color:var(--fg-inverse)">✓</span>`
        : `<span style="${boxStyle};background:var(--surface-card);border:2px solid var(--line-default);color:transparent">✓</span>`
      return `<div style="${cs};display:flex;align-items:center;width:100%">${box}<div style="min-width:0;flex:1"><span style="${textStyle}">${inner}</span></div></div>${nested}`
    }

    case 'image': {
      const url = props.url as string
      const caption = props.caption as string | undefined
      const previewWidth = props.previewWidth as number | undefined
      const widthStyle = previewWidth ? `width:${previewWidth}px;` : 'max-width:100%;'
      const img = url
        ? `<img src="${escapeHTML(url)}" style="${widthStyle}height:auto;border-radius:6px;display:block;margin:4px 0" />`
        : ''
      const cap = caption
        ? `<p style="font-size:0.85em;opacity:0.6;${cs}">${escapeHTML(caption)}</p>`
        : ''
      return `<div style="${cs}">${img}${cap}</div>${renderedChildren}`
    }

    case 'imageRow': {
      const urlsJson = props.urlsJson as string
      const captionsJson = props.captionsJson as string
      const urls: string[] = urlsJson ? JSON.parse(urlsJson) : []
      const captions: string[] = captionsJson ? JSON.parse(captionsJson) : []
      if (urls.length === 0) return renderedChildren
      const images = urls.map((url, i) => {
        const img = `<img src="${escapeHTML(url)}" style="flex:1;min-width:0;max-width:100%;height:auto;border-radius:6px;display:block" />`
        const cap = captions[i]
          ? `<p style="font-size:0.75em;opacity:0.6;margin:2px 0 0 0;text-align:center">${escapeHTML(captions[i]!)}</p>`
          : ''
        return `<div style="flex:1;min-width:0">${img}${cap}</div>`
      }).join('')
      return `<div style="${cs};display:flex;gap:8px;align-items:flex-start">${images}</div>${renderedChildren}`
    }

    case 'video': {
      const url = props.url as string
      const showPreview = props.showPreview !== false
      const mediaHtml = url && showPreview
        ? `<video src="${escapeHTML(url)}" controls style="max-width:100%;border-radius:6px;display:block;margin:4px 0;height:auto" />`
        : renderMediaLink(url, props.name as string)
      return renderMediaWrapper(cs, mediaHtml, props.caption as string | undefined, renderedChildren)
    }

    case 'audio': {
      const url = props.url as string
      const showPreview = props.showPreview !== false
      const mediaHtml = url && showPreview
        ? `<audio src="${escapeHTML(url)}" controls style="display:block;margin:4px 0;width:100%" />`
        : renderMediaLink(url, props.name as string)
      return renderMediaWrapper(cs, mediaHtml, props.caption as string | undefined, renderedChildren)
    }

    case 'file': {
      const url = props.url as string
      const name = (props.name as string) || ''
      const linkHtml = url
        ? `<a href="${escapeHTML(url)}" style="color:inherit;text-decoration:underline">${escapeHTML(name || url)}</a>`
        : escapeHTML(name) || '[File]'
      return renderMediaWrapper(cs, linkHtml, props.caption as string | undefined, renderedChildren)
    }

    case 'table': {
      const tc = block.content as Record<string, unknown> | undefined
      if (!tc || tc.type !== 'tableContent') return renderedChildren
      return renderTable(tc) + renderedChildren
    }

    default:
      return renderedContent
        ? `<div style="${cs}">${renderedContent}</div>${renderedChildren}`
        : renderedChildren
  }
}

function renderTable(tc: Record<string, unknown>): string {
  const headerRows = (tc.headerRows as number) || 0
  const headerCols = (tc.headerCols as number) || 0
  const rows = (tc.rows as { cells: unknown[] }[]) || []

  let html = '<div style="overflow-x:auto;margin:6px 0"><table style="border-collapse:collapse;width:100%;font-size:inherit;line-height:1.5">'

  for (let r = 0; r < rows.length; r++) {
    html += '<tr>'
    const cells = rows[r].cells || []
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c]
      let cellContent: unknown[]
      let cellProps: Record<string, unknown> = {}
      let colspan = 1
      let rowspan = 1

      if (Array.isArray(cell)) {
        cellContent = cell
      } else if (cell && typeof cell === 'object') {
        const tcCell = cell as Record<string, unknown>
        const cp = (tcCell.props as Record<string, unknown>) || {}
        cellContent = (tcCell.content as unknown[]) || []
        cellProps = cp
        colspan = (cp.colspan as number) || 1
        rowspan = (cp.rowspan as number) || 1
      } else {
        cellContent = []
      }

      const isHeader = r < headerRows || c < headerCols
      const tag = isHeader ? 'th' : 'td'
      const rendered = cellContent.map((ci) => renderInlineContent(ci as Record<string, unknown>)).join('')

      const bg = cellProps.backgroundColor
      const fg = cellProps.textColor
      const align = cellProps.textAlignment as string | undefined

      const style = [
        'border:1px solid var(--line-default)',
        'padding:6px 10px',
        'text-align:left',
        `font-weight:${isHeader ? '600' : '400'}`,
        bg && bg !== 'default' ? `background-color:${bg}` : '',
        fg && fg !== 'default' ? `color:${fg}` : '',
        align ? `text-align:${align}` : '',
        'font-size:inherit',
        'line-height:1.5',
      ]
        .filter(Boolean)
        .join(';')

      const attrs = [
        colspan > 1 ? `colspan="${colspan}"` : '',
        rowspan > 1 ? `rowspan="${rowspan}"` : '',
      ]
        .filter(Boolean)
        .join(' ')

      html += `<${tag} style="${style}" ${attrs}>${rendered || '<br />'}</${tag}>`
    }
    html += '</tr>'
  }

  html += '</table></div>'
  return html
}

function renderInlineContent(node: Record<string, unknown>): string {
  if (node.type === 'text') {
    let text = escapeHTML((node.text as string) || '')
    // Preserve spaces: convert multiple spaces to &nbsp; pattern
    text = text.replace(/  +/g, (match) => {
      const len = match.length
      return ' '.repeat(len - 1) + ' '
    })
    const styles = node.styles as Record<string, unknown> | undefined
    if (!styles) return text
    if (styles.code)
      text = `<code style="font-size:0.875em;background:var(--surface-hover);border-radius:3px;padding:0 3px;${CODE_FONT}">${text}</code>`
    if (styles.bold) text = `<strong>${text}</strong>`
    if (styles.italic) text = `<em>${text}</em>`
    if (styles.strike) text = `<s>${text}</s>`
    if (styles.underline) text = `<u>${text}</u>`
    if (styles.textColor) {
      const mapped = BN_TEXT_COLORS[styles.textColor as string] ?? escapeCSS(styles.textColor as string)
      text = `<span style="color:${mapped}">${text}</span>`
    }
    if (styles.backgroundColor) {
      const mapped = BN_BG_COLORS[styles.backgroundColor as string] ?? escapeCSS(styles.backgroundColor as string)
      text = `<span style="background-color:${mapped}">${text}</span>`
    }
    return text
  }
  if (node.type === 'link') {
    const href = escapeHTML((node.href as string) || '')
    const linkContent =
      (node.content as unknown[])
        ?.map((c) => renderInlineContent(c as Record<string, unknown>))
        .join('') || href
    return `<a href="${href}" style="color:var(--fg-link);font-weight:600;text-decoration:none">${linkContent}</a>`
  }
  if (node.type === 'tag') {
    const tagName = ((node.props as { tagName?: string })?.tagName) || ''
    const innerContent = (node.content as unknown[])
      ?.map((c) => renderInlineContent(c as Record<string, unknown>))
      .join('') || escapeHTML(tagName)
    return `<span data-tag-name="${escapeHTML(tagName)}" style="background-color:var(--tag-bg);border-radius:3px;padding:0 3px;color:var(--tag-color);font-weight:500;cursor:pointer;text-decoration:none">${innerContent}</span>`
  }
  if (node.type === 'cardReference') {
    const cardId = ((node.props as { cardId?: string })?.cardId) || ''
    const innerContent = (node.content as unknown[])
      ?.map((c) => renderInlineContent(c as Record<string, unknown>))
      .join('') || ''
    return `<span data-card-id="${escapeHTML(cardId)}" style="background-color:var(--card-ref-bg);border-radius:3px;padding:0 3px;color:var(--card-ref-color);font-weight:500;cursor:pointer;text-decoration:none">${innerContent}</span>`
  }
  return ''
}

function escapeHTML(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeCSS(str: string): string {
  return str.replace(/[^-a-zA-Z0-9#.,%()\s]/g, '')
}

/**
 * BlockNote 原生序列化（createInternalHTMLSerializer）的两个缺口，在此兜底，
 * 行为与 legacy 渲染器对齐：
 * 1) tag/cardReference 的 content 为空时原生输出空 span（文本缺失），
 *    这里用 props.tagName 填充——标签块应始终显示标签名。
 * 2) textColor/backgroundColor 为非预设值（如自定义 hex 色）时原生输出
 *    data-text-color="#ff5500"，而 BlockNote 的 CSS 只覆盖预设色名，
 *    颜色不生效；这里转成内联 style（legacy 渲染器的 escapeCSS 做法）。
 */
const NATIVE_TEXT_COLOR_ATTR = /data-text-color="(?!(?:default|gray|brown|red|orange|yellow|green|blue|purple|pink)")/
const NATIVE_BACKGROUND_COLOR_ATTR = /data-background-color="(?!(?:default|gray|brown|red|orange|yellow|green|blue|purple|pink)")/

/**
 * 只有命中缺口时才做 DOM 往返（DOMParser 解析 + 重新序列化）。
 * 普通卡片占多数，整段 HTML 解析在长卡片上要十几毫秒，没必要每次预览都付。
 */
function needsNativeHTMLPostProcess(html: string): boolean {
  return html.includes('data-tag-name')
    || html.includes('data-card-id')
    || NATIVE_TEXT_COLOR_ATTR.test(html)
    || NATIVE_BACKGROUND_COLOR_ATTR.test(html)
}

function postProcessNativeHTML(html: string): string {
  if (typeof DOMParser === 'undefined') return html
  if (!needsNativeHTMLPostProcess(html)) return html
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-tag-name]:empty'))) {
      el.textContent = el.getAttribute('data-tag-name') || ''
    }
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-text-color]'))) {
      const v = el.getAttribute('data-text-color') || ''
      if (v && v !== 'default' && !(v in BN_TEXT_COLORS) && !el.style.color) {
        el.style.color = v
      }
    }
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-background-color]'))) {
      const v = el.getAttribute('data-background-color') || ''
      if (v && v !== 'default' && !(v in BN_BG_COLORS) && !el.style.backgroundColor) {
        el.style.backgroundColor = v
      }
    }
    return doc.body.innerHTML
  } catch {
    return html
  }
}

function renderBlocksToHTMLLegacy(content: string): string {
  try {
    const blocks = JSON.parse(content)
    if (!Array.isArray(blocks) || blocks.length === 0) return ''
    const preprocessed = preprocessBlocks(blocks as Record<string, unknown>[])
    const inner = preprocessed.map((b) => renderBlock(b)).join('')
    return `<div style="${FONT}">${inner}</div>`
  } catch {
    return content
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br />')
  }
}

export function renderBlocksToHTML(content: string): string {
  if (!content) return ''
  const native = renderBlocksToHTMLNative(content)
  if (native !== null && native !== '') {
    // BlockNote native serializer may discard data-tag-name / data-card-id
    // for custom React inline specs. Fall back to hand-written renderer if
    // content contains these types but the output doesn't.
    const hasCustomInline = content.includes('"type":"tag"') || content.includes('"type":"cardReference"')
    const outputHasAttrs = native.includes('data-tag-name') || native.includes('data-card-id')
    if (!hasCustomInline || outputHasAttrs) {
      return postProcessNativeHTML(native)
    }
  }
  return renderBlocksToHTMLLegacy(content)
}
