import { writeFile, deleteFile, exists, mkdir, rename } from '../utils/workspace/fs'
import type { CardFile, BoardSnapshot, BoardManifest, TrashFile, WorkspaceMetadata, ProjectData } from '../utils/workspace/types'
import { useEventBus } from '../stores/eventBus'
import { auditWorkspaceEvent, auditWorkspaceHealth } from '../utils/workspace/audit'

export class WorkspaceSyncEngine {
  private cardsDir: string = ''
  private boardsDir: string = ''
  private trashDir: string = ''
  private projectsDir: string = ''
  private workspacePath: string = ''
  private pendingWrites = new Map<string, { data: string; timer?: ReturnType<typeof setTimeout> }>()
  /** 拖拽期间被抑制的画板快照：不排盘，但保留最新值供 flush（关闭窗口/切工作区）使用。 */
  private deferredBoardWrites = new Map<string, string>()
  /** 每个路径正在进行的写链。 */
  private writeQueues = new Map<string, Promise<void>>()
  private running = false
  private isDragging = false

  constructor() {}

  setDragging(isDragging: boolean): void {
    this.isDragging = isDragging
    // 松手后由节点/边变化的防抖写最终快照，拖拽期间的中间快照不必再写。
    if (!isDragging) this.deferredBoardWrites.clear()
  }

  async init(workspacePath: string) {
    this.workspacePath = workspacePath
    this.cardsDir = joinPath(workspacePath, 'cards')
    this.boardsDir = joinPath(workspacePath, 'boards')
    this.trashDir = joinPath(workspacePath, 'trash')
    this.projectsDir = joinPath(workspacePath, 'projects')

    await auditWorkspaceHealth(workspacePath, 'sync-init-before-directory-check')
    for (const dir of [this.cardsDir, this.boardsDir, this.trashDir, this.projectsDir]) {
      if (!(await exists(dir))) {
        auditWorkspaceEvent({
          action: 'sync-init-create-missing-directory',
          workspacePath,
          path: dir,
        })
        await mkdir(dir)
      }
    }
    await auditWorkspaceHealth(workspacePath, 'sync-init-after-directory-check')

    this.running = true
  }

  stop(): Promise<void> {
    this.running = false
    return this.flushAll()
  }

  /** 丢弃所有未写盘的挂起写入。取消加载工作区时用，保证不产生任何磁盘写入。 */
  discard(): void {
    for (const { timer } of this.pendingWrites.values()) clearTimeout(timer)
    this.pendingWrites.clear()
    this.deferredBoardWrites.clear()
    this.running = false
  }

  private drainPending(): void {
    const entries = new Map<string, string>()
    for (const [path, { data, timer }] of this.pendingWrites) {
      clearTimeout(timer)
      entries.set(path, data)
    }
    // 拖拽中被抑制的快照也一起排空：进程要关闭时，中间快照也比丢失好。
    for (const [path, data] of this.deferredBoardWrites) entries.set(path, data)
    this.pendingWrites.clear()
    this.deferredBoardWrites.clear()

    for (const [path, data] of entries) void this.writeEntry(path, data)
  }

