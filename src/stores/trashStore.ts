import { create } from 'zustand'
import type { CardColor } from '../types/card'

export interface TrashItem {
  id: string
  cardId: string
  title: string
  /** 卡片或整块画板；画板条目用 cardId 存画板 id，快照文件保留到彻底删除。 */
  kind?: 'card' | 'board'
  deletedAt: number
  expiresAt: number
  content: string
  color: CardColor
  variant?: string
  createdAt: number
  updatedAt?: number
  isProject?: boolean
  enforceInitialHeading?: boolean
  fixedHeight?: boolean
  collapsed?: boolean
}

const TRASH_EXPIRY_DAYS = 30

interface TrashStore {
  items: TrashItem[]
  addItem: (item: Omit<TrashItem, 'deletedAt' | 'expiresAt'>) => void
  removeItem: (cardId: string) => void
  removeItems: (cardIds: ReadonlySet<string>) => void
  restoreItem: (cardId: string) => TrashItem | undefined
  clearExpired: () => void
}

export const useTrashStore = create<TrashStore>()((set, get) => ({
  items: [],

  addItem: (item) => {
    const now = Date.now()
    const trashItem: TrashItem = {
      ...item,
      deletedAt: now,
      expiresAt: now + TRASH_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
    }
    set((state) => ({ items: [...state.items, trashItem] }))
  },

  removeItem: (cardId) => get().removeItems(new Set([cardId])),

  removeItems: (cardIds) =>
    set((state) => ({
      items: state.items.filter((i) => !cardIds.has(i.cardId)),
    })),

  restoreItem: (cardId) => {
    const item = get().items.find((i) => i.cardId === cardId)
    if (item) {
      set((state) => ({ items: state.items.filter((i) => i.cardId !== cardId) }))
    }
    return item
  },

  clearExpired: () => {
    const now = Date.now()
    set((state) => ({
      items: state.items.filter((i) => i.expiresAt > now),
    }))
  },
}))
