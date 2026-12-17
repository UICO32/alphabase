import { beforeEach, describe, expect, it } from 'vitest'
import { usePanelStore } from './panelStore'

describe('right panel card target', () => {
  beforeEach(() => {
    usePanelStore.setState({
      rightPanelActiveTab: 'library',
      rightPanelCard: null,
      rightPanelCollapsed: false,
    })
  })

  it('switches card views as replacement modes instead of parallel tabs', () => {
    const store = usePanelStore.getState()
    store.openRightPanelPreview({ cardId: 'card-a', kind: 'card' })
    expect(usePanelStore.getState()).toMatchObject({
      rightPanelActiveTab: 'card',
      rightPanelCard: { cardId: 'card-a', mode: 'read' },
    })

    usePanelStore.getState().setRightPanelCardMode('web')
    expect(usePanelStore.getState().rightPanelCard).toEqual({ cardId: 'card-a', mode: 'web' })

    usePanelStore.getState().setRightPanelCardMode('edit')
    expect(usePanelStore.getState().rightPanelCard).toEqual({ cardId: 'card-a', mode: 'edit' })
    expect(usePanelStore.getState().rightPanelActiveTab).toBe('card')
  })

  it('keeps a single target when switching from card A to card B', () => {
    usePanelStore.getState().openRightPanelCard('card-a', 'edit')
    usePanelStore.getState().openRightPanelCard('card-b', 'edit')
    expect(usePanelStore.getState().rightPanelCard).toEqual({ cardId: 'card-b', mode: 'edit' })
  })

  it('falls back to the library when the active card is removed', () => {
    usePanelStore.getState().openRightPanelCard('card-a', 'edit')
    usePanelStore.getState().clearRightPanelContent('card-b')
    expect(usePanelStore.getState().rightPanelCard).toEqual({ cardId: 'card-a', mode: 'edit' })
    usePanelStore.getState().clearRightPanelContent('card-a')
    expect(usePanelStore.getState().rightPanelActiveTab).toBe('library')
    expect(usePanelStore.getState().rightPanelCard).toBeNull()
  })
})
