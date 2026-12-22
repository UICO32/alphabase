import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { applyContentFont, normalizeContentFontId } from '../theme/contentFonts'

export type SortBy = 'updatedAt' | 'createdAt' | 'title' | 'related'
export type StandardSortBy = Exclude<SortBy, 'related'>
export type SearchMode = 'hybrid' | 'keyword' | 'semantic'

interface LibraryStore {
  sortBy: SortBy
  sortBeforeRelated: StandardSortBy
  relatedSourceCardId: string | null
  setSortBy: (sortBy: SortBy) => void
  activateRelatedSort: (sourceCardId?: string) => void
  exitRelatedSort: () => void

  searchMode: SearchMode
  setSearchMode: (mode: SearchMode) => void

  webviewUrl: string | null
  webviewSourceCardId: string | null
  setWebviewUrl: (url: string | null, cardId?: string | null) => void

  tagFilters: string[]
  setTagFilter: (tag: string | null) => void
  toggleTagFilter: (tag: string) => void

  zoom: number
  setZoom: (zoom: number) => void

  isZoomPreviewVisible: boolean
  setZoomPreviewVisible: (visible: boolean) => void

  previewZoomThreshold: number
  setPreviewZoomThreshold: (threshold: number) => void
  panOnScroll: boolean
  setPanOnScroll: (enabled: boolean) => void
  readerFontSize: number
  setReaderFontSize: (size: number) => void
  readerLineHeight: number
  setReaderLineHeight: (lineHeight: number) => void
  /** 正文内容字体 ID，取值见 src/theme/contentFonts.ts 的 CONTENT_FONT_OPTIONS */
  contentFontFamily: string
  setContentFontFamily: (id: string) => void

  transform: [number, number, number]
  setTransform: (transform: [number, number, number]) => void
}

export const useLibraryStore = create<LibraryStore>()(
  persist((set) => ({
    sortBy: 'updatedAt',
    sortBeforeRelated: 'updatedAt',
    relatedSourceCardId: null,
    searchMode: 'hybrid',
    webviewUrl: null,
    webviewSourceCardId: null,
    tagFilters: [],
    zoom: 1,
    isZoomPreviewVisible: false,
    previewZoomThreshold: 0.55,
    panOnScroll: false,
    setPanOnScroll: (panOnScroll) => set({ panOnScroll }),
    readerFontSize: 14,
    setReaderFontSize: (readerFontSize) => set({
      readerFontSize: Math.min(20, Math.max(13, readerFontSize)),
    }),
    readerLineHeight: 1.6,
    setReaderLineHeight: (readerLineHeight) => set({
      readerLineHeight: Math.min(2.2, Math.max(1.4, readerLineHeight)),
    }),
    contentFontFamily: 'system',
    setContentFontFamily: (id) => {
      const next = normalizeContentFontId(id)
      set({ contentFontFamily: next })
      applyContentFont(next)
    },
    transform: [0, 0, 1],

    setSortBy: (sortBy) => set(
      sortBy === 'related'
        ? { sortBy, relatedSourceCardId: null }
        : { sortBy, sortBeforeRelated: sortBy, relatedSourceCardId: null }
    ),
    activateRelatedSort: (sourceCardId) => set((state) => ({
      sortBy: 'related',
      sortBeforeRelated: state.sortBy === 'related' ? state.sortBeforeRelated : state.sortBy,
      relatedSourceCardId: sourceCardId ?? null,
    })),
    exitRelatedSort: () => set((state) => (
      state.sortBy === 'related'
        ? { sortBy: state.sortBeforeRelated, relatedSourceCardId: null }
        : state.relatedSourceCardId === null
          ? state
          : { relatedSourceCardId: null }
    )),
    setSearchMode: (mode) => set({ searchMode: mode }),

    setWebviewUrl: (url, cardId) => set((state) => {
      const webviewSourceCardId = cardId ?? null
      if (state.webviewUrl === url && state.webviewSourceCardId === webviewSourceCardId) {
        return state
      }
      return { webviewUrl: url, webviewSourceCardId }
    }),

    setTagFilter: (tag) => set({ tagFilters: tag ? [tag] : [] }),
    toggleTagFilter: (tag) => set(({ tagFilters }) => ({
      tagFilters: tagFilters.includes(tag)
        ? tagFilters.filter(selected => selected !== tag)
        : [...tagFilters, tag],
    })),

    setZoom: (zoom) => set({ zoom }),
    setZoomPreviewVisible: (visible) => set((state) => (
      state.isZoomPreviewVisible === visible ? state : { isZoomPreviewVisible: visible }
    )),
    setPreviewZoomThreshold: (threshold) => set({
      previewZoomThreshold: Math.min(0.9, Math.max(0.25, threshold)),
    }),
    setTransform: (transform) => set({ transform }),
  }), {
    name: 'hepta-library-ui-prefs',
    version: 1,
    migrate: (stored, version) => {
      const prefs = stored as Pick<LibraryStore, 'previewZoomThreshold' | 'panOnScroll' | 'readerFontSize' | 'readerLineHeight' | 'contentFontFamily'>
      // 旧版会自动保存默认组合。保留其他手动设置的字号和行距。
      if (version === 0 && prefs.readerFontSize === 15 && prefs.readerLineHeight === 1.7) {
        return { ...prefs, readerFontSize: 14, readerLineHeight: 1.6 }
      }
      return prefs
    },
    partialize: (state) => ({
      previewZoomThreshold: state.previewZoomThreshold,
      panOnScroll: state.panOnScroll,
      readerFontSize: state.readerFontSize,
      readerLineHeight: state.readerLineHeight,
      contentFontFamily: state.contentFontFamily,
    }),
  }),
)
