import { create } from 'zustand'
import { useCallback } from 'react'
import { renderBlocksToHTML } from '../converters/renderBlocks'
import { sanitizePreviewHTML } from '../converters/previewSanitizer'
import { flushActiveSyncEngine, getActiveSyncEngine } from '../sync/syncEngineRef'
import { globalCardToCardFile } from '../converters/cardConverter'
import type { CardFile } from '../utils/workspace/types'
import { useEditorHistoryStore } from './editorHistoryStore'
import { useViewStore } from './viewStore'
import { embeddingStore } from './embeddingStore'
import type { CardColor, CardContentKind, CardLayout } from '../types/card'

/**
 * 模块级 HTML 渲染缓存。
 *
 * 为什么不用 cardId 做键：内容变化时缓存键必须随之失效，
 * 用 content 字符串本身做键，内容一变自然落到新键，旧键无需手动清除。
 *
 * 为什么不用 store state 持久化：getPreviewHTML 在多个组件 render body 中
 * 被调用（CardContent / CardActionBar / MiniCard / CollapsedContent），
 * 写回 store 会触发额外的 setState → 订阅重渲染，反而抵消缓存收益。
 * 模块级 Map 是被动读取、零订阅开销。
 *
 * 仅在缓存未命中时计算一次 renderBlocksToHTML（含 JSON parse + 块序列化），
 * 命中后所有组件共享同一份 HTML 字符串。
 *
 * 容量上限：编辑时每次键入的中间态都会作为新键写入且永不主动清理，
 * 长期使用会让缓存无限膨胀。用 Map 的插入顺序做近似 LRU，
 * 超出上限时淘汰最早插入的键（set 已存在的键会刷新其位置）。
 */
const previewHTMLCache = new Map<string, string>()
const PREVIEW_HTML_CACHE_LIMIT = 300

/**
 * 每张卡片最近一次生成的预览 HTML。
 *
 * 用途：卡片正在编辑时（画布上显示的是编辑器），没必要在每次落盘提交后把所有正文
 * 重新转成 HTML——4000 段正文的卡片单次 renderBlocksToHTML ≈ 50ms，调用方
 * DOMPurify 再花 ≈ 80ms，都会压在提交那一帧上。这里返回上一次的预览，
 * 退出编辑后下一次读取自然重算，预览最多滞后一个编辑会话。
 */
const lastPreviewByCard = new Map<string, string>()
const LAST_PREVIEW_CARD_LIMIT = 100

function rememberCardPreview(cardId: string, html: string) {
  lastPreviewByCard.delete(cardId)
  lastPreviewByCard.set(cardId, html)
  if (lastPreviewByCard.size > LAST_PREVIEW_CARD_LIMIT) {
    const oldest = lastPreviewByCard.keys().next().value
    if (oldest !== undefined) lastPreviewByCard.delete(oldest)
  }
}

function forgetCardPreview(cardId: string) {
  lastPreviewByCard.delete(cardId)
  pendingPreviewRefreshes.delete(cardId)
}

// 预热退出编辑后第一帧所用的正文预览。
export function prepareCardPreview(content: string) {
  if (previewHTMLCache.has(content)) return
  const html = renderBlocksToHTML(content)
  sanitizePreviewHTML(html)
  cachePreviewHTML(content, html)
}

function cachePreviewHTML(content: string, html: string) {
  previewHTMLCache.set(content, html)
  if (previewHTMLCache.size > PREVIEW_HTML_CACHE_LIMIT) {
    const oldest = previewHTMLCache.keys().next().value
    if (oldest !== undefined) previewHTMLCache.delete(oldest)
  }
}

/** 预览生成任务的运行代号：新的调度会作废旧循环，避免重复计算同一批卡片。 */
let previewGenerationToken = 0

/** 退出编辑后待生成预览的卡片；记录发起时的正文版本与代号，用于丢弃过期结果。 */
const pendingPreviewRefreshes = new Map<string, { token: number; content: string }>()
let previewRefreshToken = 0

function isCardEditing(cardId: string) {
  const view = useViewStore.getState()
  return view.editingCardId === cardId || view.canvasEditingCardId === cardId
}

function schedulePreviewRefresh(callback: () => void) {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(() => callback(), { timeout: 1000 })
    return
  }
  setTimeout(callback, 16)
}

function scheduleIdle(callback: () => void) {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(() => callback())
    return
  }
  setTimeout(callback, 16)
}

