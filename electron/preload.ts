// Must run before ANY electron import — if ELECTRON_RUN_AS_NODE is set,
// require('electron') returns the npm package path string instead of the
// built-in module, causing contextBridge/ipcRenderer to be undefined.
delete process.env.ELECTRON_RUN_AS_NODE

import { contextBridge, ipcRenderer, webUtils } from 'electron'

// Only aggregate timings and counts. Never forward the input, DOM or error message.
if (process.isMainFrame) {
  let inputs = 0, inputDelay = 0, tasks = 0, longest = 0, errors = 0
  let previous = performance.now()
  window.addEventListener('beforeinput', event => {
    if (!event.isTrusted) return
    inputs++
    inputDelay = Math.max(inputDelay, performance.now() - event.timeStamp)
  }, true)
  window.addEventListener('error', () => { errors++ })
  window.addEventListener('unhandledrejection', () => { errors++ })
  if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        tasks++
        longest = Math.max(longest, entry.duration)
      }
    }).observe({ type: 'longtask' })
  }
  setInterval(() => {
    const now = performance.now()
    ipcRenderer.send('diagnostics:heartbeat', inputs, Math.round(inputDelay), tasks,
      Math.round(longest), Math.max(0, Math.round(now - previous - 1000)), errors)
    previous = now
    inputs = inputDelay = tasks = longest = errors = 0
  }, 1000)
}
import { markdownImport } from './mdImport/preload'

