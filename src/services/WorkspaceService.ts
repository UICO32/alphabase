import { readJSON, writeJSON, exists, readdir, readDirFiles, mkdir, deleteFile, stat } from '../utils/workspace/fs'
import type { BoardManifest, BoardMeta, BoardSnapshot, CardFile, TrashFile, WorkspaceMetadata, ConflictDiffItem, ProjectData } from '../utils/workspace/types'
import { listFileSystemBackups, restoreFromBackup } from '../stores/backupStore'
import { auditWorkspaceEvent } from '../utils/workspace/audit'
import { isWorkspaceRecord } from '../utils/workspace/records'

export class WorkspaceService {
  private workspacePath: string = ''

  constructor() {}

  setWorkspacePath(path: string) {
    this.workspacePath = path
  }

  getWorkspacePath() { return this.workspacePath }

  // --- Board Manifest ---

  async loadManifest(): Promise<BoardManifest> {
    const manifestPath = `${this.workspacePath}/boards/_manifest.json`
    if (await exists(manifestPath)) {
      const manifest = await readJSON<BoardManifest>(manifestPath)
      if (!isWorkspaceRecord('boards', '_manifest.json', manifest)) throw new Error('画板清单格式异常，请修复工作区')
      return manifest
    }

    if (await exists(manifestPath + '.tmp')) throw new Error('画板清单写入中断，请先修复工作区')
    const boardsDir = `${this.workspacePath}/boards`
    if (!(await exists(boardsDir))) await mkdir(boardsDir)

    // manifest 丢失但画板快照还在：按文件名重建，先救回画板列表。
    // 直接写空 manifest 会让这些画板文件永远不可见，用户会以为画布丢了。
    const boardFiles = (await readdir(boardsDir))
      .filter(name => name.endsWith('.json') && name !== '_manifest.json')
    if (boardFiles.length > 0) {
      const rebuilt: BoardMeta[] = []
      for (const file of boardFiles) {
        const id = file.replace(/\.json$/, '')
        let mtimeMs = Date.now()
        try { mtimeMs = (await stat(`${boardsDir}/${file}`)).mtimeMs } catch { /* keep fallback */ }
        rebuilt.push({
          id,
          // 画板名只存在 manifest 里，已经丢失；用 id 兜底，用户可自行重命名。
          name: id === 'board-default' ? '默认画板' : id,
          createdAt: mtimeMs,
          updatedAt: mtimeMs,
        })
      }
      rebuilt.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      const manifest: BoardManifest = { boards: rebuilt }
      await writeJSON(manifestPath, manifest)
      auditWorkspaceEvent({
        level: 'warn',
        action: 'board-manifest-rebuilt',
        workspacePath: this.workspacePath,
        details: { boardCount: rebuilt.length, boardIds: rebuilt.map(board => board.id) },
      })
      return manifest
    }

    const empty: BoardManifest = { boards: [] }
    await writeJSON(manifestPath, empty)
    return empty
  }

  async saveManifest(manifest: BoardManifest): Promise<void> {
    const boardsDir = `${this.workspacePath}/boards`
    if (!(await exists(boardsDir))) await mkdir(boardsDir)
    await writeJSON(`${this.workspacePath}/boards/_manifest.json`, manifest)
  }

  // --- Board Snapshots ---

  async loadBoard(boardId: string): Promise<BoardSnapshot | null> {
    const path = `${this.workspacePath}/boards/${boardId}.json`
    if (!(await exists(path))) return null
    const data = await readJSON<BoardSnapshot>(path)
    if (!isWorkspaceRecord('boards', boardId + '.json', data)) throw new Error(`画板格式不支持或损坏：${boardId}`)
    return data
  }

  private async readRecords<T>(directory: string, accepts: (file: string) => boolean): Promise<Map<string, T>> {
    const dir = `${this.workspacePath}/${directory}`
    const result = new Map<string, T>()
    if (!(await exists(dir))) return result
    const batch = await readDirFiles(dir)
    const files = batch ? Object.keys(batch) : await readdir(dir)
    for (const file of files) {
      if (file.endsWith('.json.tmp')) throw new Error(`发现中断的写入 ${directory}/${file}，请先修复工作区`)
      if (!accepts(file)) continue
      try {
        const data = batch ? JSON.parse(batch[file]) as T : await readJSON<T>(`${dir}/${file}`)
        if (!isWorkspaceRecord(directory, file, data)) throw new Error('格式不支持或内容不完整')
        result.set(file.slice(0, -5), data)
      } catch (error) {
        const wrapped = new Error(`读取 ${directory}/${file} 失败，请修复工作区。\n${String(error)}`)
        Object.defineProperty(wrapped, 'cause', { value: error })
        throw wrapped
      }
    }
    return result
  }

  loadAllBoards(): Promise<Map<string, BoardSnapshot>> {
    return this.readRecords('boards', file => file.endsWith('.json') && file !== '_manifest.json')
  }

  async saveBoard(boardId: string, snapshot: BoardSnapshot): Promise<void> {
    await writeJSON(`${this.workspacePath}/boards/${boardId}.json`, snapshot)
  }

