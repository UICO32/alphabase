// tiny-embed-27m 使用 BERT WordPiece，单条输入上限 512 tokens；
// 中文按单字切分，500 字符加 [CLS]/[SEP] 可稳定落在上限内。
const MAX_PASSAGE_LENGTH = 500

export interface EmbeddingPassage {
  blockId: string
  text: string
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

function plainText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(plainText).join('')
  const item = asRecord(content)
  if (!item) return ''
  if (typeof item.text === 'string') return item.text
  if (item.type === 'hardBreak') return '\n'
  if (Array.isArray(item.rows)) {
    return item.rows.map(row => {
      const cells = asRecord(row)?.cells
      return Array.isArray(cells) ? cells.map(plainText).join(' ').trim() : ''
    }).filter(Boolean).join('\n')
  }
  return plainText(item.content)
}

export type OcrResult = {
  width: number
  height: number
  lines: Array<{ text: string; x: number; y: number; width: number; height: number }>
}

export interface ContentProjection {
  blocks: EmbeddingPassage[]
  images: Array<{ blockId: string; media: string }>
}

// Keep the readable text, image references and navigation anchors separate from editor metadata.
export function projectContent(blocksJson: string): ContentProjection {
  const blocks: EmbeddingPassage[] = []
  const images: ContentProjection['images'] = []
  function visit(children: unknown): void {
    if (!Array.isArray(children)) return
    for (const child of children) {
      const entry = asRecord(child)
      if (!entry) continue
      const blockId = typeof entry.id === 'string' ? entry.id : ''
      const props = asRecord(entry.props)
      const text = (plainText(entry.content) || plainText(props?.caption) || plainText(props?.code)).trim()
      if (text) blocks.push({ blockId, text })
      const urls = entry.type === 'imageRow' ? parseList(props?.urlsJson) : entry.type === 'image' ? [props?.url] : []
      for (const media of urls) {
        if (typeof media === 'string' && /^(hepta-media:\/\/|media\/)/i.test(media)) images.push({ blockId, media })
      }
      if (entry.type === 'imageRow') {
        const captions = parseList(props?.captionsJson).join('\n').trim()
        if (captions) blocks.push({ blockId, text: captions })
      }
      visit(entry.children)
    }
  }
  try {
    const raw = JSON.parse(blocksJson)
    if (Array.isArray(raw)) visit(raw)
    else if (typeof raw === 'string') blocks.push({ blockId: '', text: raw })
  } catch {
    if (blocksJson) blocks.push({ blockId: '', text: blocksJson })
  }
  return { blocks, images }
}

function parseList(value: unknown): string[] {
  if (typeof value !== 'string') return []
  try {
    const list = JSON.parse(value)
    return Array.isArray(list) ? list.filter(item => typeof item === 'string') : []
  } catch { return [] }
}

export function splitPassages(blocks: EmbeddingPassage[]): EmbeddingPassage[] {
  const passages: EmbeddingPassage[] = []
  for (const { blockId, text } of blocks) {
    if (!blockId) continue
    for (let start = 0; start < text.length;) {
      let end = Math.min(start + MAX_PASSAGE_LENGTH, text.length)
      if (end < text.length) {
        const boundary = Math.max(text.lastIndexOf('\n', end), text.lastIndexOf(' ', end))
        if (boundary > start + MAX_PASSAGE_LENGTH * 0.7) end = boundary
        const lastCodeUnit = text.charCodeAt(end - 1)
        if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) end--
      }
      const part = text.slice(start, end).trim()
      if (part) passages.push({ blockId, text: part })
      start = end
    }
  }
  return passages
}

export function extractEmbeddingPassages(blocksJson: string): EmbeddingPassage[] {
  return splitPassages(projectContent(blocksJson).blocks)
}

export function imageAnchor(media: string): string {
  return 'ocr:' + media
}
