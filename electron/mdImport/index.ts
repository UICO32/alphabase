import { randomUUID } from 'node:crypto'
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import {
  archiveMarkdownSource,
  discoverMarkdownSources,
  findSharedAttachments,
  readMarkdownSource,
  storeSourceImage,
  workspaceMediaDirectory,
  type MarkdownSource,
} from './files'
import type {
  MarkdownImportImageResult,
  MarkdownImportMode,
  MarkdownImportReadResult,
  MarkdownImportSelection,
} from './types'

interface MarkdownImportIPCOptions {
  assertMainWindowSender(event: IpcMainInvokeEvent): void
  assertWorkspaceRoot(workspacePath: string): void
}

type Session = Map<string, MarkdownSource>

function isStringBatch(value: unknown, limit: number): value is string[] {
  if (!Array.isArray(value) || value.length > limit) return false
  for (const item of value) {
    if (typeof item !== 'string') return false
  }
  return true
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && !('code' in error) ? error.message : fallback
}

export function registerMarkdownImportIPC({ assertMainWindowSender, assertWorkspaceRoot }: MarkdownImportIPCOptions): void {
  const sessions = new Map<WebContents, Map<string, Session>>()

  function getSession(sender: WebContents, sessionId: string): Session {
    const session = sessions.get(sender)?.get(sessionId)
    if (!session) throw new Error('Markdown 导入会话已关闭')
    return session
  }

  function getSource(sender: WebContents, sessionId: string, fileId: string): MarkdownSource {
    const source = getSession(sender, sessionId).get(fileId)
    if (!source) throw new Error('文件不在 Markdown 导入会话中')
    return source
  }

  ipcMain.handle('markdownImport:select', async (event, mode: MarkdownImportMode): Promise<MarkdownImportSelection | null> => {
    assertMainWindowSender(event)
    if (mode !== 'files' && mode !== 'folder') throw new Error('无效的 Markdown 导入模式')
    const sender = event.sender
    const window = BrowserWindow.fromWebContents(sender)
    if (!window) throw new Error('找不到 Markdown 导入窗口')
    const selection = await dialog.showOpenDialog(window, mode === 'folder'
      ? { title: '选择 Markdown 文件夹', properties: ['openDirectory'] }
      : {
          title: '选择 Markdown 文件',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
        })
    if (selection.canceled || selection.filePaths.length === 0) return null

    const { sources, skipped } = await discoverMarkdownSources(mode, selection.filePaths)
    const root = sources[0]?.root
    if (root && sources.every(source => source.root === root)) {
      const shared = await findSharedAttachments(root)
      if (shared && !sender.isDestroyed()) {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', message: '同时导入笔记引用的共享图片？',
          detail: `仅从以下目录读取笔记通过 attachments/ 引用的图片。\n${shared}`,
          buttons: ['导入引用图片', '仅使用原选目录'], cancelId: 1,
        })
        if (response === 0) for (const source of sources) source.attachmentRoot = shared
      }
    }
    if (sender.isDestroyed()) return null
    let ownerSessions = sessions.get(sender)
    if (!ownerSessions) {
      ownerSessions = new Map()
      sessions.set(sender, ownerSessions)
      sender.once('destroyed', () => sessions.delete(sender))
    }
    const sessionId = randomUUID()
    ownerSessions.set(sessionId, new Map(sources.map(source => [source.id, source])))
    return { sessionId, files: sources.map(({ id, relativePath }) => ({ id, relativePath })), skipped }
  })

  ipcMain.handle('markdownImport:read', async (event, sessionId: string, fileIds: string[]): Promise<MarkdownImportReadResult[]> => {
    assertMainWindowSender(event)
    if (!isStringBatch(fileIds, 16)) throw new Error('无效的 Markdown 文件批次')
    const session = getSession(event.sender, sessionId)
    const results: MarkdownImportReadResult[] = []
    for (const id of fileIds) {
      const source = session.get(id)
      const relativePath = source?.relativePath ?? ''
      try {
        if (!source) throw new Error('文件不在 Markdown 导入会话中')
        results.push({ id, relativePath, content: await readMarkdownSource(source) })
      } catch (error) {
        results.push({ id, relativePath, error: errorMessage(error, '无法读取 Markdown 文件') })
      }
    }
    return results
  })

  ipcMain.handle('markdownImport:storeImages', async (
    event, sessionId: string, workspacePath: string, fileId: string, references: string[],
  ): Promise<MarkdownImportImageResult[]> => {
    assertMainWindowSender(event)
    assertWorkspaceRoot(workspacePath)
    if (!isStringBatch(references, 100)) throw new Error('无效的 Markdown 图片批次')
    const source = getSource(event.sender, sessionId, fileId)
    const mediaDirectory = await workspaceMediaDirectory(workspacePath)
    const results: MarkdownImportImageResult[] = []
    for (const reference of references) {
      try {
        const url = await storeSourceImage(mediaDirectory, source, reference)
        results.push({ reference, url })
      } catch (error) {
        results.push({ reference, error: errorMessage(error, '无法导入本地图片') })
      }
    }
    return results
  })

  ipcMain.handle('markdownImport:archive', async (event, sessionId: string, workspacePath: string, fileId: string) => {
    assertMainWindowSender(event)
    assertWorkspaceRoot(workspacePath)
    const source = getSource(event.sender, sessionId, fileId)
    return archiveMarkdownSource(workspacePath, source)
  })

  ipcMain.handle('markdownImport:close', (event, sessionId: string) => {
    assertMainWindowSender(event)
    sessions.get(event.sender)?.delete(sessionId)
  })
}
