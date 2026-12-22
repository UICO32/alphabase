import { ipcMain, BrowserWindow, app } from 'electron'
import { join } from 'path'
import { isRegisteredWorkspaceRoot } from '../workspacePaths'
import { MODEL_FILES, present } from './modelFiles'

function getBundledModelDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'models', 'tiny-embed-27m')
    : join(app.getAppPath(), 'resources', 'models', 'tiny-embed-27m')
}

function hasBundledModel(): boolean {
  const dir = getBundledModelDir()
  return MODEL_FILES.every(filename => present(join(dir, filename)))
}

let service: import('./EmbeddingService').EmbeddingService | null = null
let currentWorkspacePath = ''
let registered = false

async function getService() {
  if (!service) {
    const { EmbeddingService } = await import('./EmbeddingService')
    service = new EmbeddingService()
  }
  return service
}

function getMainWindow(): BrowserWindow | null {
  return BrowserWindow.getAllWindows()[0] ?? null
}

export function registerEmbeddingIPC(): void {
  if (registered) return
  registered = true

  ipcMain.handle('embedding:suggestTags', (_event, path: string, ids: string[], tags: Record<string, string[]>) =>
    service && path === currentWorkspacePath && isRegisteredWorkspaceRoot(path)
      ? service.suggestTags(path, ids, tags) : {})

  ipcMain.handle('embedding:init', async (_event, workspacePath: string) => {
    try {
      currentWorkspacePath = workspacePath
      const svc = await getService()
      const result = await svc.init(workspacePath, getBundledModelDir())
      console.log('[embedding] init:', result)
      return result
    } catch (err: any) {
      console.error('[embedding] init failed:', err.message)
      return { modelLoaded: false, storeLoaded: false, docCount: 0, totalCards: 0, error: err.message }
    }
  })

  ipcMain.handle('embedding:indexAll', async () => {
    if (!service || !currentWorkspacePath) {
      return { error: 'NOT_INITIALIZED' }
    }
    try {
      const result = await service.indexAll((done, total) => {
        const win = getMainWindow()
        win?.webContents.send('embedding:progress', {
          current: done,
          total,
        })
      })
      const win = getMainWindow()
      win?.webContents.send('embedding:complete', result)
      return result
    } catch (err: any) {
      const win = getMainWindow()
      win?.webContents.send('embedding:error', { message: err.message })
      return { error: err.message }
    }
  })

  ipcMain.handle('embedding:indexCards', (_event, path: string, ids: string[]) => {
    if (!service || currentWorkspacePath !== path || !Array.isArray(ids) || ids.length > 64 ||
        ids.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id))) throw new Error('Invalid card batch')
    return service.indexCards(path, ids)
  })

  ipcMain.handle('embedding:indexCard', async (_event, cardId: string) => {
    if (!service) return { error: 'Service not initialized' }
    try {
      const result = await service.indexCard(cardId)
      return { success: true, ...result }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  ipcMain.handle('embedding:retryInit', async () => {
    if (!currentWorkspacePath) {
      return { modelLoaded: false, storeLoaded: false, docCount: 0, totalCards: 0, error: 'WORKSPACE_NOT_INITIALIZED' }
    }
    try {
      const svc = await getService()
      return await svc.init(currentWorkspacePath, getBundledModelDir())
    } catch (err: any) {
      return { modelLoaded: false, storeLoaded: false, docCount: 0, totalCards: 0, error: err.message }
    }
  })

  ipcMain.handle('embedding:removeVector', async (_event, cardId: string) => {
    if (!service) return { success: false }
    try {
      const removed = service.removeVector(cardId)
      return { success: removed }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  ipcMain.handle('embedding:cluster', async (_event, minClusterSize?: number, clusterThreshold?: number) => {
    try {
      const svc = await getService()
      const result = await svc.cluster(minClusterSize ?? 2, clusterThreshold)
      return result
    } catch (err: any) {
      return { clusters: [], orphanCards: [], computedAt: 0, error: err.message }
    }
  })

  ipcMain.handle('embedding:search', async (_event, { cardId, topK }: { cardId: string; topK?: number }) => {
    if (!service) return { results: [], error: 'Service not initialized' }
    try {
      const results = await service.search(cardId, topK ?? 20)
      return { results }
    } catch {
      return { results: [] }
    }
  })

  ipcMain.handle('embedding:searchByText', async (_event, { query, topK }: { query: string; topK?: number }) => {
    if (!service) return { results: [], error: 'Service not initialized' }
    try {
      const results = await service.searchByText(query, topK ?? 20)
      return { results }
    } catch (err: any) {
      return { results: [], error: err.message }
    }
  })

  ipcMain.handle('embedding:cancel', async () => {
    service?.cancel()
    return { cancelled: true }
  })

  ipcMain.handle('embedding:getStatus', async () => {
    if (!service) {
      return {
        initialized: false,
        modelAvailable: hasBundledModel(),
        indexing: false,
        docCount: 0,
        modelDir: getBundledModelDir(),
        initializationError: null,
      }
    }
    return service.getStatus()
  })

  ipcMain.handle('embedding:checkModel', async () => {
    if (!service) {
      return { available: hasBundledModel() }
    }
    return { available: service.isModelAvailable() }
  })

  ipcMain.handle('embedding:setThreshold', async (_event, { value }: { value: number }) => {
    service?.setThreshold(value)
    return { success: true }
  })
}

export async function disposeEmbeddingService(): Promise<void> {
  if (service) await service.dispose()
  service = null
  currentWorkspacePath = ''
}
