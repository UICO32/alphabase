import { useEffect, useCallback, lazy, Suspense, useState } from 'react'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ReactFlowCanvas } from './components/canvas/ReactFlowCanvas'
import { LeftPanel } from './components/ui/LeftPanel'
import { RightPanel } from './components/ui/RightPanel'
import { Toolbar } from './components/ui/Toolbar'
import { ClipUrlBar } from './components/ui/ClipUrlBar'
import { TitleBar } from './components/ui/TitleBar'
import { WorkspaceChromeSurface } from './components/ui/WorkspaceChromeSurface'
import { useViewStore } from './stores/viewStore'
import { useLibraryStore } from './stores/libraryStore'
import { usePanelStore } from './stores/panelStore'
import { useCardStore } from './stores/cardStore'
import { startContentIndex } from './stores/contentIndex'
import { useBoardStore } from './stores/boardStore'
import { useTrashStore } from './stores/trashStore'
import { useWorkspaceStore } from './stores/workspaceStore'
import { emit } from './stores/eventBus'
import { useEvent } from './hooks/useEvent'
import { flushActiveSyncEngine, getActiveSyncEngine, stopActiveSyncEngine } from './sync/syncEngineRef'
import { cleanupSubscriptions } from './sync/subscriptionManager'
import { enqueueWorkspaceSwitch, isCurrentWorkspaceRun } from './sync/workspaceSwitchController'
import { useWorkspaceDataLoader } from './hooks/useWorkspaceDataLoader'
import { notifyError } from './utils/notify'
import { useAppDialogs } from './hooks/useAppDialogs'
import { useAppEvents } from './hooks/useAppEvents'
import { LazyCardLibraryView } from './components/ui/lazyCardLibraryView'
import { setupAIListeners } from './stores/aiStore'
import { useWorkspaceLayout } from './hooks/useWorkspaceLayout'

const LEFT_PANEL_WIDTH = 260
const TITLE_BAR_HEIGHT = 24
const CANVAS_CHROME_GAP = 8

const BoardLibraryView = lazy(() => import('./components/ui/BoardLibraryView').then(m => ({ default: m.BoardLibraryView })))
const TrashBinPanel = lazy(() => import('./components/ui/TrashBinPanel').then(m => ({ default: m.TrashBinPanel })))
const SettingsDialog = lazy(() => import('./components/ui/SettingsDialog').then(m => ({ default: m.SettingsDialog })))
const WorkspacePicker = lazy(() => import('./components/ui/WorkspacePicker').then(m => ({ default: m.WorkspacePicker })))
const WorkspaceConflictDialog = lazy(() => import('./components/ui/WorkspaceConflictDialog').then(m => ({ default: m.WorkspaceConflictDialog })))
const TopographyView = lazy(() => import('./components/topography/TopographyView').then(m => ({ default: m.TopographyView })))
const TopicBar = lazy(() => import('./components/project/TopicBar').then(m => ({ default: m.TopicBar })))
const Toaster = lazy(() => import('@/components/ui/shadcn/sonner').then(m => ({ default: m.Toaster })))

