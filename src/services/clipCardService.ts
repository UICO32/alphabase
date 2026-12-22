import { useCardStore } from '../stores/cardStore'
import { useClipTaskStore } from '../stores/clipTaskStore'
import { usePanelStore } from '../stores/panelStore'
import { useLibraryStore } from '../stores/libraryStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { emit } from '../stores/eventBus'
import { clipErrorMessage, getHostname, inferContentKind, isVideoUrl, normalizeClipId } from '../utils/clipCards'
import { clipMeta, clipUrl } from '../utils/clipper'
import { CARD_LAYOUTS } from '../types/card'
import { toast } from '../components/ui/toast'

function emptyContent(): string {
  return JSON.stringify([{ type: 'paragraph', content: [] }])
}

/**
 * 剪藏入口：先落网页卡/视频卡，元数据异步补齐。
 * 默认不抽正文；抽正文是网页卡上的显式“转为文章”操作。
 */
export function createClipCard(url: string, workspacePath?: string): string {
  const layout = 'standard'
  const video = isVideoUrl(url)
  const host = getHostname(url)
  const cardId = crypto.randomUUID()
  useCardStore.getState().addCard({
    id: cardId,
    content: emptyContent(),
    color: 'white',
    createdAt: Date.now(),
    title: host,
    sourceUrl: url,
    contentKind: video ? 'video' : 'web',
    layout,
    clipId: normalizeClipId(url),
    siteName: host,
  })
  const size = CARD_LAYOUTS[layout]
  emit('add-card-node', { cardId, color: 'white', width: size.width, height: size.height })
  void fillClipMeta(cardId, url, workspacePath)
  return cardId
}

export async function fillClipMeta(cardId: string, url: string, workspacePath?: string): Promise<void> {
  try {
    const original = useCardStore.getState().cards[cardId]
    const meta = await clipMeta(url, workspacePath)
    const current = useCardStore.getState().cards[cardId]
    if (!current || current.deletedAt || current.sourceUrl !== url || current.contentKind === 'article') return
    if (workspacePath && useWorkspaceStore.getState().currentWorkspace?.path !== workspacePath) return
    const nextKind = current.contentKind === 'web' && meta.contentKind === 'video' ? 'video' : current.contentKind
    useCardStore.getState().updateCard(cardId, {
      ...(current.title === original?.title && { title: meta.title || current.title || getHostname(url) }),
      excerpt: meta.excerpt || current.excerpt || '',
      coverImage: meta.coverImage,
      siteName: meta.siteName || current.siteName || getHostname(url),
      favicon: meta.favicon,
      duration: meta.duration,
      ...(nextKind ? { contentKind: nextKind } : {}),
    }, { preserveTime: true })
  } catch {
    // 元数据失败不破坏卡片：保留域名标题，用户仍可打开网页或手动抽正文。
  }
}

/**
 * 网页卡转文章：在原卡片内切换为文章内容，网页视图通过右侧面板视图切换保留。
 */
export async function convertWebCardToArticle(cardId: string, workspacePath?: string): Promise<string | null> {
  const card = useCardStore.getState().cards[cardId]
  if (!card?.sourceUrl) return null
  if (inferContentKind(card) !== 'web') return null

  const taskStore = useClipTaskStore.getState()
  if (taskStore.converting[cardId]) return null
  taskStore.setConverting(cardId, true)
  try {
    const [result, { htmlToBlocks }] = await Promise.all([
      clipUrl(card.sourceUrl, workspacePath ?? useWorkspaceStore.getState().currentWorkspace?.path),
      import('../converters/htmlToBlocks'),
    ])
    const current = useCardStore.getState().cards[cardId]
    if (!current || current.deletedAt != null) return null
    if (inferContentKind(current) !== 'web') return cardId

    const blocks = htmlToBlocks(result.html)
    blocks.unshift({
      type: 'heading',
      props: { level: 2 },
      content: [{ type: 'text', text: result.title, styles: {} }],
    })
    blocks.splice(1, 0, {
      type: 'paragraph',
      content: [{ type: 'link', href: result.sourceUrl, content: [{ type: 'text', text: `来源: ${result.sourceName}`, styles: {} }] }],
    })
    useCardStore.getState().updateCard(cardId, {
      content: JSON.stringify(blocks),
      title: result.title || card.title || getHostname(card.sourceUrl),
      contentKind: 'article',
      clipId: card.clipId || normalizeClipId(card.sourceUrl),
      autoHeight: true,
      embedded: false,
      viewMode: 'editor',
    })
    useLibraryStore.getState().setWebviewUrl(null, cardId)
    usePanelStore.getState().openRightPanelCard(cardId, 'read')
    toast.success('已转为文章，可在右侧切换阅读、编辑和网页')
    return cardId
  } catch (err) {
    toast.error(clipErrorMessage(err))
    return null
  } finally {
    taskStore.setConverting(cardId, false)
  }
}
