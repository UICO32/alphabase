import { useEffect, useRef, useState, useCallback } from 'react'
import { useCardStore } from '../stores/cardStore'
import { useBoardStore } from '../stores/boardStore'
import { useTrashStore } from '../stores/trashStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { useTagStore } from '../stores/tagStore'
import { useProjectStore } from '../stores/projectStore'
import { useEvent } from './useEvent'
import { WorkspaceService } from '../services/WorkspaceService'
import { getBackupCapabilities } from '../platform/electronCapabilities'
import { migrateFromLocalStorageIfNeeded } from '../utils/workspace/migrateFromLocalStorage'
import { WorkspaceSyncEngine } from '../sync/syncEngine'
import { removeLegacyFlomoCredentials } from '../sync/flomoSyncState'
import { notifyError } from '../utils/notify'
import { initElectronFSAdapter, cardFileToGlobalCard } from '../utils/workspace'
import { DEFAULT_BOARD_VIEWPORT, getPersistedBoardViewport, type ConflictDiffItem, type ProjectData } from '../utils/workspace/types'
import { createFileSystemBackup, startAutoBackup, stopAutoBackup, listFileSystemBackups, restoreFromBackup, getFileSystemBackupSummary, listRestoreResidues } from '../stores/backupStore'
import { setActiveSyncEngine, discardActiveSyncEngine, getActiveSyncEngine } from '../sync/syncEngineRef'
import { setupSubscriptions, cleanupSubscriptions } from '../sync/subscriptionManager'
import { beginWorkspaceRun, isCurrentWorkspaceRun } from '../sync/workspaceSwitchController'
import { embeddingStore } from '../stores/embeddingStore'
import type { CardColor } from '../types/card'
import type { BackupSummary, ConflictData } from '../components/ui/WorkspaceConflictDialog'
import { migrateInlineImagesForWorkspace } from '../media/migrateInlineImages'
import { hasInlineMediaNodes, migrateInlineMediaNodes } from '../media/migrateInlineMediaNodes'
import { storeImageDataUrlForWorkspace } from '../media/imagePipeline'
import { getStartupCapabilities } from '../platform/electronCapabilities'
import { auditWorkspaceEvent, auditWorkspaceHealth } from '../utils/workspace/audit'
import { isWorkspaceActive } from '../sync/workspaceGuard'

const LAST_WORKSPACE_KEY = 'hepta-last-workspace-path'

function emitStartupProgress(step: string, progress: number, total: number) {
  console.log(`[renderer] emitStartupProgress: step="${step}" progress=${progress} total=${total}`)
  const capabilities = getStartupCapabilities()
  if (capabilities.ok) capabilities.value.notifyProgress({ step, progress, total })
}

function notifyDataReady() {
  const capabilities = getStartupCapabilities()
  if (capabilities.ok) capabilities.value.notifyDataReady()
}

const __t = { start: 0, steps: [] as { name: string; ms: number }[] }
function stepTime(name: string) {
  const now = performance.now()
  if (__t.start === 0) __t.start = now
  __t.steps.push({ name, ms: Math.round(now - __t.start) })
  console.log(`[startup-renderer] ${name}: ${Math.round(now - __t.start)}ms`)
}

/** 返回取消函数，供工作区切换时清理未执行的空闲任务。 */
function scheduleIdleTask(callback: () => void, timeout?: number): () => void {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    const id = window.requestIdleCallback(() => callback(), timeout ? { timeout } : undefined)
    return () => window.cancelIdleCallback(id)
  }
  const id = globalThis.setTimeout(callback, timeout ?? 0)
  return () => globalThis.clearTimeout(id)
}

function describeLoadError(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error)
  return `工作区加载失败：${detail}`
}

/**
 * 恢复替换阶段被打断时会在工作区根目录留下 .backup-restore-stage-* / -rollback-*：
 * 那时原有 cards/boards 已被移走、新的还没装进来，磁盘数据可能不完整。
 * 这里只检测 + 审计 + 提示用户，绝不自动回滚——回滚必须基于安全备份并由用户确认。
 */
