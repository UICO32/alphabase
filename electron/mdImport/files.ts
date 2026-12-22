import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { getContentAssetId, normalizeMediaMimeType, storeWorkspaceMedia } from '../mediaStore'
import type { MarkdownImportFile, MarkdownImportMode } from './types'

const MAX_MARKDOWN_BYTES = 4 * 1024 * 1024
const MAX_IMAGE_BYTES = 100 * 1024 * 1024
const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])
const MEDIA_DIRECTORY = 'media'

export interface MarkdownSource extends MarkdownImportFile {
  path: string
  root: string
  attachmentRoot?: string
  contentId?: string
}

function isWithin(root: string, path: string): boolean {
  const suffix = relative(root, path)
  return suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
}

function isMarkdown(path: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extname(path).toLowerCase())
}

export async function discoverMarkdownSources(mode: MarkdownImportMode, paths: string[]) {
  const sources: MarkdownSource[] = []
  let skipped = 0

  if (mode === 'files') {
    const seen = new Set<string>()
    for (const path of paths) {
      try {
        const root = await realpath(dirname(path))
        const canonicalPath = await realpath(path)
        if (!isMarkdown(path) || !isWithin(root, canonicalPath) || !(await stat(canonicalPath)).isFile()) {
          skipped += 1
          continue
        }
        if (seen.has(canonicalPath)) continue
        seen.add(canonicalPath)
        sources.push({ id: randomUUID(), path: join(root, basename(path)), root, relativePath: basename(path) })
      } catch {
        skipped += 1
      }
    }
    return { sources, skipped }
  }

  const root = await realpath(paths[0])
  const directories = [root]
  while (directories.length > 0) {
    const directory = directories.pop()!
    let entries
    try {
      if (relative(directory, await realpath(directory)) !== '') {
        skipped += 1
        continue
      }
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      skipped += 1
      continue
    }
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        directories.push(path)
      } else if (isMarkdown(entry.name)) {
        if (!entry.isFile()) {
          skipped += 1
          continue
        }
        sources.push({ id: randomUUID(), path, root, relativePath: relative(root, path).split(sep).join('/') })
      }
    }
  }

  sources.sort((left, right) => left.relativePath.localeCompare(right.relativePath, 'zh-CN', { numeric: true }))
  return { sources, skipped }
}

async function readScopedFile(root: string, path: string, maxBytes: number): Promise<Buffer> {
  if (!isWithin(root, path)) throw new Error('文件超出导入范围')
  const canonicalPath = await realpath(path).catch(() => { throw new Error('找不到文件或无法读取') })
  if (!isWithin(root, canonicalPath)) throw new Error('文件超出导入范围')
  if (!(await stat(canonicalPath)).isFile()) throw new Error('仅能导入普通文件')

  const file = await open(canonicalPath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = await file.stat()
    const currentPath = await realpath(canonicalPath)
    if (!isWithin(root, currentPath)) throw new Error('文件超出导入范围')
    const current = await stat(currentPath)
    if (!opened.isFile() || opened.ino !== current.ino || opened.dev !== current.dev) {
      throw new Error('文件已更改，请重新选择')
    }
    if (opened.size > maxBytes) throw new Error(`文件超过 ${maxBytes / 1024 / 1024} MB`)

    const bytes = Buffer.alloc(opened.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (bytesRead === 0) throw new Error('文件已更改，请重新选择')
      offset += bytesRead
    }
    const afterRead = await file.stat()
    if (afterRead.size !== opened.size || afterRead.mtimeMs !== opened.mtimeMs) {
      throw new Error('文件已更改，请重新选择')
    }
    return bytes
  } finally {
    await file.close()
  }
}

function verifyMarkdownSnapshot(source: MarkdownSource, bytes: Buffer): string {
  const contentId = getContentAssetId(bytes)
  if (source.contentId !== undefined && source.contentId !== contentId) {
    throw new Error('Markdown 原文在导入过程中发生了变化，请重新选择')
  }
  return contentId
}

export async function readMarkdownSource(source: MarkdownSource): Promise<string> {
  const bytes = await readScopedFile(source.root, source.path, MAX_MARKDOWN_BYTES)
  const contentId = verifyMarkdownSnapshot(source, bytes)
  const byteOrderMark = bytes.length >= 2 ? bytes.readUInt16BE(0) : 0
  const encoding = byteOrderMark === 0xfffe ? 'utf-16le' : byteOrderMark === 0xfeff ? 'utf-16be' : 'utf-8'
  try {
    const content = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    source.contentId = contentId
    return content
  } catch {
    throw new Error('Markdown 文件不是有效的 UTF-8 或 UTF-16 文本')
  }
}

export async function workspaceMediaDirectory(workspacePath: string) {
  const root = await realpath(workspacePath)
  const directory = join(root, MEDIA_DIRECTORY)
  await mkdir(directory, { recursive: true })
  if (relative(directory, await realpath(directory)) !== '') {
    throw new Error('工作区导入目录不得重定向')
  }
  return directory
}

export async function storeSourceImage(mediaDirectory: string, source: MarkdownSource, reference: string) {
  const suffix = reference.search(/[?#]/)
  const rawPath = suffix < 0 ? reference : reference.slice(0, suffix)
  let decodedPath = rawPath
  try { decodedPath = decodeURIComponent(rawPath) } catch { /* allow literal percent signs */ }
  const imagePath = decodedPath.replace(/\\/g, '/')
  if (!imagePath || imagePath.startsWith('/') || imagePath.includes(':') || imagePath.includes('\0')) {
    throw new Error('仅能导入相对路径图片')
  }
  const path = resolve(dirname(source.path), imagePath)
  const name = basename(path)
  const mimeType = normalizeMediaMimeType('', name)
  if (!mimeType.startsWith('image/')) throw new Error('不支持的图片格式')
  const bytes = await readScopedFile(source.root, path, MAX_IMAGE_BYTES).catch(async error => {
    const suffix = /^attachments\/(.+)$/i.exec(imagePath)?.[1]
    if (!suffix || !source.attachmentRoot || suffix.split('/').includes('..')) throw error
    return readScopedFile(source.attachmentRoot, resolve(source.attachmentRoot, suffix), MAX_IMAGE_BYTES)
  })
  const media = await storeWorkspaceMedia(dirname(mediaDirectory), { bytes, mimeType, name })
  return media.url
}

export async function findSharedAttachments(root: string): Promise<string | undefined> {
  for (let dir = root; dirname(dir) !== dir; dir = dirname(dir)) {
    const candidate = join(dir, 'attachments')
    if (await stat(candidate).then(info => info.isDirectory(), () => false)) {
      const canonical = await realpath(candidate).catch(() => undefined)
      if (canonical && (dir === root || canonical === candidate)) return canonical
    }
  }
}

export async function archiveMarkdownSource(workspacePath: string, source: MarkdownSource): Promise<string> {
  if (source.contentId === undefined) throw new Error('请先读取 Markdown 原文')
  const bytes = await readScopedFile(source.root, source.path, MAX_MARKDOWN_BYTES)
  const contentId = verifyMarkdownSnapshot(source, bytes)
  const directory = await workspaceMediaDirectory(workspacePath)
  const filename = `${contentId}.md`
  const temporary = join(directory, `.${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, bytes, { flag: 'wx' })
    await rename(temporary, join(directory, filename))
  } finally {
    await rm(temporary, { force: true })
  }
  return `${MEDIA_DIRECTORY}/${filename}`
}
