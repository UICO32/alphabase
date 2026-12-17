import { randomUUID } from 'node:crypto'
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { isMediaFilenameSafe } from './workspacePaths'
import { isWorkspaceRecord } from '../src/utils/workspace/records'

export const BACKUP_FORMAT_VERSION = 1
export const BACKUP_APP_ID = 'com.alphabase.canvas-v2'
export const BACKUP_DIRECTORY_NAME = 'Abase Backups'

const DATA_DIRECTORIES = ['cards', 'boards', 'trash', 'media', 'projects'] as const
const MANIFEST_FILENAME = 'backup-manifest.json'
const METADATA_FILENAME = '_metadata.json'
const MAX_AUTOMATIC_BACKUPS = 10

export type BackupFormat = 'current' | 'legacy'
export type BackupFailureStage =
  | 'selection'
  | 'validation'
  | 'safety-backup'
  | 'staging'
  | 'replacement'
  | 'reload'
  | 'export'

export interface BackupManifest {
  formatVersion: number
  createdAt: number
  applicationId: string
  cardCount: number
  boardCount: number
  trashItemCount: number
  mediaFileCount: number
  projectCount?: number
}

export interface BackupSummary {
  path: string
  timestamp: string
  createdAt: number
  cardCount: number
  boardCount: number
  trashCount: number
  mediaCount: number
  format: BackupFormat
  warnings: string[]
}

export interface BackupOperationResult {
  success: boolean
  stage?: BackupFailureStage
  error?: string
  path?: string
  safetyBackupPath?: string
  summary?: BackupSummary
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code)
    : undefined
}

