export type MarkdownImportMode = 'files' | 'folder'

export interface MarkdownImportFile {
  id: string
  relativePath: string
}

export interface MarkdownImportSelection {
  sessionId: string
  files: MarkdownImportFile[]
  skipped: number
}

export type MarkdownImportReadResult = MarkdownImportFile & (
  { content: string; error?: never } | { content?: never; error: string }
)

export type MarkdownImportImageResult = { reference: string } & (
  { url: string; error?: never } | { url?: never; error: string }
)
