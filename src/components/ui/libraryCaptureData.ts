import type { PartialBlock } from '@blocknote/core'
import { projectContent } from '../../content/projection'
import { storeMediaFileForWorkspace } from '../../media/imagePipeline'
import { useCardStore, type GlobalCard } from '../../stores/cardStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { isWorkspaceActive } from '../../sync/workspaceGuard'

export type LibraryAttachment = {
  kind: 'image' | 'video' | 'pdf' | 'file'
  name: string
  url: string
  coverImage?: string
}

export function requireLibraryWorkspace() {
  const path = useWorkspaceStore.getState().currentWorkspace?.path
  if (!path || !isWorkspaceActive(path)) throw new Error('请先打开工作区')
  return path
}

export async function persistLibraryCard(path: string, fields: Partial<GlobalCard> & Pick<GlobalCard, 'content'>) {
  const id = crypto.randomUUID()
  const createdAt = Date.now()
  const card: GlobalCard = { ...fields, id, color: 'white', createdAt, updatedAt: createdAt }
  const { failed } = await useCardStore.getState().persistImportedCards({ [id]: card }, path)
  if (failed[id]) throw new Error(failed[id])
  return id
}

export const textBlocks = (text: string): PartialBlock[] => text.split(/\r?\n/).map(content => ({ type: 'paragraph', content }))
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function saveLibraryNote(text: string, sourceId?: string): Promise<string> {
  if (!text.trim()) throw new Error('请输入正文')
  const source = sourceId ? useCardStore.getState().cards[sourceId] : undefined
  if (sourceId && (!source || source.deletedAt)) throw new Error('来源卡片已移除')
  const firstLine = source && !source.title?.trim()
    ? projectContent(source.content).blocks.find(block => block.text.trim())?.text.trim().split(/\r?\n/, 1)[0]
    : undefined
  return persistLibraryCard(requireLibraryWorkspace(), {
    content: JSON.stringify(textBlocks(text)),
    ...(source && { referenceId: source.id, referenceTitle: source.title?.trim() || firstLine?.slice(0, 60) || '来源卡片' }),
  })
}

export async function saveLibraryAttachment(path: string, file: File): Promise<LibraryAttachment> {
  if (!isWorkspaceActive(path)) throw new Error('工作区已切换')
  const name = file.name || '附件'
  const media = /^(image|video)\//.test(file.type) || /\.(png|jpe?g|webp|gif|svg|avif|bmp|mp4|webm)$/i.test(name)
  if (media) {
    const asset = await storeMediaFileForWorkspace(path, file)
    return { kind: asset.kind, name, url: asset.url, coverImage: asset.kind === 'image' ? asset.url : asset.posterUrl }
  }
  if (file.size > 100 * 1024 * 1024) throw new Error('附件超过 100 MB')
  const store = window.electronAPI?.media?.storeAttachment
  if (!store) throw new Error('当前环境不支持保存附件')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const asset = await store(path, { bytes, mimeType: file.type, name })
  return { kind: asset.mimeType === 'application/pdf' ? 'pdf' : 'file', name, url: asset.url }
}

export function attachmentBlock(attachment: LibraryAttachment): PartialBlock {
  const { kind, url, name } = attachment
  if (kind === 'image' || kind === 'video') return { type: kind, props: { url, name } }
  return { type: 'file', props: { url, name } }
}

export function captureUrl(text: string) {
  const input = text.trim()
  if (!input || /\s/.test(input)) return null
  try {
    const url = new URL(input)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

export function isCaptureMigration(file: File) {
  return /\.(md|markdown|zip|enex)$/i.test(file.name)
}