  // --- Projects ---
  // 项目元数据独立存放于 projects/ 目录，避免 loadAllBoards 把项目文件误当画布快照。

  async loadProject(boardId: string): Promise<ProjectData | null> {
    const path = `${this.workspacePath}/projects/${boardId}.json`
    if (!(await exists(path))) return null
    const data = await readJSON<ProjectData>(path)
    if ((data as unknown as Record<string, unknown>).version !== 1) return null
    return data
  }

  loadAllProjects(): Promise<Map<string, ProjectData>> {
    return this.readRecords('projects', file => file.endsWith('.json'))
  }

  async saveProject(data: ProjectData): Promise<void> {
    const dir = `${this.workspacePath}/projects`
    if (!(await exists(dir))) await mkdir(dir)
    await writeJSON(`${dir}/${data.boardId}.json`, data)
  }

  async deleteProject(boardId: string): Promise<void> {
    const path = `${this.workspacePath}/projects/${boardId}.json`
    if (await exists(path)) {
      await deleteFile(path)
    }
  }

  // --- Cards ---

  async loadCard(cardId: string): Promise<CardFile | null> {
    const path = `${this.workspacePath}/cards/${cardId}.json`
    if (!(await exists(path))) return null
    return await readJSON<CardFile>(path)
  }

  async loadAllCards(): Promise<CardFile[]> {
    const cards = await this.readRecords<CardFile>('cards', file => file.endsWith('.json'))
    return [...cards.values()]
  }

  async saveCard(card: CardFile): Promise<void> {
    const dir = `${this.workspacePath}/cards`
    if (!(await exists(dir))) await mkdir(dir)
    await writeJSON(`${dir}/${card.id}.json`, card)
  }

  async deleteCard(cardId: string): Promise<void> {
    const path = `${this.workspacePath}/cards/${cardId}.json`
    if (await exists(path)) {
      await deleteFile(path)
    }
  }

  // --- Trash ---

  async loadAllTrash(): Promise<TrashFile[]> {
    const trash = await this.readRecords<TrashFile>('trash', file => file.endsWith('.trash.json'))
    return [...trash.values()]
  }

  async cleanExpiredTrash(): Promise<number> {
    const dir = `${this.workspacePath}/trash`
    if (!(await exists(dir))) return 0
    const files = await readdir(dir)
    const now = Date.now()
    let cleaned = 0
    for (const file of files) {
      if (!file.endsWith('.trash.json')) continue
      try {
        const item = await readJSON<TrashFile>(`${dir}/${file}`)
        if (item.expiresAt <= now) {
          await deleteFile(`${dir}/${file}`)
          // 画板条目到期时连同快照与项目元数据一起清理；卡片文件由卡片同步负责。
          if (item.kind === 'board') {
            await deleteFile(`${this.workspacePath}/boards/${item.cardId}.json`).catch(() => {})
            await deleteFile(`${this.workspacePath}/projects/${item.cardId}.json`).catch(() => {})
          }
          cleaned++
        }
      } catch {
        // If parsing fails, skip
      }
    }
    return cleaned
  }

  // --- Metadata ---

  async loadMetadata(): Promise<WorkspaceMetadata | null> {
    const path = `${this.workspacePath}/_metadata.json`
    if (!(await exists(path))) return null
    const data = await readJSON<WorkspaceMetadata>(path)
    if (!isWorkspaceRecord('metadata', '_metadata.json', data)) {
      throw new Error('工作区元数据异常，请先修复工作区')
    }
    return data
  }

  async saveMetadata(metadata: WorkspaceMetadata): Promise<void> {
    await writeJSON(`${this.workspacePath}/_metadata.json`, metadata)
  }

