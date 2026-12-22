import { beforeEach, describe, expect, it } from 'vitest'
import { useLibraryStore } from './libraryStore'

describe('libraryStore tag filters', () => {
  beforeEach(() => useLibraryStore.getState().setTagFilter(null))

  it('toggles individual tags and leaves the remaining selection in order', () => {
    const { toggleTagFilter } = useLibraryStore.getState()
    toggleTagFilter('学习')
    toggleTagFilter('设计')
    toggleTagFilter('研究')
    toggleTagFilter('设计')
    expect(useLibraryStore.getState().tagFilters).toEqual(['学习', '研究'])
  })

  it('replaces the selection when opened from a single tag and clears it on reset', () => {
    const { toggleTagFilter, setTagFilter } = useLibraryStore.getState()
    toggleTagFilter('学习')
    toggleTagFilter('研究')
    setTagFilter('设计')
    expect(useLibraryStore.getState().tagFilters).toEqual(['设计'])
    setTagFilter(null)
    expect(useLibraryStore.getState().tagFilters).toEqual([])
  })
})

describe('libraryStore related sort lifecycle', () => {
  beforeEach(() => {
    useLibraryStore.setState({ sortBy: 'updatedAt', sortBeforeRelated: 'updatedAt', relatedSourceCardId: null })
  })

  it('restores the ordinary sort that was active before relevance', () => {
    useLibraryStore.getState().setSortBy('title')
    useLibraryStore.getState().activateRelatedSort()
    expect(useLibraryStore.getState().sortBy).toBe('related')

    useLibraryStore.getState().exitRelatedSort()
    expect(useLibraryStore.getState().sortBy).toBe('title')
  })

  it('does not overwrite the saved ordinary sort while relevance is active', () => {
    useLibraryStore.getState().setSortBy('createdAt')
    useLibraryStore.getState().activateRelatedSort()
    useLibraryStore.getState().activateRelatedSort()
    useLibraryStore.getState().exitRelatedSort()

    expect(useLibraryStore.getState().sortBy).toBe('createdAt')
  })

  it('keeps an explicit AI source separate from the currently edited card', () => {
    useLibraryStore.getState().activateRelatedSort('card-ai-source')

    expect(useLibraryStore.getState()).toMatchObject({
      sortBy: 'related',
      relatedSourceCardId: 'card-ai-source',
    })

    useLibraryStore.getState().exitRelatedSort()
    expect(useLibraryStore.getState().relatedSourceCardId).toBeNull()
  })

  it('uses the current selection when relevance is activated without an explicit source', () => {
    useLibraryStore.getState().activateRelatedSort()
    expect(useLibraryStore.getState().relatedSourceCardId).toBeNull()
  })
})

describe('reader typography preferences', () => {
  it('clamps font size and line height to readable ranges', () => {
    useLibraryStore.getState().setReaderFontSize(99)
    useLibraryStore.getState().setReaderLineHeight(9)
    expect(useLibraryStore.getState().readerFontSize).toBe(20)
    expect(useLibraryStore.getState().readerLineHeight).toBe(2.2)
    useLibraryStore.getState().setReaderFontSize(1)
    useLibraryStore.getState().setReaderLineHeight(0)
    expect(useLibraryStore.getState().readerFontSize).toBe(13)
    expect(useLibraryStore.getState().readerLineHeight).toBe(1.4)
  })
})

describe('content font preference', () => {
  it('normalizes unknown ids and applies the font variable', () => {
    useLibraryStore.getState().setContentFontFamily('not-a-font')
    expect(useLibraryStore.getState().contentFontFamily).toBe('system')
    expect(document.documentElement.style.getPropertyValue('--content-font-family')).not.toBe('')
  })
})
