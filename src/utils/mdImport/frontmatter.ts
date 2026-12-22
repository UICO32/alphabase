interface MarkdownMetadata {
  title?: string
  createdAt?: number
  updatedAt?: number
  sourceUrl?: string
  tags: string[]
}

function scalar(value: string): string {
  const trimmed = value.trim()
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return trimmed
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }
  return trimmed.replace(/\s+#.*$/, '').trimEnd()
}

function addTags(metadata: MarkdownMetadata, value: string): void {
  const list = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  for (const item of list.matchAll(/\s*("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,]+)\s*(?:,|$)/g)) {
    const tag = scalar(item[1]).replace(/^#+/, '').trim()
    if (tag && !metadata.tags.includes(tag)) metadata.tags.push(tag)
  }
}

function timestamp(value: string): number | undefined {
  if (/^(?:\d{10}|\d{13})$/.test(value)) {
    return value.length === 10 ? Number(value) * 1_000 : Number(value)
  }
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : undefined
}

export function readMarkdownFrontmatter(markdown: string) {
  const input = markdown.replace(/^\uFEFF/, '')
  const metadata: MarkdownMetadata = { tags: [] }
  const match = /^---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(input)
  if (match?.index !== 0) return { body: input, metadata, remainingYaml: '' }

  const yaml = match[1]
  if (yaml.trim() && !/^[\w-]+[ \t]*:/m.test(yaml)) {
    return { body: input, metadata, remainingYaml: '' }
  }
  let tagsList = false
  let hasMoreMetadata = false
  for (const line of yaml.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue
    const tag = /^\s*-\s+(.*)$/.exec(line)
    if (tagsList && tag) {
      addTags(metadata, tag[1])
      continue
    }

    const entry = /^([\w-]+)[ \t]*:[ \t]*(.*)$/.exec(line)
    tagsList = entry?.[1].toLowerCase() === 'tags' && !entry[2].trim()
    if (tagsList) continue
    if (!entry || /^(?:[>|&*!]|\[[^\]]*$|\{)/.test(entry[2])) {
      hasMoreMetadata = true
      continue
    }

    const key = entry[1].replace(/[_-]/g, '').toLowerCase()
    const value = scalar(entry[2])
    switch (key) {
      case 'title': metadata.title = value || undefined; break
      case 'tag':
      case 'tags': addTags(metadata, entry[2]); break
      case 'date':
      case 'created':
      case 'createdat':
        metadata.createdAt = timestamp(value)
        hasMoreMetadata ||= !metadata.createdAt
        break
      case 'modified':
      case 'modifiedat':
      case 'updated':
      case 'updatedat':
        metadata.updatedAt = timestamp(value)
        hasMoreMetadata ||= !metadata.updatedAt
        break
      case 'url':
      case 'source':
      case 'sourceurl':
        if (/^https?:\/\/[^\s]+$/i.test(value)) metadata.sourceUrl = value
        else hasMoreMetadata = true
        break
      default: hasMoreMetadata = true
    }
  }

  return { body: input.slice(match[0].length), metadata, remainingYaml: hasMoreMetadata ? yaml.trimEnd() : '' }
}