  async validateConsistency(): Promise<{
    consistent: boolean
    metadata: WorkspaceMetadata | null
    actualCards: number
    actualBoards: number
    issues: string[]
    diffItems: ConflictDiffItem[]
  }> {
    const [metadata, cards, manifest] = await Promise.all([
      this.loadMetadata(),
      this.loadAllCards(),
      this.loadManifest(),
    ])

    const actualCards = cards.length
    const actualBoards = manifest.boards.length
    const issues: string[] = []
    const diffItems: ConflictDiffItem[] = []

    if (!metadata) {
      return {
        consistent: true,
        metadata: null,
        actualCards,
        actualBoards,
        issues,
        diffItems,
      }
    }

    // Build sets for diff computation
    const boardIdsInManifest = new Set(manifest.boards.map(b => b.id))

    // Cards: metadata records but missing from disk
    if (metadata.cardCount > actualCards) {
      // Some cards in metadata are missing from disk — we can't list their titles
      // since they're gone, but we record the count
    }

    // Cards: on disk but not counted in metadata
    const metadataCardIds = new Set<string>()
    if (metadata.cardCount !== actualCards) {
      // Record disk-extra cards (we have their data)
      for (const card of cards) {
        metadataCardIds.add(card.id)
      }
    }

    // Board diff: files on disk but not in manifest
    const boardsDir = `${this.workspacePath}/boards`
    const boardIdsOnDisk = new Set<string>()
    if (await exists(boardsDir)) {
      const boardFiles = await readdir(boardsDir)
      for (const file of boardFiles) {
        if (!file.endsWith('.json') || file === '_manifest.json') continue
        const boardId = file.replace('.json', '')
        boardIdsOnDisk.add(boardId)
        if (!boardIdsInManifest.has(boardId)) {
          issues.push(`Board file ${boardId}.json exists but not in manifest`)
          diffItems.push({
            id: boardId,
            title: `画板 ${boardId}`,
            type: 'board',
            diffType: 'extra',
          })
        }
      }
    }

    // Board diff: in manifest but file missing on disk
    for (const board of manifest.boards) {
      const boardPath = `${this.workspacePath}/boards/${board.id}.json`
      if (!(await exists(boardPath))) {
        issues.push(`Board ${board.id} in manifest but file missing`)
        diffItems.push({
          id: board.id,
          title: board.name || board.id,
          type: 'board',
          diffType: 'missing',
          updatedAt: board.updatedAt,
        })
      }
    }

    // Card diff: compute extra/missing based on metadata count vs actual
    if (metadata.cardCount !== actualCards) {
      // Cards on disk are "extra" relative to metadata if actual > expected
      if (actualCards > metadata.cardCount) {
        const extraCount = actualCards - metadata.cardCount
        // We can't easily know which cards are "extra" vs "expected"
        // but we can list the most recently modified ones as likely extras
        const sortedByTime = [...cards].sort((a, b) =>
          (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)
        )
        for (let i = 0; i < Math.min(extraCount, sortedByTime.length); i++) {
          const c = sortedByTime[i]
          diffItems.push({
            id: c.id,
            title: c.title || c.id,
            type: 'card',
            diffType: 'extra',
            updatedAt: c.updatedAt ?? c.createdAt,
          })
        }
      }
      // Cards missing from disk if actual < expected
      if (actualCards < metadata.cardCount) {
        const missingCount = metadata.cardCount - actualCards
        diffItems.push({
          id: '__missing_cards',
          title: `${missingCount} 张卡片`,
          type: 'card',
          diffType: 'missing',
        })
      }
    }

    const consistent = metadata.cardCount === actualCards && metadata.boardCount === actualBoards && issues.length === 0

    return {
      consistent,
      metadata,
      actualCards,
      actualBoards,
      issues,
      diffItems,
    }
  }

  async repairConsistency(): Promise<{ repaired: boolean; actions: string[] }> {
    const manifest = await this.loadManifest()
    const actions: string[] = []
    const boardsDir = `${this.workspacePath}/boards`

    // 1. 检查灾难性数据丢失：manifest 声明的 board 文件在磁盘上全部不存在
    if (manifest.boards.length > 0) {
      const presentBoards: typeof manifest.boards = []
      const missingBoards: typeof manifest.boards = []
      for (const board of manifest.boards) {
        const boardPath = `${boardsDir}/${board.id}.json`
        if (await exists(boardPath)) {
          presentBoards.push(board)
        } else {
          missingBoards.push(board)
        }
      }

      // 全部 board 文件丢失 → 灾难性数据丢失，尝试从备份恢复
      if (presentBoards.length === 0) {
        const backups = await listFileSystemBackups(this.workspacePath)
        if (backups.length > 0) {
          backups.sort((a, b) => b.createdAt - a.createdAt)
          const newest = backups[0]
          const result = await restoreFromBackup(newest.timestamp, this.workspacePath)
          if (result.success) {
            actions.push(`Restored workspace from backup ${newest.timestamp}`)
            return { repaired: true, actions }
          }
          actions.push(`Backup restore from ${newest.timestamp} failed: ${result.error || 'unknown error'}`)
        }
      }

      // 保留名称、顺序和缺失引用，供客户端修复；不能把不完整的目录固化为新基线。
      if (missingBoards.length) {
        actions.push(`Missing boards: ${missingBoards.map(board => board.id).join(', ')}`)
        return { repaired: false, actions }
      }
    }

    // 3. 添加孤立文件到 manifest
    if (await exists(boardsDir)) {
      const boardFiles = await readdir(boardsDir)
      for (const file of boardFiles) {
        if (!file.endsWith('.json') || file === '_manifest.json') continue
        const boardId = file.replace('.json', '')
        if (!manifest.boards.some(b => b.id === boardId)) {
          try {
            await readJSON<BoardSnapshot>(`${boardsDir}/${file}`)
            manifest.boards.push({
              id: boardId,
              name: `Recovered board ${boardId}`,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            })
            actions.push(`Added orphan board file ${boardId} to manifest`)
          } catch {
            actions.push(`Skipped invalid board file ${boardId}`)
          }
        }
      }
    }

    if (actions.length > 0) {
      const cards = await this.loadAllCards()
      await this.saveManifest({ boards: manifest.boards })
      await this.saveMetadata({ version: 1, cardCount: cards.length, boardCount: manifest.boards.length, lastModified: Date.now() })
      return { repaired: true, actions }
    }

    return { repaired: false, actions }
  }
}
