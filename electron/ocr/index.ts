import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, relative } from 'node:path'
import { getContentAssetId, getFileContentAssetId } from '../mediaStore'
import { isMediaFilenameSafe } from '../workspacePaths'
import { runMacOcr } from './macos'
import { runWindowsOcr } from './windows'

interface OcrLine {
  text: string
  x: number
  y: number
  width: number
  height: number
}

export interface OcrResult {
  width: number
  height: number
  lines: OcrLine[]
}

const MAX_IMAGE_BYTES = 100 * 1024 * 1024
const MAX_IMAGE_DIMENSION = 4096
const OCR_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg', '.tif', '.tiff'])

const pending = new Map<string, Promise<OcrResult>>()
let queue = Promise.resolve()

function mediaFilename(media: string) {
  let filename = media
  if (media.startsWith('hepta-media://')) {
    const url = new URL(media)
    filename = decodeURIComponent(url.pathname.slice(1) || url.hostname)
  } else if (media.startsWith('media/')) {
    filename = media.slice('media/'.length)
  }
  if (!isMediaFilenameSafe(filename)) throw new Error('Invalid workspace media reference')
  if (!OCR_IMAGE_EXTENSIONS.has(extname(filename).toLowerCase())) throw new Error('Unsupported OCR image format')
  return filename
}

async function workspaceImagePath(workspacePath: string, filename: string) {
  const root = await realpath(workspacePath)
  const mediaDir = join(root, 'media')
  if (relative(mediaDir, await realpath(mediaDir))) throw new Error('Invalid workspace media directory')
  const path = join(mediaDir, filename)
  const entry = await lstat(path)
  if (!entry.isFile() || relative(path, await realpath(path))) throw new Error('Invalid workspace media file')
  if (entry.size === 0 || entry.size > MAX_IMAGE_BYTES) throw new Error('Invalid OCR image size')
  return path
}

function parseResult(json: string): OcrResult {
  const result = JSON.parse(json) as OcrResult | null
  if (!result || !Number.isInteger(result.width) || !Number.isInteger(result.height) ||
    result.width < 1 || result.height < 1 || !Array.isArray(result.lines) ||
    result.lines.some(line => !line || typeof line.text !== 'string' ||
      [line.x, line.y, line.width, line.height].some(value => !Number.isFinite(value)))) {
    throw new Error('Invalid OCR result')
  }
  return result
}

function rescaleResult(result: OcrResult, width: number, height: number): OcrResult {
  const scaleX = width / result.width
  const scaleY = height / result.height
  const lines = result.lines.flatMap(line => {
    // WinRT inserts a separator between individual Han characters.
    const text = line.text.trim().replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, '$1')
    const left = Math.max(0, Math.round(line.x * scaleX))
    const top = Math.max(0, Math.round(line.y * scaleY))
    const right = Math.min(width, Math.round((line.x + line.width) * scaleX))
    const bottom = Math.min(height, Math.round((line.y + line.height) * scaleY))
    return text && right > left && bottom > top
      ? [{ text, x: left, y: top, width: right - left, height: bottom - top }]
      : []
  })
  return { width, height, lines }
}

async function recognizeImage(bytes: Buffer): Promise<OcrResult> {
  const sharp = (await import('sharp')).default
  const image = sharp(bytes, { animated: false, limitInputPixels: 50_000_000 })
  const { autoOrient: original } = await image.metadata()
  const dir = await mkdtemp(join(tmpdir(), 'abase-ocr-'))
  try {
    const imagePath = join(dir, 'image.png')
    const processed = await image.autoOrient()
      .resize(MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .png()
      .toFile(imagePath)
    const raw = process.platform === 'win32'
      ? await runWindowsOcr(imagePath)
      : await runMacOcr(imagePath, processed.width, processed.height)
    return rescaleResult(parseResult(raw), original.width, original.height)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

function resultCachePath(hash: string) {
  const languageKey = getContentAssetId(Buffer.from(app.getPreferredSystemLanguages().join(',')))
  const cacheDir = join(app.getPath('userData'), 'ocr-cache', `v3-${process.platform}-${languageKey}`)
  return { cacheDir, cachePath: join(cacheDir, `${hash}.json`) }
}

async function readCacheFile(cachePath: string): Promise<OcrResult | null> {
  try {
    return parseResult(await readFile(cachePath, 'utf8'))
  } catch {
    return null
  }
}

async function recognizeCached(workspacePath: string, filename: string): Promise<OcrResult> {
  const bytes = await readFile(await workspaceImagePath(workspacePath, filename))
  const { cacheDir, cachePath } = resultCachePath(getContentAssetId(bytes))
  const cached = await readCacheFile(cachePath)
  if (cached) return cached
  const result = await recognizeImage(bytes)
  const temporaryPath = `${cachePath}.${randomUUID()}.tmp`
  try {
    await mkdir(cacheDir, { recursive: true })
    await writeFile(temporaryPath, JSON.stringify(result), { flag: 'wx', mode: 0o600 })
    await rename(temporaryPath, cachePath)
  } catch {
    // OCR results are still usable when the cache cannot be written.
    await rm(temporaryPath, { force: true }).catch(() => {})
  }
  return result
}

export async function readCachedMedia(workspacePath: string, media: string): Promise<OcrResult | null> {
  try {
    const path = await workspaceImagePath(workspacePath, mediaFilename(media))
    const { cachePath } = resultCachePath(await getFileContentAssetId(path))
    return await readCacheFile(cachePath)
  } catch {
    return null
  }
}

export async function recognizeMedia(workspacePath: string, media: string): Promise<OcrResult> {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    throw new Error('Local OCR is available on Windows and macOS')
  }
  const filename = mediaFilename(media)
  const key = join(workspacePath, 'media', filename)
  const existing = pending.get(key)
  if (existing) return existing

  const job = queue.then(() => recognizeCached(workspacePath, filename))
  pending.set(key, job)
  queue = job.then(() => {}, () => {})
  try {
    return await job
  } finally {
    pending.delete(key)
  }
}
