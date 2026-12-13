import { create } from 'zustand'

export type ViewMode = 'board' | 'cards' | 'boardLibrary'

interface ViewStore {
  viewMode: ViewMode
  setViewMode: (mode: ViewMode) => void

  /** 画布内唯一的输入目标。侧栏选卡不隐式启动画布编辑器。 */
  canvasEditingCardId: string | null
  beginCanvasEdit: (cardId: string, isNew?: boolean) => void
  editingCardId: string | null
  setEditingCardId: (cardId: string | null) => void
  openCardEditor: (cardId: string) => void
  closeCardEditor: () => void

  /** Card created by double-click — auto-deleted on pane click if still empty */
  autoEditCardId: string | null
  autoEditCardHasUserInput: boolean
  setAutoEditCardId: (cardId: string | null) => void
  markAutoEditCardInput: (cardId: string) => void

  kanbanEditDialogCardId: string | null
  kanbanEditDialogSourceRect: DOMRect | null
  openKanbanEditDialog: (cardId: string, sourceRect: DOMRect | null) => void
  closeKanbanEditDialog: () => void
}

export const useViewStore = create<ViewStore>()(
  (set) => ({
    viewMode: 'board',
    editingCardId: null,
    canvasEditingCardId: null,
    autoEditCardId: null,
    autoEditCardHasUserInput: false,
    kanbanEditDialogCardId: null,
    kanbanEditDialogSourceRect: null,

    setViewMode: (mode) => set({ viewMode: mode }),

    beginCanvasEdit: (cardId, isNew = false) => set({
      editingCardId: cardId,
      canvasEditingCardId: cardId,
      ...(isNew && { autoEditCardId: cardId, autoEditCardHasUserInput: false }),
    }),
    openCardEditor: (cardId) => set({ editingCardId: cardId, canvasEditingCardId: null }),
    closeCardEditor: () => set({ editingCardId: null, canvasEditingCardId: null }),
    setEditingCardId: (cardId) => set((state) => (
      state.editingCardId === cardId ? state : { editingCardId: cardId, canvasEditingCardId: null }
    )),
    setAutoEditCardId: (cardId) => set({
      autoEditCardId: cardId,
      autoEditCardHasUserInput: false,
    }),
    markAutoEditCardInput: (cardId) => set((state) => (
      state.autoEditCardId === cardId && !state.autoEditCardHasUserInput
        ? { autoEditCardHasUserInput: true }
        : state
    )),

    openKanbanEditDialog: (cardId, sourceRect) =>
      set({ kanbanEditDialogCardId: cardId, kanbanEditDialogSourceRect: sourceRect }),
    closeKanbanEditDialog: () =>
      set({ kanbanEditDialogCardId: null, kanbanEditDialogSourceRect: null }),
  }),
)
