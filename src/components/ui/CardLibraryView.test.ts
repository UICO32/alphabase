// @vitest-environment jsdom

import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { CardLibraryView } from './CardLibraryView'

const cardLibrarySource = readFileSync(`${process.cwd()}/src/components/ui/CardLibraryView.tsx`, 'utf8')
const flomoConfig = vi.hoisted(() => ({ available: true }))

const cardState = {
  cards: {},
  getPreviewHTML: vi.fn(() => ''),
  ensurePreviewHTMLBatch: vi.fn(),
}
const libraryState = {
  sortBy: 'updatedAt',
  setSortBy: vi.fn(),
  searchMode: 'keyword',
  setSearchMode: vi.fn(),
  tagFilters: [],
  setTagFilter: vi.fn(),
  toggleTagFilter: vi.fn(),
}

vi.mock('../../stores/cardStore', () => ({
  useCardStore: Object.assign(
    (selector: (state: typeof cardState) => unknown) => selector(cardState),
    { getState: () => cardState },
  ),
}))
vi.mock('../../stores/boardStore', () => ({
  useBoardStore: (selector: (state: { activeBoardId: null }) => unknown) => selector({ activeBoardId: null }),
}))
vi.mock('../../stores/canvasPresenceStore', () => ({
  useCanvasPresenceStore: (selector: (state: { boardId: null; cardIds: Set<string> }) => unknown) =>
    selector({ boardId: null, cardIds: new Set<string>() }),
}))
vi.mock('../../stores/libraryStore', () => ({
  useLibraryStore: (selector: (state: typeof libraryState) => unknown) => selector(libraryState),
}))
vi.mock('../../stores/viewStore', () => ({
  useViewStore: (selector: (state: { editingCardId: null }) => unknown) => selector({ editingCardId: null }),
}))
vi.mock('../../stores/embeddingStore', () => ({
  useEmbeddingStore: () => ({
    indexed: true,
    searching: false,
    searchScores: {},
    searchRelated: vi.fn(),
    searchByText: vi.fn(),
    clearResults: vi.fn(),
  }),
}))
vi.mock('../../stores/tagStore', () => ({
  useTagStore: (selector: (state: { tags: Record<string, never>; getTagsSortedByUsage: () => unknown[] }) => unknown) =>
    selector({
      tags: {},
      getTagsSortedByUsage: () => [{ name: 'design', count: 1, flomoSynced: false }],
    }),
}))
vi.mock('../../sync/flomoSync', () => ({
  get flomoSyncAvailable() { return flomoConfig.available },
  useFlomoSyncStore: (selector: (state: { syncing: boolean; accessToken: string; sync: () => void }) => unknown) =>
    selector({ syncing: false, accessToken: 'token', sync: vi.fn() }),
}))
vi.mock('../../stores/eventBus', () => ({ emit: vi.fn() }))
vi.mock('./CardEditDialog', () => ({ CardEditDialog: () => null }))
vi.mock('./LibraryNoteEditor', async importOriginal => ({
  ...await importOriginal<typeof import('./LibraryNoteEditor')>(),
  LibraryNoteEditor: () => null,
}))
vi.mock('./SharedUI', () => ({ EmptyState: () => createElement('div', null, 'empty') }))

afterEach(() => {
  cleanup()
  useWorkspaceStore.getState().setCurrentWorkspace(null)
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.clearAllMocks()
  flomoConfig.available = true
  useWorkspaceStore.getState().setCurrentWorkspace({ path: '/test-workspace', name: 'Test workspace', lastOpened: 0 })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

describe('CardLibraryView layout', () => {
  it('clips card scrolling below the header and omits the related-result information row', () => {
    expect(cardLibrarySource).not.toContain('bg-[var(--surface-panel-solid)]')
    expect(cardLibrarySource).not.toContain('按相关性排序 ·')

    render(createElement(CardLibraryView, { compact: true }))
    const root = screen.getByTestId('card-library-scroll-root')
    const header = screen.getByTestId('card-library-header')
    expect(header.className).toContain('shrink-0')
    expect(root.className).toContain('min-h-0')
    expect(root.className).toContain('overflow-y-auto')
    expect(root.contains(header)).toBe(false)
    expect(header.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows types and count in the sidebar header with a separate sort menu', () => {
    render(createElement(CardLibraryView, { compact: true }))

    const header = screen.getByTestId('card-library-header')
    const track = screen.getByTestId('card-library-control-track')
    expect(track.className).toContain('min-w-0')
    const notes = within(header).getByRole('button', { name: /^笔记$/ })
    const assets = within(header).getByRole('button', { name: /^素材$/ })
    expect(within(header).queryByTestId('card-library-count')).toBeNull()
    expect(notes.getAttribute('aria-pressed')).toBe('true')
    expect(assets.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(assets)
    expect(notes.getAttribute('aria-pressed')).toBe('false')
    expect(assets.getAttribute('aria-pressed')).toBe('true')
    expect(within(track).getByRole('group', { name: '卡片排列方式' })).toBeTruthy()
    fireEvent.click(within(track).getByRole('button', { name: '筛选与排序' }))
    for (const name of ['最近修改', '创建时间', '标题', '显示自动标签']) {
      expect(track.contains(screen.getByRole('button', { name }))).toBe(false)
    }
    expect(screen.queryByRole('button', { name: /相关性/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /导入|写笔记|Flomo/ })).toBeNull()
  })

  it('shows Flomo in the development library import menu', () => {
    render(createElement(CardLibraryView))

    const header = screen.getByTestId('card-library-header')
    expect(screen.queryByRole('button', { name: /Flomo/ })).toBeNull()
    fireEvent.click(within(header).getByRole('button', { name: /^导入$/ }))
    expect(within(header).getByRole('button', { name: '同步 Flomo 笔记' })).toBeTruthy()
  })

  it('keeps Flomo out of the public library import menu', () => {
    flomoConfig.available = false
    render(createElement(CardLibraryView))

    const header = screen.getByTestId('card-library-header')
    fireEvent.click(within(header).getByRole('button', { name: /^导入$/ }))
    expect(within(header).queryByRole('button', { name: /Flomo/ })).toBeNull()
    expect(within(header).getByRole('button', { name: '导入笔记文件（.md）' })).toBeTruthy()
  })

  it('uses different scroll thresholds to compact and expand the header', () => {
    let frame: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frame = callback
      return 1
    }))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    render(createElement(CardLibraryView, { compact: true }))

    const root = screen.getByTestId('card-library-scroll-root')
    const header = screen.getByTestId('card-library-header')
    expect(header.dataset.compact).toBe('false')

    Object.defineProperty(root, 'scrollTop', { configurable: true, value: 41 })
    fireEvent.scroll(root)
    act(() => frame?.(0))

    expect(header.dataset.compact).toBe('true')

    Object.defineProperty(root, 'scrollTop', { configurable: true, value: 20 })
    fireEvent.scroll(root)
    act(() => frame?.(0))
    expect(header.dataset.compact).toBe('true')

    Object.defineProperty(root, 'scrollTop', { configurable: true, value: 8 })
    fireEvent.scroll(root)
    act(() => frame?.(0))
    expect(header.dataset.compact).toBe('false')
  })
})
