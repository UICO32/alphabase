import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface AutoTagState {
  showAutoTags: boolean
  ignoredByWorkspace: Record<string, Record<string, string[]>>
  setShowAutoTags: (show: boolean) => void
  ignoreAutoTag: (workspacePath: string, cardId: string, tag: string) => void
}

export const useAutoTagStore = create<AutoTagState>()(persist((set) => ({
  showAutoTags: true,
  ignoredByWorkspace: {},
  setShowAutoTags: (showAutoTags) => set({ showAutoTags }),
  ignoreAutoTag: (workspacePath, cardId, tag) => set((state) => {
    const workspace = state.ignoredByWorkspace[workspacePath]
    const tags = workspace?.[cardId] ?? []
    if (tags.includes(tag)) return state
    return {
      ignoredByWorkspace: {
        ...state.ignoredByWorkspace,
        [workspacePath]: { ...workspace, [cardId]: [...tags, tag] },
      },
    }
  }),
}), {
  name: 'card-library-auto-tags',
  partialize: ({ showAutoTags, ignoredByWorkspace }) => ({ showAutoTags, ignoredByWorkspace }),
}))