contextBridge.exposeInMainWorld('electronAPI', {
  isMac: process.platform === 'darwin',
  markdownImport,
  ocr: {
    recognize: (workspacePath: string, media: string) => ipcRenderer.invoke('ocr:recognize', workspacePath, media),
  },
  fs: {
    readFile: (path: string) => ipcRenderer.invoke('fs:readFile', path),
    writeFile: (path: string, data: Uint8Array | string) => ipcRenderer.invoke('fs:writeFile', path, data),
    deleteFile: (path: string) => ipcRenderer.invoke('fs:deleteFile', path),
    readdir: (path: string) => ipcRenderer.invoke('fs:readdir', path),
    readDirFiles: (dirPath: string) => ipcRenderer.invoke('fs:readDirFiles', dirPath),
    mkdir: (path: string) => ipcRenderer.invoke('fs:mkdir', path),
    stat: (path: string) => ipcRenderer.invoke('fs:stat', path),
    exists: (path: string) => ipcRenderer.invoke('fs:exists', path),
    rename: (oldPath: string, newPath: string) => ipcRenderer.invoke('fs:rename', oldPath, newPath),
    rmdir: (path: string) => ipcRenderer.invoke('fs:rmdir', path),
  },
  media: {
    store: (workspacePath: string, input: { bytes: Uint8Array; mimeType: string; name: string }) =>
      ipcRenderer.invoke('media:store', workspacePath, input),
    storeAttachment: (workspacePath: string, input: { bytes: Uint8Array; mimeType: string; name: string }) =>
      ipcRenderer.invoke('media:store', workspacePath, { ...input, attachment: true }),
    storeFile: (workspacePath: string, file: File) => {
      const sourcePath = webUtils.getPathForFile(file)
      if (!sourcePath) return Promise.resolve(null)
      return ipcRenderer.invoke('media:storeFile', workspacePath, {
        sourcePath,
        mimeType: file.type,
        name: file.name,
      })
    },
  },
  dialog: {
    openDirectory: () => ipcRenderer.invoke('dialog:openDirectory'),
  },
  backup: {
    selectExternal: () => ipcRenderer.invoke('backup:selectExternal'),
    createAutomatic: (workspacePath: string) => ipcRenderer.invoke('backup:createAutomatic', workspacePath),
    listRecent: (workspacePath: string) => ipcRenderer.invoke('backup:listRecent', workspacePath),
    inspectCurrent: (workspacePath: string) => ipcRenderer.invoke('backup:inspectCurrent', workspacePath),
    inspectResidue: (workspacePath: string) => ipcRenderer.invoke('backup:inspectResidue', workspacePath),
    exportCurrent: (workspacePath: string) => ipcRenderer.invoke('backup:exportCurrent', workspacePath),
    exportRecent: (workspacePath: string, timestamp: string) => ipcRenderer.invoke('backup:exportRecent', workspacePath, timestamp),
    restoreExternal: (workspacePath: string, sourcePath: string) => ipcRenderer.invoke('backup:restoreExternal', workspacePath, sourcePath),
    restoreRecent: (workspacePath: string, timestamp: string) => ipcRenderer.invoke('backup:restoreRecent', workspacePath, timestamp),
    repair: (workspacePath: string) => ipcRenderer.invoke('backup:repair', workspacePath),
    openExportDirectory: (directoryPath: string) => ipcRenderer.invoke('backup:openExportDirectory', directoryPath),
  },
  shell: {
    openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  },
  clipper: {
      clip: (url: string, workspacePath?: string) => ipcRenderer.invoke('clipper:clip', { url, workspacePath }),
      meta: (url: string, workspacePath?: string) => ipcRenderer.invoke('clipper:meta', { url, workspacePath }),
  },
  flomo: {
    login: (email: string, password: string) => ipcRenderer.invoke('flomo:login', { email, password }),
    fetchMemos: (accessToken: string, lastSyncTime?: string) => ipcRenderer.invoke('flomo:fetchMemos', { accessToken, lastSyncTime }),
    downloadImg: (url: string, destPath: string) => ipcRenderer.invoke('flomo:downloadImg', { url, destPath }),
  },
  embedding: {
    suggestTags: (workspacePath: string, ids: string[], tags: Record<string, string[]>) =>
      ipcRenderer.invoke('embedding:suggestTags', workspacePath, ids, tags),
    init: (workspacePath: string) => ipcRenderer.invoke('embedding:init', workspacePath),
    retryInit: () => ipcRenderer.invoke('embedding:retryInit'),
    indexAll: () => ipcRenderer.invoke('embedding:indexAll'),
    indexCards: (path: string, ids: string[]) => ipcRenderer.invoke('embedding:indexCards', path, ids),
    indexCard: (cardId: string) => ipcRenderer.invoke('embedding:indexCard', cardId),
    removeVector: (cardId: string) => ipcRenderer.invoke('embedding:removeVector', cardId),
    cluster: (minClusterSize?: number) => ipcRenderer.invoke('embedding:cluster', minClusterSize),
    search: (cardId: string, topK?: number) => ipcRenderer.invoke('embedding:search', { cardId, topK }),
    searchByText: (query: string, topK?: number) => ipcRenderer.invoke('embedding:searchByText', { query, topK }),
    cancel: () => ipcRenderer.invoke('embedding:cancel'),
    getStatus: () => ipcRenderer.invoke('embedding:getStatus'),
    checkModel: () => ipcRenderer.invoke('embedding:checkModel'),
    setThreshold: (value: number) => ipcRenderer.invoke('embedding:setThreshold', { value }),
    onProgress: (callback: (data: any) => void) => {
      const handler = (_e: any, data: any) => callback(data)
      ipcRenderer.on('embedding:progress', handler)
      return () => ipcRenderer.removeListener('embedding:progress', handler as any)
    },
    onComplete: (callback: (data: any) => void) => {
      const handler = (_e: any, data: any) => callback(data)
      ipcRenderer.on('embedding:complete', handler)
      return () => ipcRenderer.removeListener('embedding:complete', handler as any)
    },
    onError: (callback: (data: any) => void) => {
      const handler = (_e: any, data: any) => callback(data)
      ipcRenderer.on('embedding:error', handler)
      return () => ipcRenderer.removeListener('embedding:error', handler as any)
    },
  },
  ai: {
    generateSummary: (content: string, format?: string, customQuestion?: string) => ipcRenderer.invoke('ai:generateSummary', content, format, customQuestion),
    generateClusterName: (titles: string[]) => ipcRenderer.invoke('ai:generateClusterName', titles),
    getConfig: () => ipcRenderer.invoke('ai:getConfig'),
    setConfig: (config: any) => ipcRenderer.invoke('ai:setConfig', config),
    testConnection: () => ipcRenderer.invoke('ai:testConnection'),
    onSummaryChunk: (callback: (data: { chunk: string }) => void) => {
      const handler = (_e: any, data: any) => callback(data)
      ipcRenderer.on('ai:summary-chunk', handler)
      return () => ipcRenderer.removeListener('ai:summary-chunk', handler as any)
    },
    onSummaryComplete: (callback: (data: { summary: string }) => void) => {
      const handler = (_e: any, data: any) => callback(data)
      ipcRenderer.on('ai:summary-complete', handler)
      return () => ipcRenderer.removeListener('ai:summary-complete', handler as any)
    },
    onSummaryError: (callback: (data: { message: string }) => void) => {
      const handler = (_e: any, data: any) => callback(data)
      ipcRenderer.on('ai:summary-error', handler)
      return () => ipcRenderer.removeListener('ai:summary-error', handler as any)
    },
  },
  startup: {
    log: (data: any) => ipcRenderer.invoke('startup:log', data),
    notifyProgress: (data: { step: string; progress: number; total: number }) => {
      ipcRenderer.send('startup:progress', data)
    },
    notifyDataReady: () => {
      ipcRenderer.send('startup:data-ready')
    },
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
    exportDiagnostics: (source: 'recent' | 'incident', filter: 'stalls' | 'all') =>
      ipcRenderer.invoke('diagnostics:export', source, filter),
    readChangelog: () => ipcRenderer.invoke('app:readChangelog'),
  },
  workspace: {
    auditEvent: (payload: any) => ipcRenderer.invoke('workspace:auditEvent', payload),
  },
  onFlushBeforeClose: (callback: () => Promise<void>) => {
    const listener = async (_event: Electron.IpcRendererEvent, requestId: number) => {
      let error: string | undefined
      try {
        await callback()
      } catch (err) {
        error = String(err)
      }
      ipcRenderer.send('flush-and-close-ready', requestId, error)
    }
    ipcRenderer.on('flush-before-close', listener)
    return () => ipcRenderer.removeListener('flush-before-close', listener)
  },
})