function App() {
  const viewMode = useViewStore(s => s.viewMode)
  const [showTopography, setShowTopography] = useState(false)
  const [settingsEntry, setSettingsEntry] = useState<'system' | 'sync'>('system')
  const workspaceLayout = useWorkspaceLayout()

  useEffect(() => { setupAIListeners() }, [])

  const {
    showTrash, setShowTrash,
    showSettings, setShowSettings,
    showWorkspacePicker, setShowWorkspacePicker,
    showClipUrlBar, setShowClipUrlBar,
  } = useAppDialogs()
  const { dataReady, conflict, latestBackupSummary, workspacePath, handleConflictChoice, loadError, repair } = useWorkspaceDataLoader()
  useEffect(() => {
    if (!dataReady || !workspacePath) return
    let stop: (() => void) | undefined
    let idleId: number | undefined
    const start = () => {
      idleId = undefined
      stop = startContentIndex(workspacePath)
    }
    const timer = setTimeout(() => {
      if ('requestIdleCallback' in window) {
        idleId = window.requestIdleCallback(start, { timeout: 2000 })
      } else {
        start()
      }
    }, 1500)
    return () => {
      clearTimeout(timer)
      if (idleId !== undefined && 'cancelIdleCallback' in window) window.cancelIdleCallback(idleId)
      stop?.()
    }
  }, [dataReady, workspacePath])

  useAppEvents({ dataReady, setShowWorkspacePicker })

  useEvent('switch-board', (detail) => {
    if (detail.boardId) {
      if (detail.showCanvas) setShowTopography(false)
      useBoardStore.getState().setActiveBoard(detail.boardId)
    }
  })

  // 切换流程串行执行，并且每一步之后确认自己仍是最新运行：
  // 上一次切换未完成时再次选择工作区，旧流程必须停下，不能把旧工作区的挂起写入带到新工作区。
  useEvent('workspace-changed', (detail) => {
    void enqueueWorkspaceSwitch(async (run) => {
      try {
        await flushActiveSyncEngine(true)
      } catch (error) {
        const path = getActiveSyncEngine()?.getWorkspacePath()
        if (path && isCurrentWorkspaceRun(run)) {
          localStorage.setItem('hepta-last-workspace-path', path)
          const store = useWorkspaceStore.getState()
          store.setCurrentWorkspace(store.recentWorkspaces.find(ws => ws.path === path)
            ?? { path, name: path.split(/[\\/]/).pop() || path, lastOpened: Date.now() })
        }
        notifyError(`当前改动未保存，已停止切换工作区。\n${String(error)}`)
        return
      }
      if (!isCurrentWorkspaceRun(run)) return

      cleanupSubscriptions()
      useViewStore.getState().setViewMode('board')
      await stopActiveSyncEngine()
      if (!isCurrentWorkspaceRun(run)) return

      usePanelStore.getState().clearRightPanelContent()
      useCardStore.setState({ cards: {}, isLoaded: false })
      useBoardStore.setState({ boards: [], activeBoardId: null, isLoaded: false, boardData: {} })
      useTrashStore.setState({ items: [] })
      emit('reinit-workspace', { path: detail.path })
    })
  })

  useEvent('select-folder', async () => {
    try {
      const electronAPI = window.electronAPI
      if (!electronAPI?.dialog?.openDirectory) {
        notifyError('浏览器预览无法访问本地工作区，请使用桌面版（pnpm electron:dev）')
        return
      }

      const folderPath = await electronAPI.dialog.openDirectory()
      if (!folderPath) return

      const name = folderPath.split(/[\\/]/).filter(Boolean).pop() || '未命名工作区'
      const workspaceMeta = {
        path: folderPath,
        name,
        lastOpened: Date.now(),
      }
      useWorkspaceStore.getState().setCurrentWorkspace(workspaceMeta)
      useWorkspaceStore.getState().addRecentWorkspace(workspaceMeta)
      localStorage.setItem('hepta-last-workspace-path', folderPath)
      setShowWorkspacePicker(false)
      emit('workspace-changed', { path: folderPath })
    } catch (e) {
      console.error('Failed to select folder:', e)
      notifyError(`无法打开工作区：${e instanceof Error ? e.message : String(e)}`)
    }
  })

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && !e.repeat) {
        if (document.querySelector('[role="dialog"][data-state="open"]')) return
        if (useViewStore.getState().editingCardId) return
        const el = document.activeElement
        if (el && el.closest('.card-blocknote-editor')) return
        e.preventDefault()
        workspaceLayout.toggleAllPanels()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [workspaceLayout.toggleAllPanels])

  const handleAddCard = useCallback(() => {
    const cardId = crypto.randomUUID()
    useCardStore.getState().addCard({
      id: cardId,
      content: '[{"type":"paragraph","content":[{"type":"text","text":""}]}]',
      color: 'white',
      createdAt: Date.now(),
      title: '新卡片',
    })

    emit('add-card-node', { cardId, color: 'white' })

    if (!useLibraryStore.getState().isZoomPreviewVisible) useViewStore.getState().beginCanvasEdit(cardId)
  }, [emit])

  const renderMainContent = () => {
    switch (viewMode) {
      case 'boardLibrary':
        return <Suspense fallback={null}><BoardLibraryView /></Suspense>
      case 'cards':
        return <Suspense fallback={null}><LazyCardLibraryView onOpenSettings={() => {
          setSettingsEntry('sync')
          setShowSettings(true)
        }} /></Suspense>
      case 'board':
      default:
        if (showTopography) {
          return <Suspense fallback={null}><TopographyView /></Suspense>
        }
        return <ReactFlowCanvas />
    }
  }

  const isBoardView = viewMode === 'board'
  const rightPanelWidth = usePanelStore(s => s.rightPanelWidth)
  // 非画板视图下，左侧面板展开时主内容向右平移 260px，与 LeftPanel translateX 同步动画
  const mainPaddingLeft = (!isBoardView && workspaceLayout.mode !== 'narrow' && workspaceLayout.leftOpen) ? LEFT_PANEL_WIDTH : 0
  const immersiveCanvas = isBoardView && !workspaceLayout.leftOpen && !workspaceLayout.rightOpen
  const embeddedCanvas = isBoardView && !immersiveCanvas
  const titleBarVisible = !isBoardView || embeddedCanvas
  const contentTop = titleBarVisible ? TITLE_BAR_HEIGHT : 0
  const chromeInsets = {
    top: CANVAS_CHROME_GAP,
    right: workspaceLayout.mode === 'narrow' || !workspaceLayout.rightOpen ? CANVAS_CHROME_GAP : rightPanelWidth + CANVAS_CHROME_GAP,
    bottom: CANVAS_CHROME_GAP,
    left: workspaceLayout.mode === 'narrow' || !workspaceLayout.leftOpen ? CANVAS_CHROME_GAP : LEFT_PANEL_WIDTH + CANVAS_CHROME_GAP,
  }

  useEffect(() => {
    if (!dataReady) return
    // Delay topography prefetch so it doesn't compete with initial canvas render
    const timer = setTimeout(() => {
      import('./components/topography/useClusterData').then(m => m.prefetchTopography())
    }, 5000)
    return () => clearTimeout(timer)
  }, [dataReady])

  // 加载失败时不会触发 data-ready，启动遮罩也必须放行修复按钮。
  useEffect(() => {
    if (loadError) (window as Window & { __dismissSplash?: () => void }).__dismissSplash?.()
  }, [loadError])

  if (!dataReady) {
    if (!loadError) return null
    return (
      <ErrorBoundary>
        <div className="h-full w-full bg-surface-app">
          <Suspense fallback={null}>
            <WorkspaceConflictDialog
              loadError={loadError}
              workspacePath={workspacePath}
              onChoice={handleConflictChoice}
              onRepair={repair}
              onPick={() => setShowWorkspacePicker(true)}
            />
          </Suspense>
          {showWorkspacePicker && (
            <Suspense fallback={null}>
              <WorkspacePicker onClose={() => setShowWorkspacePicker(false)} />
            </Suspense>
          )}
        </div>
      </ErrorBoundary>
    )
  }

  return (
    <ErrorBoundary>
    <div className="relative w-full h-full overflow-hidden" style={{ backgroundColor: 'var(--surface-panel)' }}>
      <Suspense fallback={null}>
        <Toaster position="bottom-center" richColors visibleToasts={1} duration={5000} />
      </Suspense>
      <div
        className={`group absolute left-0 right-0 top-0 z-50 overflow-visible transition-[height] duration-150 ${immersiveCanvas ? 'h-2 hover:h-6' : embeddedCanvas ? 'h-6' : 'h-6 workspace-chrome-piece'}`}
      >
        <div className={`transition-opacity duration-150 ${immersiveCanvas ? 'workspace-chrome-piece opacity-0 group-hover:opacity-100' : 'opacity-100'}`}>
          <TitleBar />
        </div>
      </div>
      <div
        className="absolute left-0 right-0 bottom-0"
        style={{ top: contentTop }}
      >
        <LeftPanel
          integratedSurface={embeddedCanvas}
          mode={workspaceLayout.mode}
          open={workspaceLayout.leftOpen}
          onOpen={() => workspaceLayout.openPanel('left')}
          onClose={() => workspaceLayout.closePanel('left')}
          onOpenSettings={() => setShowSettings(true)}
          onOpenTrash={() => setShowTrash(true)}
          onOpenWorkspacePicker={() => setShowWorkspacePicker(true)}
        />

        {/* Reset layout on canvas/library switches so only sidebar toggles animate the inset. */}
        <main
          key={isBoardView ? 'canvas' : 'library'}
          className="absolute left-0 right-0 bottom-0 overflow-hidden"
          style={{
            top: embeddedCanvas ? -contentTop : 0,
            backgroundColor: (isBoardView && showTopography) ? '#0a0f2e' : 'var(--surface-app)',
            transition: 'background-color 0.4s ease, padding-left 0.16s cubic-bezier(0.4, 0, 0.2, 1)',
            paddingLeft: mainPaddingLeft,
          }}
        >
          {/* 顶部主题栏：悬浮按钮方案——悬浮胶囊浮在画布上方，不占布局，画布圆角完整保留 */}
          {isBoardView && !showTopography && (
            <Suspense fallback={null}>
              <TopicBar topInset={contentTop} />
            </Suspense>
          )}

          {renderMainContent()}
        </main>

        {embeddedCanvas && (
          <WorkspaceChromeSurface {...chromeInsets} titleHeight={contentTop} />
        )}

        {isBoardView && (
          <RightPanel
            integratedSurface={embeddedCanvas}
            mode={workspaceLayout.mode}
            open={workspaceLayout.rightOpen}
            onOpen={() => workspaceLayout.openPanel('right')}
            onClose={() => workspaceLayout.closePanel('right')}
            onOpenSettings={() => setShowSettings(true)}
          />
        )}
      </div>

      {isBoardView && (
        <Toolbar
          onAddCard={handleAddCard}
          onClipUrl={() => setShowClipUrlBar(true)}
          showTopography={showTopography}
          onToggleTopography={() => setShowTopography(v => !v)}
        />
      )}

      {showTrash && (
        <Suspense fallback={null}><TrashBinPanel onClose={() => setShowTrash(false)} /></Suspense>
      )}
      <Suspense fallback={null}>
        <SettingsDialog key={settingsEntry} initialTab={settingsEntry} open={showSettings} onClose={() => {
          setShowSettings(false)
          setSettingsEntry('system')
        }} />
      </Suspense>
      {showWorkspacePicker && (
        <Suspense fallback={null}><WorkspacePicker onClose={() => setShowWorkspacePicker(false)} /></Suspense>
      )}
      {isBoardView && <ClipUrlBar open={showClipUrlBar} onClose={() => setShowClipUrlBar(false)} />}

      {conflict && (
        <Suspense fallback={null}>
          <WorkspaceConflictDialog
            conflict={conflict}
            latestBackup={latestBackupSummary}
            checkingBackup={latestBackupSummary === undefined}
            workspacePath={workspacePath}
            onChoice={handleConflictChoice}
            onRepair={repair}
            onPick={() => setShowWorkspacePicker(true)}
          />
        </Suspense>
      )}
    </div>
    </ErrorBoundary>
  )
}

export default App
