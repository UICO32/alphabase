import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const STAT_BATCH_SIZE = 16

function ignoreMissing(error: NodeJS.ErrnoException): null {
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
  throw error
}

async function summarizeRecords(directoryPath: string, activeFiles?: Set<string> | null) {
  const summary = { count: 0, modifiedAt: null as number | null }
  const directory = await lstat(directoryPath).catch(ignoreMissing)
  if (!directory?.isDirectory()) return summary

  const entries = await readdir(directoryPath, { withFileTypes: true }).catch(ignoreMissing)
  if (!entries) return summary

  const records = entries.filter(entry => entry.isFile() && entry.name.endsWith('.json')
    && (!activeFiles || entry.name === '_manifest.json' || activeFiles.has(entry.name)))
  for (let offset = 0; offset < records.length; offset += STAT_BATCH_SIZE) {
    const batch = records.slice(offset, offset + STAT_BATCH_SIZE)
    const details = await Promise.all(batch.map(async ({ name }) => ({
      name,
      stats: await lstat(join(directoryPath, name)).catch(ignoreMissing),
    })))
    for (const { name, stats } of details) {
      if (!stats?.isFile()) continue
      if (name !== '_manifest.json') summary.count++
      summary.modifiedAt = latestTime(summary.modifiedAt, stats.mtimeMs)
    }
  }
  return summary
}

function latestTime(first: number | null, second: number | null): number | null {
  if (first === null) return second
  if (second === null) return first
  return Math.max(first, second)
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

async function readMetadata(root: string): Promise<WorkspaceCurrentSummary['metadata']> {
  const path = join(root, '_metadata.json')
  try {
    if (!(await lstat(path)).isFile()) return null
    const data: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!data || typeof data !== 'object' || !('version' in data) || data.version !== 1) return null
    const { cardCount, boardCount, lastModified } = data as Record<string, unknown>
    if (!isNonNegativeInteger(cardCount) || !isNonNegativeInteger(boardCount)) return null
    if (!isNonNegativeInteger(lastModified) || lastModified > 8.64e15) return null
    return { cardCount, boardCount, lastModified }
  } catch {
    return null
  }
}

/** 可见画板数以清单为准；磁盘上的孤立画板文件不会被加载，不能计入“当前文件”。 */
async function readManifestFiles(root: string): Promise<Set<string> | null> {
  const path = join(root, 'boards', '_manifest.json')
  try {
    if (!(await lstat(path)).isFile()) return null
    const data: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!data || typeof data !== 'object' || !Array.isArray((data as { boards?: unknown }).boards)) return null
    const boards = (data as { boards: Array<{ id: string }> }).boards
    if (boards.some(board => typeof board?.id !== 'string')) return null
    return new Set(boards.map(board => board.id + '.json'))
  } catch {
    return null
  }
}

export async function inspectWorkspaceSummary(root: string): Promise<WorkspaceCurrentSummary> {
  const [cards, boards, metadata] = await Promise.all([
    summarizeRecords(join(root, 'cards')),
    readManifestFiles(root).then(files => summarizeRecords(join(root, 'boards'), files)),
    readMetadata(root),
  ])
  return {
    cardCount: cards.count,
    boardCount: boards.count,
    modifiedAt: latestTime(cards.modifiedAt, boards.modifiedAt),
    metadata,
  }
}
