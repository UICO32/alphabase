import { ipcRenderer } from 'electron'
import type {
  MarkdownImportImageResult,
  MarkdownImportMode,
  MarkdownImportReadResult,
  MarkdownImportSelection,
} from './types'

export const markdownImport = {
  select(mode: MarkdownImportMode): Promise<MarkdownImportSelection | null> {
    return ipcRenderer.invoke('markdownImport:select', mode)
  },
  read(sessionId: string, fileIds: string[]): Promise<MarkdownImportReadResult[]> {
    return ipcRenderer.invoke('markdownImport:read', sessionId, fileIds)
  },
  storeImages(
    sessionId: string,
    workspacePath: string,
    fileId: string,
    references: string[],
  ): Promise<MarkdownImportImageResult[]> {
    return ipcRenderer.invoke('markdownImport:storeImages', sessionId, workspacePath, fileId, references)
  },
  archive(sessionId: string, workspacePath: string, fileId: string): Promise<string> {
    return ipcRenderer.invoke('markdownImport:archive', sessionId, workspacePath, fileId)
  },
  close(sessionId: string): Promise<void> {
    return ipcRenderer.invoke('markdownImport:close', sessionId)
  },
}