async function renameForReplacement(source: string, destination: string): Promise<void> {
  const retryDelays = [0, 25, 75, 150, 300]
  let lastError: unknown
  for (const delay of retryDelays) {
    if (delay > 0) await new Promise(resolveDelay => setTimeout(resolveDelay, delay))
    try {
      await rename(source, destination)
      return
    } catch (error) {
      lastError = error
      if (!['EBUSY', 'ENOTEMPTY', 'EPERM'].includes(errorCode(error) ?? '')) throw error
    }
  }
  throw lastError
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

function assertWithinRoot(root: string, candidate: string): void {
  const rootPath = resolve(root)
  const candidatePath = resolve(candidate)
  const rel = relative(rootPath, candidatePath)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path escapes backup root: ${candidate}`)
  }
}

function assertSafeFilename(filename: string, directory: string): void {
  if (!filename || filename !== basename(filename) || filename.includes('..')) {
    throw new Error(`Unsafe filename in ${directory}: ${filename}`)
  }
  if (directory === 'media') {
    if (!isMediaFilenameSafe(filename)) throw new Error(`Unsafe media filename: ${filename}`)
    return
  }
  if (!filename.endsWith('.json')) throw new Error(`Unexpected file in ${directory}: ${filename}`)
}

async function listSafeFiles(root: string, directory: string): Promise<string[]> {
  const dirPath = join(root, directory)
  assertWithinRoot(root, dirPath)
  if (!(await pathExists(dirPath))) return []
  const dirStat = await lstat(dirPath)
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
    throw new Error(`${directory} must be a regular directory`)
  }

  const entries = await readdir(dirPath, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    assertSafeFilename(entry.name, directory)
    const entryPath = join(dirPath, entry.name)
    assertWithinRoot(root, entryPath)
    if (entry.isSymbolicLink() || !entry.isFile()) {
      throw new Error(`Nested or linked entry is not allowed: ${directory}/${entry.name}`)
    }
    files.push(entry.name)
  }
  return files.sort()
}

// 仅在已经复制完所有文件、校验副本时发现内容损坏，才允许转存为隔离原件。
class DamagedContentError extends Error {}

async function parseJSONFile(path: string, label: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch (error) {
    const Failure = error instanceof SyntaxError ? DamagedContentError : Error
    const wrapped = new Failure(`Invalid ${label}: ${errorMessage(error)}`)
    Object.defineProperty(wrapped, 'cause', { value: error })
    throw wrapped
  }
}

function timestampFromPath(path: string, fallback: number): string {
  const name = basename(path)
  const match = name.match(/^(\d+)/)
  return match?.[1] ?? String(fallback)
}

export async function validateBackupFolder(root: string): Promise<BackupSummary> {
  const rootPath = resolve(root)
  const rootStat = await stat(rootPath).catch(() => null)
  if (!rootStat?.isDirectory()) throw new Error('Selected backup path is not a directory')
  if ((await lstat(rootPath)).isSymbolicLink()) throw new Error('Backup root cannot be a symbolic link')

  const manifestPath = join(rootPath, MANIFEST_FILENAME)
  const hasManifest = await pathExists(manifestPath)
  const format: BackupFormat = hasManifest ? 'current' : 'legacy'
  const warnings: string[] = []

  for (const required of ['cards', 'boards', 'trash']) {
    if (!(await pathExists(join(rootPath, required)))) {
      throw new Error(`Missing required directory: ${required}`)
    }
  }

  const cards = await listSafeFiles(rootPath, 'cards')
  const boards = await listSafeFiles(rootPath, 'boards')
  const trash = await listSafeFiles(rootPath, 'trash')
  const media = await listSafeFiles(rootPath, 'media')
  const projects = await listSafeFiles(rootPath, 'projects')
  for (const [directory, files] of Object.entries({ cards, boards, trash, projects })) {
    for (let start = 0; start < files.length; start += 32) {
      await Promise.all(files.slice(start, start + 32).map(async file => {
        const label = `${directory.replace(/s$/, '')} JSON ${file}`
        const data = await parseJSONFile(join(rootPath, directory, file), label)
        if (!isWorkspaceRecord(directory, file, data)) throw new Error(`Invalid ${label}: unexpected structure`)
      }))
    }
  }

  const boardFiles = boards.filter(file => file !== '_manifest.json')
  const boardFileNames = new Set(boardFiles)
  const boardManifestPath = join(rootPath, 'boards', '_manifest.json')
  if (await pathExists(boardManifestPath)) {
    const parsed = await parseJSONFile(boardManifestPath, 'board manifest')
    const manifest = parsed as { boards?: unknown }
    if (!Array.isArray(manifest.boards)) throw new Error('Board manifest must contain a boards array')
    for (const item of manifest.boards) {
      if (!item || typeof item !== 'object' || typeof (item as { id?: unknown }).id !== 'string') {
        throw new Error('Board manifest contains an invalid board reference')
      }
      const id = (item as { id: string }).id
      assertSafeFilename(`${id}.json`, 'boards')
      if (!boardFileNames.has(`${id}.json`)) {
        throw new DamagedContentError(`Board manifest references missing file: ${id}.json`)
      }
    }
  } else if (boardFiles.length > 0) {
    throw new DamagedContentError('Missing boards/_manifest.json')
  }

  const metadataPath = join(rootPath, METADATA_FILENAME)
  if (await pathExists(metadataPath) &&
    !isWorkspaceRecord('metadata', METADATA_FILENAME, await parseJSONFile(metadataPath, 'workspace metadata'))) {
    throw new Error('Invalid workspace metadata')
  }

  let createdAt = Number(timestampFromPath(rootPath, Date.now()))
  if (!Number.isFinite(createdAt)) createdAt = (await stat(rootPath)).mtimeMs

  if (hasManifest) {
    const parsed = await parseJSONFile(manifestPath, 'backup manifest')
    if (!parsed || typeof parsed !== 'object') throw new Error('Backup manifest must be an object')
    const manifest = parsed as Partial<BackupManifest>
    if (manifest.formatVersion !== BACKUP_FORMAT_VERSION) {
      throw new Error(`Unsupported backup format version: ${String(manifest.formatVersion)}`)
    }
    if (manifest.applicationId !== BACKUP_APP_ID) throw new Error('Backup application identifier does not match')
    if (manifest.projectCount !== undefined &&
      (manifest.projectCount !== projects.length || !(await pathExists(join(rootPath, 'projects'))))) {
      throw new Error('Backup manifest projectCount does not match folder contents')
    }
    if (typeof manifest.createdAt !== 'number') throw new Error('Backup manifest creation time is invalid')
    const expected = {
      cardCount: cards.length,
      boardCount: boardFiles.length,
      trashItemCount: trash.length,
      mediaFileCount: media.length,
    }
    for (const [key, count] of Object.entries(expected)) {
      if (manifest[key as keyof BackupManifest] !== count) {
        throw new Error(`Backup manifest ${key} does not match folder contents`)
      }
    }
    if (!(await pathExists(metadataPath))) throw new Error(`Missing required file: ${METADATA_FILENAME}`)
    if (!(await pathExists(join(rootPath, 'media')))) throw new Error('Missing required directory: media')
    createdAt = manifest.createdAt
  } else {
    if (!(await pathExists(join(rootPath, 'media')))) warnings.push('Legacy backup has no media directory')
    if (!(await pathExists(metadataPath))) warnings.push('Legacy backup has no workspace metadata')
  }

  return {
    path: rootPath,
    timestamp: timestampFromPath(rootPath, createdAt),
    createdAt,
    cardCount: cards.length,
    boardCount: boardFiles.length,
    trashCount: trash.length,
    mediaCount: media.length,
    format,
    warnings,
  }
}

async function copyDirectory(source: string, destination: string, allowMissing = true): Promise<void> {
  await mkdir(destination, { recursive: true })
  if (!(await pathExists(source))) {
    if (allowMissing) return
    throw new Error(`Missing source directory: ${source}`)
  }
  if ((await lstat(source)).isSymbolicLink()) throw new Error(`Cannot copy linked directory: ${source}`)
  const entries = await readdir(source, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isFile()) throw new Error(`Cannot copy linked or nested entry: ${entry.name}`)
    await copyFile(join(source, entry.name), join(destination, entry.name))
  }
}

async function uniqueDirectory(parent: string, timestamp: number, numericOnly: boolean): Promise<string> {
  await mkdir(parent, { recursive: true })
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const name = numericOnly ? String(timestamp + attempt) : `${timestamp}${attempt ? `-${attempt}` : ''}`
    const candidate = join(parent, name)
    if (!(await pathExists(candidate))) {
      await mkdir(candidate, { recursive: false })
      return candidate
    }
  }
  throw new Error('Unable to allocate a unique backup directory')
}

async function writeManifest(backupPath: string, createdAt: number): Promise<BackupSummary> {
  const cards = await listSafeFiles(backupPath, 'cards')
  const boards = (await listSafeFiles(backupPath, 'boards')).filter(file => file !== '_manifest.json')
  const trash = await listSafeFiles(backupPath, 'trash')
  const media = await listSafeFiles(backupPath, 'media')
  const manifest: BackupManifest = {
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt,
    applicationId: BACKUP_APP_ID,
    cardCount: cards.length,
    boardCount: boards.length,
    trashItemCount: trash.length,
    mediaFileCount: media.length,
    projectCount: (await listSafeFiles(backupPath, 'projects')).length,
  }
  await writeFile(join(backupPath, MANIFEST_FILENAME), JSON.stringify(manifest, null, 2), 'utf8')
  return validateBackupFolder(backupPath)
}

async function populateBackup(workspacePath: string, backupPath: string, createdAt: number): Promise<BackupSummary> {
  for (const directory of DATA_DIRECTORIES) {
    const optional = directory === 'media' || directory === 'projects'
    await copyDirectory(join(workspacePath, directory), join(backupPath, directory), optional)
  }

  const metadataSource = join(workspacePath, METADATA_FILENAME)
  if (await pathExists(metadataSource)) {
    await copyFile(metadataSource, join(backupPath, METADATA_FILENAME))
  } else {
    const cardCount = (await listSafeFiles(backupPath, 'cards')).length
    const boardCount = (await listSafeFiles(backupPath, 'boards')).filter(file => file !== '_manifest.json').length
    await writeFile(join(backupPath, METADATA_FILENAME), JSON.stringify({
      version: 1,
      cardCount,
      boardCount,
      lastModified: createdAt,
    }, null, 2), 'utf8')
  }
  return writeManifest(backupPath, createdAt)
}

export async function createAutomaticBackup(
  workspacePath: string,
  now = Date.now(),
  preservePath?: string,
): Promise<BackupOperationResult> {
  try {
    const backupBase = join(workspacePath, '.backups')
    await mkdir(backupBase, { recursive: true })
    if ((await lstat(backupBase)).isSymbolicLink()) throw new Error('Backup directory cannot be a symbolic link')
    const stage = await mkdtemp(join(backupBase, '.creating-'))
    let published: BackupSummary
    try {
      const summary = await populateBackup(workspacePath, stage, now)
      let timestamp = now
      while (await pathExists(join(backupBase, String(timestamp)))) timestamp++
      const path = join(backupBase, String(timestamp))
      await renameForReplacement(stage, path)
      published = { ...summary, path, timestamp: String(timestamp) }
    } catch (error) {
      if (preservePath && error instanceof DamagedContentError) {
        // 只有整库恢复传入已经校验的来源。原件不参与轮换，也不能作为有效备份导入。
        const originals = join(workspacePath, '.repair-originals-' + randomUUID())
        await renameForReplacement(stage, originals)
        return { success: true, path: originals }
      }
      await rm(stage, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
    try {
      const entries = await readdir(backupBase, { withFileTypes: true })
      const directories = entries
        .filter(entry => entry.isDirectory() && /^\d+$/.test(entry.name))
        .map(entry => entry.name)
        .sort((a, b) => Number(a) - Number(b))
      while (directories.length > MAX_AUTOMATIC_BACKUPS) {
        const removableIndex = directories.findIndex(name => name !== published.timestamp &&
          resolve(join(backupBase, name)) !== resolve(preservePath ?? ''))
        if (removableIndex === -1) break
        const [oldest] = directories.splice(removableIndex, 1)
        await rm(join(backupBase, oldest), { recursive: true, force: true })
      }
    } catch (error) {
      published.warnings.push(`旧备份清理失败：${errorMessage(error)}`)
    }
    return { success: true, path: published.path, summary: published }
  } catch (error) {
    return { success: false, stage: 'safety-backup', error: errorMessage(error) }
  }
}

export async function listAutomaticBackups(workspacePath: string): Promise<BackupSummary[]> {
  const backupBase = join(workspacePath, '.backups')
  if (!(await pathExists(backupBase))) return []
  const entries = await readdir(backupBase, { withFileTypes: true })
  const summaries = await Promise.all(entries
    .filter(entry => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map(async entry => validateBackupFolder(join(backupBase, entry.name)).catch(() => null)))
  return summaries
    .filter((summary): summary is BackupSummary => summary !== null)
    .sort((a, b) => b.createdAt - a.createdAt)
}

export async function exportCurrentWorkspace(workspacePath: string, downloadsPath: string, now = Date.now()): Promise<BackupOperationResult> {
  const parent = join(downloadsPath, BACKUP_DIRECTORY_NAME)
  let exportPath: string | undefined
  try {
    exportPath = await uniqueDirectory(parent, now, false)
    const summary = await populateBackup(workspacePath, exportPath, now)
    return { success: true, path: exportPath, summary }
  } catch (error) {
    if (exportPath) await rm(exportPath, { recursive: true, force: true }).catch(() => undefined)
    return { success: false, stage: 'export', error: errorMessage(error), path: exportPath ?? parent }
  }
}

export async function exportExistingBackup(sourcePath: string, downloadsPath: string, now = Date.now()): Promise<BackupOperationResult> {
  const parent = join(downloadsPath, BACKUP_DIRECTORY_NAME)
  let exportPath: string | undefined
  try {
    const sourceSummary = await validateBackupFolder(sourcePath)
    exportPath = await uniqueDirectory(parent, now, false)
    for (const directory of DATA_DIRECTORIES) {
      if (!await pathExists(join(sourcePath, directory))) continue
      await copyDirectory(join(sourcePath, directory), join(exportPath, directory), false)
    }
    for (const filename of [METADATA_FILENAME, MANIFEST_FILENAME]) {
      const source = join(sourcePath, filename)
      if (await pathExists(source)) await copyFile(source, join(exportPath, filename))
    }
    if (sourceSummary.format === 'legacy' && !(await pathExists(join(exportPath, METADATA_FILENAME)))) {
      await writeFile(join(exportPath, METADATA_FILENAME), JSON.stringify({
        version: 1,
        cardCount: sourceSummary.cardCount,
        boardCount: sourceSummary.boardCount,
        lastModified: sourceSummary.createdAt,
      }, null, 2), 'utf8')
    }
    const summary = await validateBackupFolder(exportPath)
    return { success: true, path: exportPath, summary }
  } catch (error) {
    if (exportPath) await rm(exportPath, { recursive: true, force: true }).catch(() => undefined)
    return { success: false, stage: 'export', error: errorMessage(error), path: exportPath ?? parent }
  }
}

async function copyBackupForStaging(sourcePath: string, stagePath: string): Promise<void> {
  await mkdir(stagePath, { recursive: false })
  for (const directory of DATA_DIRECTORIES) {
    await copyDirectory(join(sourcePath, directory), join(stagePath, directory))
  }
  for (const filename of [METADATA_FILENAME, MANIFEST_FILENAME]) {
    const source = join(sourcePath, filename)
    if (await pathExists(source)) await copyFile(source, join(stagePath, filename))
  }
  if (!(await pathExists(join(stagePath, METADATA_FILENAME)))) {
    const cardCount = (await listSafeFiles(stagePath, 'cards')).length
    const boardCount = (await listSafeFiles(stagePath, 'boards')).filter(file => file !== '_manifest.json').length
    await writeFile(join(stagePath, METADATA_FILENAME), JSON.stringify({
      version: 1,
      cardCount,
      boardCount,
      lastModified: Date.now(),
    }, null, 2), 'utf8')
  }
}

export async function restoreBackup(workspacePath: string, sourcePath: string): Promise<BackupOperationResult> {
  let sourceSummary: BackupSummary
  try {
    sourceSummary = await validateBackupFolder(sourcePath)
  } catch (error) {
    return { success: false, stage: 'validation', error: errorMessage(error) }
  }

  const safety = await createAutomaticBackup(workspacePath, Date.now(), sourcePath)
  if (!safety.success || !safety.path) {
    return { ...safety, stage: 'safety-backup' }
  }

  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const stagePath = join(workspacePath, `.backup-restore-stage-${nonce}`)
  const rollbackPath = join(workspacePath, `.backup-restore-rollback-${nonce}`)
  try {
    await copyBackupForStaging(sourcePath, stagePath)
    await validateBackupFolder(stagePath)
  } catch (error) {
    await rm(stagePath, { recursive: true, force: true }).catch(() => undefined)
    return {
      success: false,
      stage: 'staging',
      error: errorMessage(error),
      safetyBackupPath: safety.path,
    }
  }

  await mkdir(rollbackPath, { recursive: false })
  const movedExisting: string[] = []
  const installed: string[] = []
  try {
    // 旧备份中不存在的区域不能用暂存时创建的空目录替换。
    const names: string[] = ['cards', 'boards', 'trash', METADATA_FILENAME]
    for (const optional of ['media', 'projects']) {
      if (await pathExists(join(sourcePath, optional))) names.push(optional)
    }
    for (const name of names) {
      const current = join(workspacePath, name)
      if (await pathExists(current)) {
        await renameForReplacement(current, join(rollbackPath, name))
        movedExisting.push(name)
      }
    }
    for (const name of names) {
      await renameForReplacement(join(stagePath, name), join(workspacePath, name))
      installed.push(name)
    }
    await validateBackupFolder(workspacePath)
    // 验证通过已提交。清理失败不能触发回滚，尤其不能在旧文件已部分清理后删除新文件。
    for (const path of [stagePath, rollbackPath]) {
      await rm(path, { recursive: true, force: true }).catch(() => {
        sourceSummary.warnings.push(`恢复已完成，未清理目录：${path}`)
      })
    }
    return {
      success: true,
      path: sourcePath,
      safetyBackupPath: safety.path,
      summary: sourceSummary,
    }
  } catch (error) {
    const failed: string[] = []
    for (const name of installed.reverse()) {
      await renameForReplacement(join(workspacePath, name), join(stagePath, name)).catch(() => failed.push(name))
    }
    for (const name of movedExisting.reverse()) {
      await renameForReplacement(join(rollbackPath, name), join(workspacePath, name)).catch(() => failed.push(name))
    }
    if (!failed.length) {
      await rm(stagePath, { recursive: true, force: true }).catch(() => undefined)
      await rm(rollbackPath, { recursive: true, force: true }).catch(() => undefined)
    }
    return {
      success: false,
      stage: 'replacement',
      error: failed.length ? `${errorMessage(error)}，回滚未完成，原件保留在 ${rollbackPath}，请执行工作区修复` : errorMessage(error),
      safetyBackupPath: safety.path,
    }
  }
}

export function recentBackupPath(workspacePath: string, timestamp: string): string {
  if (!/^\d+$/.test(timestamp)) throw new Error('Invalid backup timestamp')
  return join(workspacePath, '.backups', timestamp)
}

export function intendedExportDirectory(downloadsPath: string): string {
  return join(downloadsPath, BACKUP_DIRECTORY_NAME)
}

export function backupParent(path: string): string {
  return dirname(path)
}

// ─── 恢复中断残留 ───
// restoreBackup 的替换阶段会先把现有目录 rename 到 .backup-restore-rollback-*，
// 再把 stage 目录 rename 进来；进程若在这两步之间被杀，工作区会缺目录。
// 这里只做检测与审计，绝不自动回滚——回滚需要用户确认，且要基于安全备份。

export type RestoreResidueKind = 'stage' | 'rollback'

export interface RestoreResidue {
  kind: RestoreResidueKind
  path: string
  name: string
  /** 目录名 nonce 里的毫秒时间戳；无法解析为 null */
  startedAt: number | null
  modifiedAt: number
  topLevelEntries: string[]
  cardCount: number
  boardCount: number
}

const RESTORE_RESIDUE_PATTERN = /^\.backup-restore-(stage|rollback)-(\d+)-/

async function countJsonFiles(directory: string, exclude?: string): Promise<number> {
  const entries = await readdir(directory).catch(() => [] as string[])
  return entries.filter(name => name.endsWith('.json') && name !== exclude).length
}

export async function inspectRestoreResidue(workspacePath: string): Promise<RestoreResidue[]> {
  const rootPath = resolve(workspacePath)
  const entries = await readdir(rootPath, { withFileTypes: true }).catch(() => [])
  const residues: RestoreResidue[] = []

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const match = RESTORE_RESIDUE_PATTERN.exec(entry.name)
    if (!match) continue
    const path = join(rootPath, entry.name)
    const entryStat = await lstat(path).catch(() => null)
    if (!entryStat?.isDirectory() || entryStat.isSymbolicLink()) continue

    const children = (await readdir(path).catch(() => [] as string[])).sort()
    const startedAt = Number(match[2])
    residues.push({
      kind: match[1] as RestoreResidueKind,
      path,
      name: entry.name,
      startedAt: Number.isFinite(startedAt) ? startedAt : null,
      modifiedAt: entryStat.mtimeMs,
      topLevelEntries: children,
      cardCount: children.includes('cards') ? await countJsonFiles(join(path, 'cards')) : 0,
      boardCount: children.includes('boards')
        ? await countJsonFiles(join(path, 'boards'), '_manifest.json')
        : 0,
    })
  }

  return residues.sort((a, b) => (b.startedAt ?? b.modifiedAt) - (a.startedAt ?? a.modifiedAt))
}
