import {
  initializeESMDependencies,
  type DefaultInlineContentSchema,
  type DefaultStyleSchema,
  type InlineContent,
  type PartialBlock,
  type StyledText,
} from '@blocknote/core'
import { generateBlockId } from '../../components/editor/utils/pasteBlockIds'
import { readMarkdownFrontmatter } from './frontmatter'

// CommonMark and GFM nodes returned by BlockNote's Markdown parser dependencies.
interface MarkdownNode {
  type: string
  children?: MarkdownNode[]
  value?: string
  depth?: number
  lang?: string | null
  meta?: string | null
  ordered?: boolean | null
  start?: number | null
  checked?: boolean | null
  align?: ('left' | 'center' | 'right' | null)[] | null
  url?: string
  alt?: string | null
  title?: string | null
  identifier?: string
  label?: string | null
  position?: { start: { offset?: number }; end: { offset?: number } }
}

type Text = StyledText<DefaultStyleSchema>
type Inline = InlineContent<DefaultInlineContentSchema, DefaultStyleSchema>
type ResolveImages = (references: string[]) => Promise<Record<string, string>>
type ImageReference = { url: string; alt: string; title?: string | null; raw: string }
type InlinePart = Inline | { type: 'image'; image: ImageReference }

const wikiPattern = /(!?)\[\[([^\]\r\n]+)\]\]|==([^=\r\n]+)==/g
const localImageExtension = /\.(?:apng|avif|bmp|gif|heic|ico|jpe?g|png|svg|tiff?|webp)(?:[?#]|$)/i
const externalImage = /^(?:https?:\/\/|data:image\/(?:apng|avif|bmp|gif|jpe?g|png|webp);base64,)/i
const localImage = /^(?![\\/#]|[a-z][a-z\d+.-]*:).+/i

function text(value: string, styles: Text['styles'] = {}): Text {
  return { type: 'text', text: value, styles }
}

function plainText(parts: InlinePart[]): string {
  return parts.map(part => {
    if (part.type === 'text') return part.text
    if (part.type === 'image') return part.image.alt
    return part.content.map(item => item.text).join('')
  }).join('')
}

function paragraph(content: Inline[] | string): PartialBlock {
  return { type: 'paragraph', content: typeof content === 'string' ? [text(content)] : content }
}

function code(value: string, language: string): PartialBlock {
  return { type: 'codeBlock', props: { language }, content: [text(value)] }
}

function isLinkDestination(url: string): boolean {
  const compact = [...url].filter(char => char > ' ').join('')
  return /^(?:https?:|mailto:|tel:)/i.test(compact) || !/^[a-z][a-z\d+.-]*:/i.test(compact)
}

function assignBlockIds(blocks: PartialBlock[]): void {
  for (const block of blocks) {
    block.id = generateBlockId()
    if (block.children?.length) assignBlockIds(block.children)
  }
}

function walk(node: MarkdownNode, visit: (node: MarkdownNode) => void): void {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

function escapeMathForMarkdown(body: string, ast: MarkdownNode): string {
  if (!body.includes('$')) return body
  const protectedNodes: [number, number][] = []
  walk(ast, node => {
    if (!['code', 'inlineCode', 'html', 'definition', 'image', 'link'].includes(node.type)) return
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start !== undefined && end !== undefined) protectedNodes.push([start, end])
  })

  const math = /^\$\$[ \t]*\r?\n[\s\S]*?^\$\$[ \t]*(?=\r?$)|(?<![\\$])(\${1,2})(?![\s$])[^\r\n]*?(?<![\\\s$])\1(?![\d$])/gm
  let range = 0
  return body.replace(math, (match: string, _delimiter: string | undefined, start: number) => {
    while (protectedNodes[range]?.[1] <= start) range += 1
    const span = protectedNodes[range]
    if (span && span[0] < start + match.length) return match
    const longestTicks = (match.match(/`+/g) ?? []).reduce((longest, run) => Math.max(longest, run.length), 0)
    const ticks = '`'.repeat(longestTicks + 1)
    if (match.includes('\n')) {
      const fence = ticks.padEnd(3, '`')
      return `${fence}math\n${match}\n${fence}`
    }
    return `${ticks}${match}${ticks}`
  })
}

export async function parseMarkdownImport(markdown: string, filename: string, resolveImages?: ResolveImages) {
  const { body, metadata, remainingYaml } = readMarkdownFrontmatter(markdown)
  const { unified, remarkParse, remarkGfm } = await initializeESMDependencies()
  const parser = unified.unified().use(remarkParse.default).use(remarkGfm.default)
  const originalTree: MarkdownNode = parser.parse(body)
  const source = escapeMathForMarkdown(body, originalTree)
  const tree: MarkdownNode = source === body ? originalTree : parser.parse(source)
  const definitions = new Map<string, MarkdownNode>()
  const references = new Set<string>()
  const raw = (node: MarkdownNode) => source.slice(node.position?.start.offset, node.position?.end.offset)

  walk(tree, node => {
    if (node.type === 'definition' && node.identifier && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node)
    }
  })

  function imageReference(node: MarkdownNode): ImageReference | undefined {
    const target = node.type === 'imageReference' ? definitions.get(node.identifier ?? '') : node
    if (!target?.url) return undefined
    return { url: target.url, alt: node.alt ?? '', title: target.title, raw: raw(node) }
  }

  function textParts(node: MarkdownNode, styles: Text['styles']): InlinePart[] {
    const value = node.value ?? ''
    const sourceText = raw(node)
    const parts: InlinePart[] = []
    let previous = 0
    for (const match of value.matchAll(wikiPattern)) {
      const sourceIndex = sourceText.indexOf(match[0])
      if (sourceIndex < 0 || sourceText[sourceIndex - 1] === '\\') continue
      if (match.index > previous) parts.push(text(value.slice(previous, match.index), styles))
      const target = match[2]?.split('|')[0].trim()
      if (match[1] && target && localImageExtension.test(target)) {
        const label = match[2].split('|').slice(1).join('|').trim()
        parts.push({ type: 'image', image: { url: target, alt: label || target, raw: match[0] } })
      } else if (match[3]) {
        parts.push(text(match[3], { ...styles, backgroundColor: 'yellow' }))
      } else {
        parts.push(text(match[0], styles))
      }
      previous = match.index + match[0].length
    }
    if (previous < value.length) parts.push(text(value.slice(previous), styles))
    return parts
  }

  walk(tree, node => {
    if (node.type === 'image' || node.type === 'imageReference') {
      const image = imageReference(node)
      if (image && localImage.test(image.url)) references.add(image.url)
    } else if (node.type === 'text' && node.value?.includes('![[')) {
      for (const part of textParts(node, {})) {
        if (part.type === 'image' && localImage.test(part.image.url)) references.add(part.image.url)
      }
    }
  })
  const resolved = references.size && resolveImages ? await resolveImages([...references]) : {}

  function imageUrl(image: ImageReference): string | undefined {
    if (Object.prototype.hasOwnProperty.call(resolved, image.url) && resolved[image.url]) return resolved[image.url]
    if (externalImage.test(image.url)) return image.url
  }

  function inlines(nodes: MarkdownNode[] = [], styles: Text['styles'] = {}): InlinePart[] {
    return nodes.flatMap((node): InlinePart[] => {
      switch (node.type) {
        case 'text': return textParts(node, styles)
        case 'break': return [text('\n', styles)]
        case 'strong': return inlines(node.children, { ...styles, bold: true })
        case 'emphasis': return inlines(node.children, { ...styles, italic: true })
        case 'delete': return inlines(node.children, { ...styles, strike: true })
        case 'inlineCode': return [text(node.value ?? '', { ...styles, code: true })]
        case 'image':
        case 'imageReference': {
          const image = imageReference(node)
          return image ? [{ type: 'image', image }] : [text(raw(node), styles)]
        }
        case 'link':
        case 'linkReference': {
          const href = node.url ?? definitions.get(node.identifier ?? '')?.url
          if (!href || !isLinkDestination(href)) return [text(raw(node), styles)]
          const content = inlines(node.children, styles)
          // The schema cannot put an inline image inside a link, so keep the target in text.
          if (content.some(item => item.type === 'image')) return [...content, text(` (${href})`, styles)]
          const label = content.map(item => item.type === 'text' ? item : text(plainText([item]), styles))
          return [{ type: 'link', href, content: label.length ? label : [text(href, styles)] }]
        }
        default: return [text(raw(node), styles)]
      }
    })
  }

  function textOnly(parts: InlinePart[]): Inline[] {
    return parts.map(part => {
      if (part.type !== 'image') return part
      const href = imageUrl(part.image)
      return href
        ? { type: 'link', href, content: [text(part.image.alt || part.image.url)] }
        : text(part.image.raw)
    })
  }

  function flow(parts: InlinePart[]): PartialBlock[] {
    const output: PartialBlock[] = []
    let content: Inline[] = []
    for (const part of parts) {
      const url = part.type === 'image' ? imageUrl(part.image) : undefined
      if (part.type === 'image' && url) {
        if (content.length) output.push(paragraph(content))
        content = []
        output.push({
          type: 'image',
          props: { url, name: part.image.alt, caption: part.image.title ?? '' },
        })
      } else {
        content.push(part.type === 'image' ? text(part.image.raw) : part)
      }
    }
    if (content.length) output.push(paragraph(content))
    return output
  }

  function blocks(node: MarkdownNode): PartialBlock[] {
    const children = node.children ?? []
    switch (node.type) {
      case 'root': return children.flatMap(blocks)
      case 'paragraph': return flow(inlines(children))
      case 'heading': {
        const level = node.depth === 1 ? 1 : node.depth === 2 ? 2 : 3
        return [{ type: 'heading', props: { level }, content: textOnly(inlines(children)) }]
      }
      case 'blockquote': {
        const [first, ...rest] = children.flatMap(blocks)
        return first?.type === 'paragraph'
          ? [{ type: 'quote', content: first.content, children: rest }]
          : [{ type: 'quote', children: first ? [first, ...rest] : [] }]
      }
      case 'list': return children.map((item, index) => {
        const [first, ...rest] = (item.children ?? []).flatMap(blocks)
        const itemContent = first?.type === 'paragraph'
          ? { content: first.content, children: rest }
          : { children: first ? [first, ...rest] : [] }
        if (item.checked != null) return { type: 'checkListItem', props: { checked: item.checked }, ...itemContent }
        if (node.ordered) {
          return { type: 'numberedListItem', props: { start: index === 0 ? node.start ?? undefined : undefined }, ...itemContent }
        }
        return { type: 'bulletListItem', ...itemContent }
      })
      case 'table': return [{
        type: 'table',
        content: {
          type: 'tableContent',
          columnWidths: (node.align ?? []).map(() => undefined),
          headerRows: 1,
          rows: children.map(row => ({
            cells: (row.children ?? []).map((cell, column) => ({
              type: 'tableCell' as const,
              props: { backgroundColor: 'default', textColor: 'default', textAlignment: node.align?.[column] ?? 'left' },
              content: textOnly(inlines(cell.children)),
            })),
          })),
        },
      }]
      case 'code': return node.meta ? [paragraph(raw(node).split(/\r?\n/, 1)[0]), code(node.value ?? '', node.lang ?? 'text')] : [code(node.value ?? '', node.lang ?? 'text')]
      case 'footnoteDefinition': return [paragraph(`[^${node.label ?? node.identifier}]:`), ...children.flatMap(blocks)]
      case 'definition': return [paragraph(raw(node))]
      default: return [paragraph(raw(node))]
    }
  }

  const firstHeading = tree.children?.find(node => node.type === 'heading' && node.depth === 1)
  const headingTitle = plainText(inlines(firstHeading?.children)).trim()
  const title = metadata.title?.trim() || headingTitle
    || filename.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim() || filename
  const document = blocks(tree)
  const first = document[0]
  if (first?.type !== 'heading' || first.props?.level !== 1 || tree.children?.[0] !== firstHeading || headingTitle !== title) {
    document.unshift({ type: 'heading', props: { level: 1 }, content: [text(title)] })
  }
  if (remainingYaml) document.splice(1, 0, code(remainingYaml, 'yaml'))
  assignBlockIds(document)

  return {
    title,
    tags: metadata.tags,
    createdAt: metadata.createdAt,
    updatedAt: metadata.updatedAt,
    sourceUrl: metadata.sourceUrl,
    content: JSON.stringify(document),
  }
}