function dropStoredPreviewHTML(card: GlobalCard): GlobalCard {
  if (!card.previewHTML) return card
  return { ...card, previewHTML: undefined }
}

function dropStoredPreviewHTMLBatch(cards: Record<string, GlobalCard>): Record<string, GlobalCard> {
  let changed = false
  const normalized: Record<string, GlobalCard> = {}
  for (const [id, card] of Object.entries(cards)) {
    const next = dropStoredPreviewHTML(card)
    normalized[id] = next
    if (next !== card) changed = true
  }
  return changed ? normalized : cards
}

export interface GlobalCard {
  id: string
  /** 新建随想首次展开前只在画板显示，收起已入库的卡片不会恢复此标记。 */
  boardOnly?: boolean
  content: string
  color: CardColor
  createdAt: number
  updatedAt?: number
  enforceInitialHeading?: boolean
  fixedHeight?: boolean
  collapsed?: boolean
  title?: string
  previewHTML?: string
  deletedAt?: number
  tags?: string[]
  flomoSlug?: string
  markdownSource?: CardFile['markdownSource']
  sourceUrl?: string
  viewMode?: 'editor' | 'web'
  variant?: string
  contentKind?: CardContentKind
  layout?: CardLayout
  clipId?: string
  excerpt?: string
  coverImage?: string
  assetKind?: CardFile['assetKind']
  assetUrl?: string
  referenceId?: string
  referenceTitle?: string
  siteName?: string
  favicon?: string
  duration?: string
  /** 网页卡在画布内直接渲染完整网页（常驻 webview） */
  embedded?: boolean
  /** 转文章后按内容自动撑高，用户手动调整尺寸后关闭 */
  autoHeight?: boolean
}

interface CardStore {
  cards: Record<string, GlobalCard>
  isLoaded: boolean
  addCard: (card: GlobalCard) => void
  updateCard: (id: string, props: Partial<GlobalCard>, options?: { preserveTime?: boolean }) => void
  deleteCard: (id: string) => void
  deleteCards: (ids: ReadonlySet<string>) => void
  softDeleteCard: (id: string) => void
  restoreCard: (id: string) => void
  importCards: (cards: Record<string, GlobalCard>) => void
  persistImportedCards: (cards: Record<string, GlobalCard>, workspacePath: string) => Promise<{ failed: Record<string, string> }>
  loadCardsFromDB: (cards?: Record<string, GlobalCard>) => Promise<void>
  reloadFromDB: (cards?: Record<string, GlobalCard>) => Promise<void>
  getPreviewHTML: (cardId: string, options?: { requireCurrent?: boolean }) => string | undefined
  ensurePreviewHTMLBatch: (cardIds: string[]) => void
  schedulePreviewHTMLGeneration: () => void
  schedulePreviewHTMLRefresh: (cardId: string) => void
}

// Only suppress the synchronous subscription echo for these exact, already committed objects.
const committedImports = new WeakSet<GlobalCard>()
export function isCommittedImport(card: GlobalCard): boolean {
  return committedImports.has(card)
}