async function reportRestoreResidue(workspacePath: string): Promise<void> {
  try {
    const residues = await listRestoreResidues(workspacePath)
    if (residues.length === 0) return
    const latest = residues[0]
    const startedAt = latest.startedAt ?? latest.modifiedAt
    const when = startedAt > 0 ? new Date(startedAt).toLocaleString() : '未知时间'
    auditWorkspaceEvent({
      level: 'warn',
      action: 'restore-residue-detected',
      workspacePath,
      path: latest.path,
      details: {
        count: residues.length,
        residues: residues.map(({ kind, name, startedAt: started, modifiedAt, cardCount, boardCount }) => ({
          kind, name, startedAt: started, modifiedAt, cardCount, boardCount,
        })),
      },
    })
    const latestKind = latest.kind === 'rollback' ? '被移走的旧数据暂存目录' : '待安装的暂存目录'
    notifyError(
      `检测到 ${residues.length} 个未完成的备份恢复残留（最近一次 ${when}，${latestKind}）。`
      + '请在设置的导入与导出页选择「检查并修复工作区」。',
      { duration: 15000 },
    )
  } catch (error) {
    console.error('[workspace] 恢复残留检测失败', error)
  }
}

export function useWorkspaceDataLoader() {
  const [initKey, setInitKey] = useState(0)
  const [dataReady, setDataReady] = useState(false)
  const [conflict, setConflict] = useState<ConflictData | null>(null)
  const [pendingWorkspacePath, setPendingWorkspacePath] = useState<string | null>(null)
  const [workspacePathState, setWorkspacePath] = useState<string | null>(() => localStorage.getItem(LAST_WORKSPACE_KEY))
  const [latestBackupSummary, setLatestBackupSummary] = useState<ConflictData['latestBackup']>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const backupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelIdleRef = useRef<(() => void) | null>(null)
  const embeddingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const embeddingIdleRef = useRef<(() => void) | null>(null)
  // 修复成功后按当前磁盘重建记录：此时用户已经明确选了处理方式，不能再弹回冲突。
  const skipValidationOnceRef = useRef(false)
  // 切换目标路径：由 workspace-changed → reinit-workspace 显式传递。
  // 不能只依赖 localStorage——在途的旧加载收尾时会把 localStorage 写回旧路径。
  const nextWorkspacePathRef = useRef<string | null>(null)

  // 延迟任务（自动备份、内联媒体迁移）属于当前加载的工作区，切换时必须取消。
  const cancelDeferredWork = useCallback(() => {
    if (backupTimerRef.current !== null) {
      clearTimeout(backupTimerRef.current)
      backupTimerRef.current = null
    }
    if (cancelIdleRef.current) {
      cancelIdleRef.current()
      cancelIdleRef.current = null
    }
    if (embeddingTimerRef.current !== null) {
      clearTimeout(embeddingTimerRef.current)
      embeddingTimerRef.current = null
    }
    if (embeddingIdleRef.current) {
      embeddingIdleRef.current()
      embeddingIdleRef.current = null
    }
  }, [])

  // 放弃当前工作区：停掉订阅并丢弃挂起写入，保证取消/失败路径不落盘。
  const abortActiveWorkspace = useCallback(() => {
    cleanupSubscriptions()
    discardActiveSyncEngine()
  }, [])

  const loadWorkspaceData = useCallback(async (workspacePath: string, skipValidation: boolean = false) => {
    cancelDeferredWork()
    setLoadError(null)
    setWorkspacePath(workspacePath)
    // 每次加载都是新运行；更新的切换会让本次运行过期，过期后不得再写 store 或建立订阅。
    const run = beginWorkspaceRun()
    __t.start = 0; __t.steps = []
    stepTime('loadWorkspaceData-enter')
    const service = new WorkspaceService()
    service.setWorkspacePath(workspacePath)
    await auditWorkspaceHealth(workspacePath, 'loadWorkspaceData-enter')
    // 非阻塞：检测上次恢复是否被中断，只审计并提示，不改变任何磁盘数据。
    void reportRestoreResidue(workspacePath)

    emitStartupProgress('加载数据...', 0, 4)

    // Load all data in one pass: manifest + cards + metadata
    // syncEngine.init 负责创建 cards/boards/trash 目录，loadAllCards 依赖目录存在。
    // 并行执行在首次加载（目录不存在）时必然竞态，init 必须先于读完成。
    const syncEngine = new WorkspaceSyncEngine()
    await syncEngine.init(workspacePath)
    const abandonIfStale = () => {
      // 只清理本次运行自己创建的引擎与订阅，不能动更新运行已经接管的部分。
      if (getActiveSyncEngine() === syncEngine) {
        cleanupSubscriptions()
        discardActiveSyncEngine()
      } else {
        syncEngine.discard()
      }
    }
    if (!isCurrentWorkspaceRun(run)) {
      abandonIfStale()
      return
    }
    await auditWorkspaceHealth(workspacePath, 'loadWorkspaceData-after-sync-init')
    await removeLegacyFlomoCredentials(workspacePath).catch(() => {
      if (isCurrentWorkspaceRun(run)) {
        notifyError('无法清理旧版 flomo 登录信息，请确认工作区可写后重新打开。')
      }
    })
    const [manifest, cardFiles, metadata, projectFiles, boardSnapshots, trashItems] = await Promise.all([
      service.loadManifest(),
      service.loadAllCards(),
      service.loadMetadata(),
      service.loadAllProjects(),
      service.loadAllBoards(),
      service.loadAllTrash(),
    ])
    if (!isCurrentWorkspaceRun(run)) {
      abandonIfStale()
      return
    }
    await auditWorkspaceHealth(workspacePath, 'loadWorkspaceData-after-read', {
      loadedCards: cardFiles.length,
      manifestBoards: manifest.boards.length,
      metadataCards: metadata?.cardCount ?? null,
      metadataBoards: metadata?.boardCount ?? null,
    })
    if (!isCurrentWorkspaceRun(run)) {
      abandonIfStale()
      return
    }
    stepTime('data-loaded')
    emitStartupProgress('处理卡片...', 1, 4)

    const globalCards: Record<string, ReturnType<typeof cardFileToGlobalCard>> = {}
    for (const cf of cardFiles) {
      globalCards[cf.id] = cardFileToGlobalCard(cf)
    }
    const missingBoards = manifest.boards.filter(board => !boardSnapshots.has(board.id)).map(board => board.id)
    if (missingBoards.length && (!metadata || skipValidation)) {
      throw new Error(`画板文件缺失：${missingBoards.slice(0, 3).join('、')}。请先修复工作区，避免写入空画板。`)
    }

    // Load cards into store first (without previewHTML generation — deferred to render)
    useBoardStore.getState().setBoards(manifest.boards)

    // Load projects (isProject 画布的配套元数据)；须在 setupSubscriptions 之前写入，避免触发回写
    const projectsMap: Record<string, ProjectData> = {}
    for (const [boardId, data] of projectFiles) {
      projectsMap[boardId] = data
    }
    useProjectStore.getState().loadProjects(projectsMap)

    await useCardStore.getState().reloadFromDB(globalCards)
    stepTime('cards+boards-loaded')
    if (!isCurrentWorkspaceRun(run)) {
      abandonIfStale()
      return
    }

    // 加载标签库（非关键路径，失败不影响主流程）
    useTagStore.getState().loadState().catch(() => {})

    emitStartupProgress('加载画板...', 2, 4)

    // Apply board snapshots
    for (const [boardId, snapshot] of boardSnapshots) {
      const viewport = getPersistedBoardViewport(snapshot.viewport)
      useBoardStore.getState().saveBoardData(boardId, {
        nodes: snapshot.nodes,
        edges: snapshot.edges,
        viewport,
      })
    }

    // Set active board after all board data is loaded
    const lastBoardId = useBoardStore.getState().activeBoardId || manifest.boards[0]?.id
    if (lastBoardId) {
      useBoardStore.getState().setActiveBoard(lastBoardId)
    }

    stepTime('boards-loaded')

    // Validation — skip if requested, or defer if no metadata
    if (!skipValidation && metadata) {
      const cardCountMismatch = metadata.cardCount !== cardFiles.length
      // 以 manifest 的可见画板数为准：磁盘上残留的孤立画板文件不算“丢数据”，
      // 否则删除画板后重载会误判成冲突，修复流程还会把它当成找回的画板。
      const boardCountMismatch = metadata.boardCount !== manifest.boards.length

      if (!isCurrentWorkspaceRun(run)) {
        abandonIfStale()
        return
      }

      if (missingBoards.length > 0 || cardCountMismatch || boardCountMismatch) {
        // 历史元数据只有数量，无法根据更新时间推断哪些卡片是新增的。
        const diffItems: ConflictDiffItem[] = missingBoards.map(id => ({
          id, title: id, type: 'board', diffType: 'missing',
        }))

        auditWorkspaceEvent({
          level: 'warn',
          action: 'workspace-conflict-detected',
          workspacePath,
          details: {
            expectedCards: metadata.cardCount,
            actualCards: cardFiles.length,
            expectedBoards: metadata.boardCount,
            actualBoards: manifest.boards.length,
            missingBoards,
            cardCountMismatch,
            boardCountMismatch,
          },
        })
        setConflict({
          expectedCards: metadata.cardCount,
          actualCards: cardFiles.length,
          expectedBoards: metadata.boardCount,
          actualBoards: manifest.boards.length,
          metadataTime: metadata.lastModified,
          diffItems,
        })
        setPendingWorkspacePath(workspacePath)
        setLatestBackupSummary(undefined)
        // 桌面端列表已经校验过备份并带有计数，避免为读取摘要再次扫描整库。
        const latest = async () => {
          const api = getBackupCapabilities()
          if (api.ok) return (await api.value.listRecent(workspacePath))[0] ?? null
          const [newest] = await listFileSystemBackups(workspacePath)
          return newest ? getFileSystemBackupSummary(newest.timestamp, workspacePath) : null
        }
        void latest().catch(() => null).then(summary => {
          if (isCurrentWorkspaceRun(run)) setLatestBackupSummary(summary)
        })
        syncEngine.discard()
        setDataReady(true)
        notifyDataReady()
        return
      }
    }

    // 冲突确认前保持只读，防止加载过程把不完整的快照写回磁盘。
    setActiveSyncEngine(syncEngine)
    setupSubscriptions(syncEngine)
    emitStartupProgress('加载回收站...', 3, 4)

    migrateFromLocalStorageIfNeeded()

    try {
      // 恢复后若旧 trash 文件未成功删除，不能在下次打开时重新删除有效卡片。
      const manifestBoardIds = new Set(manifest.boards.map(board => board.id))
      const validItems = trashItems.filter(item => item.expiresAt > Date.now()
        && (item.kind !== 'board' || !manifestBoardIds.has(item.cardId))
        && (!globalCards[item.cardId] || globalCards[item.cardId].deletedAt)).map(item => ({
        ...item,
        color: (item.color as CardColor) || 'white',
      }))
      useTrashStore.setState({ items: validItems })

      const cardStore = useCardStore.getState()
      const cardItems = validItems.filter(item => item.kind !== 'board')
      for (const item of cardItems) {
        const card = cardStore.cards[item.cardId]
        if (!card) {
          useCardStore.getState().addCard({
            id: item.cardId,
            content: item.content,
            color: (item.color as CardColor) || 'white',
            createdAt: item.createdAt,
            title: item.title,
            deletedAt: item.deletedAt,
          })
        }
      }

      for (const card of Object.values(cardStore.cards)) {
        if (card.deletedAt && !cardItems.some(t => t.cardId === card.id)) {
          useTrashStore.getState().addItem({
            id: `trash-${card.id}`,
            cardId: card.id,
            title: card.title || '无标题',
            content: card.content,
            color: card.color,
            createdAt: card.createdAt,
            enforceInitialHeading: card.enforceInitialHeading,
            fixedHeight: card.fixedHeight,
            collapsed: card.collapsed,
          })
        }
      }
    } catch {
      /* noop */
    }

    if (!isCurrentWorkspaceRun(run)) {
      abandonIfStale()
      return
    }

    stepTime('trash-loaded')

    emitStartupProgress('启动完成', 4, 4)

    void service.cleanExpiredTrash().catch(() => {})
    syncEngine.scheduleWriteMetadata({
      version: 1,
      cardCount: cardFiles.length,
      boardCount: manifest.boards.length,
      lastModified: Date.now(),
    })

    // Delay backup + autoBackup 5s to avoid competing with startup.
    // 5 秒内可能已经切换工作区：执行前确认归属，避免给旧目录备份、或顶掉新工作区的自动备份。
    backupTimerRef.current = setTimeout(() => {
      backupTimerRef.current = null
      if (!isWorkspaceActive(workspacePath)) return
      createFileSystemBackup(workspacePath).catch(() => {})
      startAutoBackup(workspacePath)
    }, 5000)

    const name = workspacePath.split(/[\\/]/).filter(Boolean).pop() || '未命名工作区'
    useWorkspaceStore.getState().setCurrentWorkspace({
      path: workspacePath,
      name,
      lastOpened: Date.now(),
    })
    localStorage.setItem(LAST_WORKSPACE_KEY, workspacePath)

    stepTime('dataReady')
    const totalMs = __t.steps[__t.steps.length - 1].ms
    console.log('[startup-renderer] total data load:', totalMs, 'ms')
    console.log('[startup-renderer] breakdown:', __t.steps.map(s => `${s.name}=${s.ms}`).join(', '))
    try {
      sessionStorage.setItem('hepta-startup-log', JSON.stringify({ totalMs, steps: __t.steps }))
    } catch { /* noop */ }
    try {
      const capabilities = getStartupCapabilities()
      if (capabilities.ok) await capabilities.value.log({ totalMs, steps: __t.steps })
    } catch { /* noop */ }
    if (!isCurrentWorkspaceRun(run)) {
      abandonIfStale()
      return
    }
    setDataReady(true)
    notifyDataReady()
    await auditWorkspaceHealth(workspacePath, 'loadWorkspaceData-ready')
    // 画布和卡片库按可见范围读取缓存。全库预生成会反复替换 cards，触发排序和同步扫描。
    cancelIdleRef.current = scheduleIdleTask(async () => {
      cancelIdleRef.current = null
      if (!isWorkspaceActive(workspacePath)) return
      const cards = useCardStore.getState().cards
      const boardStore = useBoardStore.getState()
      const hasInlineCards = Object.values(cards).some((card) => card.content?.includes('data:image/'))
      const hasInlineBoards = Object.values(boardStore.boardData).some((data) => hasInlineMediaNodes(data.nodes))
      if (!hasInlineCards && !hasInlineBoards) return

      const safetyBackupPath = await createFileSystemBackup(workspacePath)
      if (!safetyBackupPath || !isWorkspaceActive(workspacePath)) return

      for (const card of Object.values(cards)) {
        if (!card.content) continue
        // 每次迁移前都校验归属：切换工作区后不能再改当前卡片列表。
        if (!isWorkspaceActive(workspacePath)) return
        try {
          const result = await migrateInlineImagesForWorkspace(workspacePath, card.content)
          if (result.changed) useCardStore.getState().updateCard(card.id, { content: result.content })
        } catch { /* preserve the legacy value and continue */ }
      }

      for (const [boardId, data] of Object.entries(boardStore.boardData)) {
        if (!hasInlineMediaNodes(data.nodes)) continue
        if (!isWorkspaceActive(workspacePath)) return
        try {
          const result = await migrateInlineMediaNodes(
            data.nodes,
            (dataUrl) => storeImageDataUrlForWorkspace(workspacePath, dataUrl),
          )
          if (!result.changed) continue
          boardStore.saveBoardData(boardId, { ...data, nodes: result.nodes })
          syncEngine.scheduleWriteBoard(boardId, {
            version: 2,
            nodes: result.nodes as Parameters<typeof syncEngine.scheduleWriteBoard>[1]['nodes'],
            edges: data.edges as Parameters<typeof syncEngine.scheduleWriteBoard>[1]['edges'],
            viewport: data.viewport ?? DEFAULT_BOARD_VIEWPORT,
          }, 0)
        } catch { /* preserve the legacy value and continue */ }
      }
    }, 10000)

    // 嵌入模型初始化（读向量库、加载 ONNX、恢复索引）延后到首屏稳定后再做，
    // 避免与画布首帧、工作区读取争用主线程和磁盘。
    if (embeddingTimerRef.current !== null) clearTimeout(embeddingTimerRef.current)
    embeddingTimerRef.current = setTimeout(() => {
      embeddingTimerRef.current = null
      embeddingIdleRef.current = scheduleIdleTask(() => {
        embeddingIdleRef.current = null
        if (!isWorkspaceActive(workspacePath)) return
        embeddingStore.getState().initAndEnsureIndexed(workspacePath, undefined, { deferIndexing: true })
          .catch((err: unknown) => {
            console.error('[workspace] embedding init failed:', err)
          })
      }, 1500)
    }, 1200)
  }, [cancelDeferredWork])

  const handleConflictChoice = useCallback(async (choice: 'backup' | 'continue' | 'cancel', snapshot?: BackupSummary) => {
    // 加载失败时没有待确认的冲突，当前工作区就是出错的那一个。
    const workspacePath = pendingWorkspacePath ?? workspacePathState
    setConflict(null)
    setPendingWorkspacePath(null)

    if (workspacePath) {
      auditWorkspaceEvent({
        action: 'workspace-conflict-choice',
        workspacePath,
        details: { choice },
      })
      await auditWorkspaceHealth(workspacePath, 'conflict-choice-before', { choice })
    }

    if (choice === 'cancel') {
      // 取消必须保持只读：丢弃挂起写入、不创建演示卡片/默认画板。
      abortActiveWorkspace()
      useWorkspaceStore.getState().setCurrentWorkspace(null)
      if (workspacePath && localStorage.getItem(LAST_WORKSPACE_KEY) === workspacePath) {
        localStorage.removeItem(LAST_WORKSPACE_KEY)
      }
      setDataReady(false)
      setLoadError('已取消加载该工作区，磁盘上的数据没有被修改。请重新选择工作区。')
      notifyDataReady()
      return
    }

    if (!workspacePath) return
    setDataReady(false)

    if (choice === 'backup') {
      const latestBackup = snapshot ?? latestBackupSummary
      if (!latestBackup) {
        setLoadError('备份已不可用，请重新检查工作区。')
        return
      }
      const result = await restoreFromBackup(latestBackup.timestamp, workspacePath)
      if (!result.success) {
        setLoadError(`恢复备份失败：${result.error || '未知错误'}。请检查恢复提示或执行工作区修复。`)
        notifyDataReady()
        return
      }
      await auditWorkspaceHealth(workspacePath, 'conflict-choice-backup-restored', { timestamp: latestBackup.timestamp })
    }
    try {
      await loadWorkspaceData(workspacePath, true)
    } catch (error) {
      abortActiveWorkspace()
      console.error('[workspace] loadWorkspaceData after conflict choice failed:', error)
      setLoadError(describeLoadError(error))
      notifyDataReady()
    }
  }, [pendingWorkspacePath, workspacePathState, loadWorkspaceData, abortActiveWorkspace, latestBackupSummary])

  useEvent('reinit-workspace', (detail) => {
    // 让在途加载立即过期，避免旧流程在 effect 重跑前继续写 store。
    nextWorkspacePathRef.current = detail?.path ?? null
    skipValidationOnceRef.current = detail?.skipValidation ?? false
    setWorkspacePath(detail?.path ?? null)
    beginWorkspaceRun()
    cancelDeferredWork()
    setInitKey(k => k + 1)
    setDataReady(false)
    setLoadError(null)
    setConflict(null)
    setPendingWorkspacePath(null)
    setLatestBackupSummary(null)
  }, [cancelDeferredWork])

  useEffect(() => {
    let cancelled = false

    ;(async () => {
      try {
        const workspacePath = nextWorkspacePathRef.current ?? localStorage.getItem(LAST_WORKSPACE_KEY)

if (!workspacePath) {
	          setWorkspacePath(null)
	          emitStartupProgress('初始化工作区...', 0, 4)
	          await initElectronFSAdapter()
	          emitStartupProgress('加载卡片数据...', 1, 4)
	          // 不插入 demo 卡片——空工作区显示空画布装饰引导页
	          emitStartupProgress('加载画板...', 2, 4)
	          // 创建默认空画板
	          const boardStore = useBoardStore.getState()
	          boardStore.addBoard({
	            id: 'board-default',
	            name: '默认画板',
	            createdAt: Date.now(),
	            updatedAt: Date.now(),
	          })
	          boardStore.setActiveBoard('board-default')
	          boardStore.setLoaded(true)
	          emitStartupProgress('准备就绪', 4, 4)
	          const ms = Math.round(performance.now())
	          console.log(`[startup-renderer] empty workspace ready: ${ms}ms`)
	          try {
	            const capabilities = getStartupCapabilities()
	            if (capabilities.ok) await capabilities.value.log({ totalMs: ms, steps: [{ name: 'empty-ready', ms }] })
	          } catch { /* noop */ }
	          if (!cancelled) { setDataReady(true); notifyDataReady() }
	          return
	        }

        await initElectronFSAdapter()

        if (!cancelled) {
          const skipValidation = skipValidationOnceRef.current
          skipValidationOnceRef.current = false
          await loadWorkspaceData(workspacePath, skipValidation)
        }
      } catch (err) {
        abortActiveWorkspace()
        console.error('[workspace] loadWorkspaceData failed:', err)
        if (!cancelled) {
          setDataReady(false)
          setLoadError(describeLoadError(err))
          notifyDataReady()
        }
      }
    })()

    return () => {
      cancelled = true
      cancelDeferredWork()
      stopAutoBackup()
    }
  }, [initKey, loadWorkspaceData, cancelDeferredWork, abortActiveWorkspace])

  const repair = async () => {
    const path = pendingWorkspacePath ?? nextWorkspacePathRef.current ?? workspacePathState ?? localStorage.getItem(LAST_WORKSPACE_KEY)
    const api = getBackupCapabilities()
    if (!path || !api.ok || !api.value.repair) {
      notifyError('修复功能仅在桌面客户端可用，请选择其他工作区。')
      return
    }
    cancelDeferredWork()
    abortActiveWorkspace()
    setConflict(null)
    setPendingWorkspacePath(null)
    setDataReady(false)
    setLoadError(null)
    try {
      const result = await api.value.repair(path)
      if (!result.success) throw new Error(result.error || '未能修复工作区')
    } catch (error) {
      setLoadError(`修复未完成：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    try {
      // 用户已确认修复，按当前文件重建记录，不再用旧记录判定冲突。
      await loadWorkspaceData(path, true)
    } catch (error) {
      setLoadError(describeLoadError(error))
      notifyDataReady()
    }
  }

  return { dataReady, conflict, latestBackupSummary, workspacePath: workspacePathState, handleConflictChoice, loadError, repair }
}
