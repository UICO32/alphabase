import { create } from 'zustand'

const SIDEBAR_WIDTH_MIN = 260
const SIDEBAR_WIDTH_MAX = 600
const SIDEBAR_WIDTH_DEFAULT = 260

type RightPanelTab = 'library' | 'card'
export type RightPanelCardMode = 'read' | 'edit' | 'web'

interface RightPanelPreview {
  cardId: string
  kind: 'card' | 'web'
}

export interface RightPanelCard {
  cardId: string
  mode: RightPanelCardMode
}

interface PanelStore {
  leftPanelCollapsed: boolean
  setLeftPanelCollapsed: (collapsed: boolean) => void

  rightPanelCollapsed: boolean
  setRightPanelCollapsed: (collapsed: boolean) => void
  rightPanelWidth: number
  setRightPanelWidth: (width: number) => void
  rightPanelActiveTab: RightPanelTab
  setRightPanelActiveTab: (tab: RightPanelTab) => void
  rightPanelCard: RightPanelCard | null
  rightPanelOpenRequest: number
  openRightPanelLibrary: () => void
  openRightPanelCard: (cardId: string, mode?: RightPanelCardMode) => void
  setRightPanelCardMode: (mode: RightPanelCardMode) => void
  openRightPanelEditor: (cardId: string) => void
  openRightPanelPreview: (preview: RightPanelPreview) => void
  clearRightPanelContent: (cardId?: string) => void

  userSwitchedTab: boolean
  markUserSwitchedTab: () => void
  resetUserSwitchedTab: () => void

  toggleAllSidebars: () => void
}

export const usePanelStore = create<PanelStore>()(
  (set, get) => ({
    leftPanelCollapsed: false,
    rightPanelCollapsed: false,
    rightPanelWidth: SIDEBAR_WIDTH_DEFAULT,
    rightPanelActiveTab: 'library',
    rightPanelCard: null,
    rightPanelOpenRequest: 0,
    userSwitchedTab: false,

    setLeftPanelCollapsed: (collapsed) => set((state) => (
      state.leftPanelCollapsed === collapsed ? state : { leftPanelCollapsed: collapsed }
    )),
    setRightPanelCollapsed: (collapsed) => set((state) => (
      state.rightPanelCollapsed === collapsed ? state : { rightPanelCollapsed: collapsed }
    )),
    setRightPanelWidth: (width) => {
      const clamped = Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, width))
      set({ rightPanelWidth: clamped })
    },
    setRightPanelActiveTab: (tab) => set((state) => (
      state.rightPanelActiveTab === tab ? state : { rightPanelActiveTab: tab }
    )),
    openRightPanelLibrary: () => set((state) => ({
      rightPanelActiveTab: 'library',
      rightPanelCollapsed: false,
      rightPanelOpenRequest: state.rightPanelOpenRequest + 1,
    })),
    openRightPanelCard: (cardId, mode = 'read') => set((state) => ({
      rightPanelCard: { cardId, mode },
      rightPanelActiveTab: 'card',
      rightPanelCollapsed: false,
      rightPanelOpenRequest: state.rightPanelOpenRequest + 1,
    })),
    setRightPanelCardMode: (mode) => set((state) => {
      if (!state.rightPanelCard || state.rightPanelCard.mode === mode) return state
      return { rightPanelCard: { ...state.rightPanelCard, mode } }
    }),
    openRightPanelEditor: (cardId) => set((state) => ({
      rightPanelCard: { cardId, mode: 'edit' },
      rightPanelActiveTab: 'card',
      rightPanelCollapsed: false,
      rightPanelOpenRequest: state.rightPanelOpenRequest + 1,
    })),
    openRightPanelPreview: (preview) => set((state) => ({
      rightPanelCard: { cardId: preview.cardId, mode: preview.kind === 'web' ? 'web' : 'read' },
      rightPanelActiveTab: 'card',
      rightPanelCollapsed: false,
      rightPanelOpenRequest: state.rightPanelOpenRequest + 1,
    })),
    clearRightPanelContent: (cardId) => set((state) => {
      const removed = !cardId || state.rightPanelCard?.cardId === cardId
      if (!removed) return state
      const rightPanelCard = null
      const activeContentRemoved = state.rightPanelActiveTab === 'card' && !rightPanelCard
      return {
        rightPanelCard,
        rightPanelActiveTab: activeContentRemoved ? 'library' : state.rightPanelActiveTab,
      }
    }),

    markUserSwitchedTab: () => set({ userSwitchedTab: true }),
    resetUserSwitchedTab: () => set({ userSwitchedTab: false }),

    toggleAllSidebars: () => {
      const { leftPanelCollapsed } = get()
      const newState = !leftPanelCollapsed
      set({
        leftPanelCollapsed: newState,
        rightPanelCollapsed: newState,
      })
    },
  }),
)

export { SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_DEFAULT }
