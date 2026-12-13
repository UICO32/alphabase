import { beforeEach, describe, expect, it } from 'vitest'
import { useLibraryStore } from './libraryStore'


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