export const useCardStore = create<CardStore>()(
  (set, get) => ({
    cards: {},
    isLoaded: false,

    addCard: (card) => {
      set((state) => ({ cards: { ...state.cards, [card.id]: card } }))
      flushActiveSyncEngine()
      // New card — queue incremental indexing
      embeddingStore.getState().indexCardDebounced(card.id)
    },

    updateCard: (id, props, options) => {
      useEditorHistoryStore.getState().consumeUndoFlag(id)
      const contentOrTitleChanged = 'content' in props || 'title' in props
      set((state) => {
        const card = state.cards[id]
        if (!card) return state
        const updated = { ...card, ...props, updatedAt: options?.preserveTime ? card.updatedAt : Date.now() }
        if ('content' in props) {
          updated.previewHTML = undefined
        }
        return { cards: { ...state.cards, [id]: updated } }
      })
      // Content/title changes affect the vector — debounced re-index
      if (contentOrTitleChanged) {
        embeddingStore.getState().indexCardDebounced(id)
      }
    },

    deleteCard: (id) => get().deleteCards(new Set([id])),

    deleteCards: (ids) => {
      const cards = get().cards
      const removed = [...ids].filter(id => Object.prototype.hasOwnProperty.call(cards, id))
      if (!removed.length) return
      const next = { ...cards }
      for (const id of removed) delete next[id]
      set({ cards: next })
      for (const id of removed) {
        useEditorHistoryStore.getState().clearHistory(id)
        forgetCardPreview(id)
        void embeddingStore.getState().removeVector(id)
      }
    },

    softDeleteCard: (id) => {
      const card = get().cards[id]
      if (!card || card.deletedAt != null) return
      set(state => ({ cards: { ...state.cards, [id]: { ...card, deletedAt: Date.now() } } }))
      useEditorHistoryStore.getState().clearHistory(id)
      forgetCardPreview(id)
      void embeddingStore.getState().removeVector(id)
    },

    restoreCard: (id) => {
      set((state) => {
        const existing = state.cards[id]
        if (!existing) return state
        const { deletedAt, ...rest } = existing
        return { cards: { ...state.cards, [id]: rest as GlobalCard } }
      })
      // Restored card needs to be re-vectorized
      embeddingStore.getState().indexCardDebounced(id)
    },

    persistImportedCards: async (cards, workspacePath) => {
      const engine = getActiveSyncEngine()
      const current = () => engine && engine === getActiveSyncEngine() && engine.getWorkspacePath() === workspacePath
      const failed: Record<string, string> = {}
      const saved: Record<string, GlobalCard> = {}
      for (const [id, card] of Object.entries(cards)) {
        try {
          if (!engine || !current()) throw new Error('工作区已切换')
          if (id !== card.id || get().cards[id]) throw new Error('卡片 ID 冲突')
          await engine.persistNewCard(globalCardToCardFile(card))
          saved[id] = card
        } catch (error) {
          failed[id] = error instanceof Error ? error.message : String(error)
        }
      }
      if (current() && Object.keys(saved).length) {
        const batch = Object.values(saved)
        batch.forEach(card => committedImports.add(card))
        try {
          get().importCards(saved)
        } finally {
          batch.forEach(card => committedImports.delete(card))
        }
      }
      return { failed }
    },

    importCards: (cards) => {
      set((state) => {
        const merged = dropStoredPreviewHTMLBatch({ ...state.cards, ...cards })
        return { cards: merged }
      })
      for (const id of Object.keys(cards)) {
        embeddingStore.getState().indexCardDebounced(id)
      }
    },

    loadCardsFromDB: async (cards) => {
      if (get().isLoaded) return
      if (cards) {
        // Drop stale generated previews; current previewHTML is regenerated lazily.
        set({ cards: dropStoredPreviewHTMLBatch(cards), isLoaded: true })
      } else {
        set({ isLoaded: true })
      }
    },

    // 强制重新加载：忽略 isLoaded 守卫，用磁盘上的最新数据覆盖 store。
    // 用于合并/备份恢复后重新加载（此时 isLoaded 仍为 true，loadCardsFromDB 会提前返回）。
    reloadFromDB: async (cards) => {
      if (cards) {
        set({ cards: dropStoredPreviewHTMLBatch(cards), isLoaded: true })
      } else {
        set({ cards: {}, isLoaded: true })
      }
    },

    getPreviewHTML: (cardId, options) => {
      const card = get().cards[cardId]
      if (!card) return undefined
      // 1) card 上已持久化的 previewHTML 优先（来自本次运行的 schedulePreviewHTMLGeneration 预生成）
      if (card.previewHTML) return card.previewHTML
      if (!card.content) return undefined
      // 2) 模块级缓存：用 content 字符串做键，内容变化自动失效
      const cached = previewHTMLCache.get(card.content)
      if (cached !== undefined) {
        // 命中时刷新插入位置，让 Map 保持近似 LRU 淘汰顺序
        previewHTMLCache.delete(card.content)
        previewHTMLCache.set(card.content, cached)
        return cached
      }
      // 3) 编辑中不重算预览：画布该卡片显示的是编辑器，预览在退出编辑后自然刷新
      if (!options?.requireCurrent && useViewStore.getState().editingCardId === cardId) {
        const last = lastPreviewByCard.get(cardId)
        if (last !== undefined) return last
      }
      // 3.5) 退出编辑后的后台刷新尚未完成：正文未再变化时先显示上一次预览，
      // 不在渲染期同步重算；内容已变化（如撤销）则落回正常计算，避免显示旧内容。
      const pendingRefresh = pendingPreviewRefreshes.get(cardId)
      if (!options?.requireCurrent && pendingRefresh && pendingRefresh.content === card.content) {
        const last = lastPreviewByCard.get(cardId)
        if (last !== undefined) return last
      }
      // 4) 未命中：计算一次并写回缓存（带容量上限的近似 LRU）
      const html = renderBlocksToHTML(card.content)
      cachePreviewHTML(card.content, html)
      rememberCardPreview(cardId, html)
      return html
    },

    // Generate previewHTML for a batch of cards (e.g. visible in library)
    ensurePreviewHTMLBatch: (cardIds) => {
      const state = get()
      const editingCardId = useViewStore.getState().editingCardId
      const updates: Record<string, GlobalCard> = {}
      for (const id of cardIds) {
        // 编辑中的卡片预览会被刻意复用旧值，这里不能把旧值固化进 store，
        // 否则退出编辑后的补刷会被「已有 previewHTML」挡掉。
        if (id === editingCardId) continue
        const card = state.cards[id]
        // 待后台刷新的卡片同理：getPreviewHTML 可能返回上一版预览，不能固化。
        if (card && pendingPreviewRefreshes.get(id)?.content === card.content) continue
        if (card && !card.previewHTML && card.content) {
          // 复用 getPreviewHTML 的缓存路径，避免此处独立计算
          const html = get().getPreviewHTML(id)
          if (html !== undefined) {
            updates[id] = { ...card, previewHTML: html }
          }
        }
      }
      if (Object.keys(updates).length > 0) {
        set((s) => ({ cards: { ...s.cards, ...updates } }))
      }
    },

    // Schedule background generation of all missing previewHTML
    // Generates first BATCH_SIZE immediately, then yields via requestIdleCallback.
    // 每次调度递增代号：新的调度会作废旧循环，避免同一批卡片被重复计算。
    schedulePreviewHTMLGeneration: () => {
      const BATCH_SIZE = 4
      const token = ++previewGenerationToken
      const state = get()
      const missingIds = Object.keys(state.cards).filter(
        id => !state.cards[id].previewHTML && state.cards[id].content
      )
      if (missingIds.length === 0) return

      // First batch: generate immediately for responsive UI
      const firstBatch = missingIds.slice(0, BATCH_SIZE)
      get().ensurePreviewHTMLBatch(firstBatch)

      // Remaining batches: generate during idle time
      const remaining = missingIds.slice(BATCH_SIZE)
      if (remaining.length === 0) return

      let idx = 0
      const generateNext = () => {
        if (token !== previewGenerationToken) return
        const batch = remaining.slice(idx, idx + BATCH_SIZE)
        if (batch.length === 0) return
        idx += BATCH_SIZE
        get().ensurePreviewHTMLBatch(batch)
        if (idx < remaining.length) {
          scheduleIdle(generateNext)
        }
      }
      scheduleIdle(generateNext)
    },

    // 退出编辑后延迟生成预览。正文照常提前落盘，这里只更新内存预览缓存；
    // 结果提交前再次核对正文版本与编辑状态，快速重进或撤销时丢弃过期结果。
    schedulePreviewHTMLRefresh: (cardId) => {
      const card = get().cards[cardId]
      if (!card || card.deletedAt != null || !card.content) return
      const content = card.content
      const token = ++previewRefreshToken
      pendingPreviewRefreshes.set(cardId, { token, content })
      schedulePreviewRefresh(() => {
        if (pendingPreviewRefreshes.get(cardId)?.token !== token) return
        const latest = get().cards[cardId]
        if (!latest || latest.deletedAt != null || latest.content !== content || latest.previewHTML) {
          if (pendingPreviewRefreshes.get(cardId)?.token === token) pendingPreviewRefreshes.delete(cardId)
          return
        }
        if (isCardEditing(cardId)) {
          pendingPreviewRefreshes.delete(cardId)
          return
        }
        const html = previewHTMLCache.get(content) ?? renderBlocksToHTML(content)
        // 先预热消毒缓存，避免预览挂载时在主线程同步消毒。
        sanitizePreviewHTML(html)
        if (pendingPreviewRefreshes.get(cardId)?.token !== token) return
        set((state) => {
          const current = state.cards[cardId]
          if (!current || current.deletedAt != null || current.content !== content || current.previewHTML) {
            return state
          }
          if (isCardEditing(cardId)) return state
          return { cards: { ...state.cards, [cardId]: { ...current, previewHTML: html } } }
        })
        rememberCardPreview(cardId, html)
        if (pendingPreviewRefreshes.get(cardId)?.token === token) pendingPreviewRefreshes.delete(cardId)
      })
    },
  }),
)

export function useCard(cardId: string) {
  return useCardStore(
    useCallback((s) => s.cards[cardId], [cardId])
  )
}
