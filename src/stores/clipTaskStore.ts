import { create } from 'zustand'

interface ClipTaskStore {
  converting: Record<string, boolean>
  setConverting: (cardId: string, converting: boolean) => void
}

export const useClipTaskStore = create<ClipTaskStore>()((set) => ({
  converting: {},
  setConverting: (cardId, converting) => set((state) => {
    if (!converting) {
      if (!state.converting[cardId]) return state
      const next = { ...state.converting }
      delete next[cardId]
      return { converting: next }
    }
    return { converting: { ...state.converting, [cardId]: true } }
  }),
}))