  // 统一的写入入口，避免 flushNow/flushAll/executeWrite 中重复的 tmp+rename 逻辑。
  // 同一路径的写入必须串行：临时文件名固定为 `${path}.tmp`，两次并发写会互相消费
  // 对方的临时文件，后到的 rename 直接 ENOENT（真实审计日志里 `_metadata.json.tmp`
  // 就是这么失败的：连续新建卡片 → addCard 里的 flushAll 与上一轮 flush 重叠）。
  // 串行链同时保证了「后排队的数据后落盘」，不会出现旧快照覆盖新快照。
  private writeEntry(path: string, data: string): Promise<void> {
    const previous = this.writeQueues.get(path) ?? Promise.resolve()
    const next: Promise<void> = previous.then(async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await this.commitWrite(path, data)
          return
        } catch (err) {
          // 新操作已经接手该路径时，旧版本不得重新排队。
          if (this.writeQueues.get(path) !== next || this.pendingWrites.has(path)) return
          if (attempt === 0) continue
          // 持续失败时保留到下一次刷新，避免后台无限重试。
          if (this.running) this.pendingWrites.set(path, { data })
          useEventBus.getState().emit('write-error', {
            path,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
    })
    this.writeQueues.set(path, next)
    void next.then(() => {
      if (this.writeQueues.get(path) === next) this.writeQueues.delete(path)
    })
    return next
  }

  private async commitWrite(path: string, data: string): Promise<void> {
    if (data === '__DELETE__') {
      if (await exists(path)) await deleteFile(path)
    } else {
      const tmpPath = path + '.tmp'
      await writeFile(tmpPath, data)
      await rename(tmpPath, path)
    }
  }

  /** Flush all pending writes immediately (fire-and-forget) */
  flushNow(): void {
    this.drainPending()
  }

  isRunning() { return this.running }

  getWorkspacePath() { return this.workspacePath }

  private stringify(data: unknown, pretty = true) {
    return JSON.stringify(data, null, pretty ? 2 : undefined)
  }

  // A failed import must not be retried later as a hidden card.
  async persistNewCard(card: CardFile): Promise<void> {
    if (!this.running || !/^[a-zA-Z0-9_-]+$/.test(card.id)) throw new Error('工作区未就绪或卡片 ID 无效')
    const path = joinPath(this.cardsDir, `${card.id}.json`)
    if (this.pendingWrites.has(path) || this.writeQueues.has(path) || await exists(path)) {
      throw new Error('卡片已存在')
    }
    await this.commitWrite(path, this.stringify(card))
  }

  async persistNewBoard(
    boardId: string,
    snapshot: BoardSnapshot,
    getManifest: () => BoardManifest,
  ): Promise<void> {
    if (!this.running || !/^[a-zA-Z0-9_-]+$/.test(boardId)) throw new Error('工作区未就绪或画板 ID 无效')
    const boardPath = joinPath(this.boardsDir, `${boardId}.json`)
    const manifestPath = joinPath(this.boardsDir, '_manifest.json')
    const pendingManifest = this.pendingWrites.get(manifestPath)
    if (pendingManifest) {
      clearTimeout(pendingManifest.timer)
      this.pendingWrites.delete(manifestPath)
      void this.writeEntry(manifestPath, pendingManifest.data)
    }
    const previous = this.writeQueues.get(manifestPath) ?? Promise.resolve()
    const write = previous.then(async () => {
      if (!this.running || await exists(boardPath)) throw new Error('工作区未就绪或画板已存在')
      try {
        await this.commitWrite(boardPath, this.stringify(snapshot, false))
        if (!this.running) throw new Error('工作区已切换')
        await this.commitWrite(manifestPath, this.stringify(getManifest()))
      } catch (error) {
        const cleanup = await Promise.allSettled([
          this.commitWrite(boardPath, '__DELETE__'),
          this.commitWrite(boardPath + '.tmp', '__DELETE__'),
          this.commitWrite(manifestPath + '.tmp', '__DELETE__'),
        ])
        if (cleanup.some(result => result.status === 'rejected')) {
          throw Object.assign(new Error('未能创建画板，且临时文件清理失败，请检查工作区目录权限。'), { cause: error })
        }
        throw error
      }
    })
    // 普通后台写入应继续排队，严格写入的错误只交给本次创建操作。
    const done = write.catch(() => {})
    this.writeQueues.set(manifestPath, done)
    try {
      await write
    } finally {
      if (this.writeQueues.get(manifestPath) === done) this.writeQueues.delete(manifestPath)
    }
  }

  scheduleWriteCard(card: CardFile, debounceMs = 500) {
    const path = joinPath(this.cardsDir, `${card.id}.json`)
    this.scheduleWrite(path, this.stringify(card), debounceMs)
  }

  private scheduleDelete(baseDir: string, fileName: string) {
    // 同一路径只有一个待处理操作，恢复和删除必须能互相取消。
    this.scheduleWrite(joinPath(baseDir, fileName), '__DELETE__', 500)
  }

  scheduleDeleteCard(cardId: string) {
    this.scheduleDelete(this.cardsDir, `${cardId}.json`)
  }

  scheduleWriteBoard(boardId: string, snapshot: BoardSnapshot, debounceMs = 600) {
    const path = joinPath(this.boardsDir, `${boardId}.json`)
    const data = this.stringify(snapshot, false)
    if (this.isDragging) {
      // 拖拽期间不排盘（避免每帧写盘），但保留最新快照供 flush 使用。
      this.deferredBoardWrites.set(path, data)
      return
    }
    this.scheduleWrite(path, data, debounceMs)
  }

  scheduleWriteManifest(manifest: BoardManifest, debounceMs = 300) {
    const path = joinPath(this.boardsDir, '_manifest.json')
    this.scheduleWrite(path, this.stringify(manifest), debounceMs)
  }

  /** 仅在回收站彻底删除画板时调用；普通删除只更新清单，保留快照文件。 */
  scheduleDeleteBoard(boardId: string) {
    this.scheduleDelete(this.boardsDir, `${boardId}.json`)
  }

  scheduleWriteMetadata(metadata: WorkspaceMetadata, debounceMs = 300) {
    const path = joinPath(this.workspacePath, '_metadata.json')
    this.scheduleWrite(path, this.stringify(metadata), debounceMs)
  }

  scheduleWriteTrash(item: TrashFile, debounceMs = 500) {
    const path = joinPath(this.trashDir, `${item.cardId}.trash.json`)
    this.scheduleWrite(path, this.stringify(item), debounceMs)
  }

  scheduleDeleteTrashFile(cardId: string) {
    this.scheduleDelete(this.trashDir, `${cardId}.trash.json`)
  }

  scheduleWriteProject(data: ProjectData, debounceMs = 300) {
    const path = joinPath(this.projectsDir, `${data.boardId}.json`)
    this.scheduleWrite(path, this.stringify(data), debounceMs)
  }

  scheduleDeleteProject(boardId: string) {
    this.scheduleDelete(this.projectsDir, `${boardId}.json`)
  }

  private scheduleWrite(path: string, data: string, debounceMs: number) {
    if (!this.running) return
    const existing = this.pendingWrites.get(path)
    if (existing) clearTimeout(existing.timer)
    this.pendingWrites.set(path, {
      data,
      timer: setTimeout(() => this.executeWrite(path, data), debounceMs),
    })
  }

  private async executeWrite(path: string, data: string) {
    this.pendingWrites.delete(path)
    if (!this.running && data === '__DELETE__') return
    await this.writeEntry(path, data)
  }

  flushAll(): Promise<void> {
    this.drainPending()
    return this.awaitIdleWrites()
  }

  /** 备份、替换和退出前要求磁盘与当前快照一致。普通后台刷新仍保留失败项。 */
  async flushForSnapshot(): Promise<void> {
    await this.flushAll()
    if (this.pendingWrites.size || this.deferredBoardWrites.size) {
      throw new Error('仍有文件未写入磁盘，请检查磁盘空间和目录权限后重试。')
    }
  }

  /** 等待所有仍在进行/排队的写入落盘（含本次 flush 之前就已开始的写）。 */
  private async awaitIdleWrites(): Promise<void> {
    while (this.writeQueues.size > 0) {
      await Promise.all([...this.writeQueues.values()])
    }
  }
}

function joinPath(...parts: string[]): string {
  return parts.join('/').replace(/\\/g, '/')
}
