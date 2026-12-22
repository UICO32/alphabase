import { shallow } from 'zustand/vanilla/shallow'
import type { WorkspaceSyncEngine } from './syncEngine'
import { isCommittedImport, useCardStore } from '../stores/cardStore'
import { useBoardStore } from '../stores/boardStore'
import { useTrashStore, type TrashItem } from '../stores/trashStore'
import { useProjectStore } from '../stores/projectStore'
import { globalCardToCardFile } from '../converters/cardConverter'
import type { WorkspaceMetadata } from '../utils/workspace/types'

function buildCurrentMetadata(): WorkspaceMetadata {
  const cardCount = Object.keys(useCardStore.getState().cards).length
  const boardCount = useBoardStore.getState().boards.length
  return { version: 1, cardCount, boardCount, lastModified: Date.now() }
}

export function subscribeCardStore(syncEngine: WorkspaceSyncEngine) {
  return useCardStore.subscribe(({ cards }, { cards: previous }) => {
    if (cards === previous) return
    let cardCountChanged = false

    for (const id of Object.keys(cards)) {
      const card = cards[id]
      const prev = Object.prototype.hasOwnProperty.call(previous, id) ? previous[id] : undefined
      if (prev === card) continue
      // 预览只存在于内存。仅当其余字段也相同时跳过，避免漏掉同时提交的正文或元数据。
      if (prev && prev.previewHTML !== card.previewHTML) {
        if (shallow({ ...prev, previewHTML: undefined }, { ...card, previewHTML: undefined })) continue
      }
      if (prev || !isCommittedImport(card)) syncEngine.scheduleWriteCard(globalCardToCardFile(card))
      if (!prev) cardCountChanged = true
    }

    for (const id of Object.keys(previous)) {
      if (!Object.prototype.hasOwnProperty.call(cards, id)) {
        syncEngine.scheduleDeleteCard(id)
        cardCountChanged = true
      }
    }

    if (cardCountChanged) {
      syncEngine.scheduleWriteMetadata(buildCurrentMetadata())
    }
  })
}

export function subscribeBoardStore(syncEngine: WorkspaceSyncEngine) {
  let prevBoards = useBoardStore.getState().boards

  const unsub = useBoardStore.subscribe((state) => {
    if (state.boards !== prevBoards) {
      syncEngine.scheduleWriteManifest({ boards: state.boards })
      if (state.boards.length !== prevBoards.length) {
        syncEngine.scheduleWriteMetadata(buildCurrentMetadata())
      }
      prevBoards = state.boards
    }
    // boardData 由 useBoardSync 直写 syncEngine，此处不再订阅
  })

  return unsub
}

export function subscribeTrashStore(syncEngine: WorkspaceSyncEngine) {
  // 用 Map 代替 Array，将 O(n²) find 操作降为 O(1)
  let prevItemsMap = new Map<string, TrashItem>(
    useTrashStore.getState().items.map(i => [i.cardId, i])
  )

  return useTrashStore.subscribe((state) => {
    const currentMap = new Map<string, TrashItem>(state.items.map(i => [i.cardId, i]))

    for (const item of state.items) {
      if (!prevItemsMap.has(item.cardId)) {
        syncEngine.scheduleWriteTrash({
          id: item.id,
          cardId: item.cardId,
          title: item.title,
          kind: item.kind,
          deletedAt: item.deletedAt,
          expiresAt: item.expiresAt,
          content: item.content,
          color: item.color,
          variant: item.variant,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          isProject: item.isProject,
        })
      }
    }

    for (const [cardId] of prevItemsMap) {
      if (!currentMap.has(cardId)) {
        syncEngine.scheduleDeleteTrashFile(cardId)
      }
    }

    prevItemsMap = currentMap
  })
}

export function subscribeProjectStore(syncEngine: WorkspaceSyncEngine) {
  let prevProjects = useProjectStore.getState().projects

  const unsub = useProjectStore.subscribe((state) => {
    if (state.projects === prevProjects) return
    const current = state.projects

    for (const [boardId, data] of Object.entries(current)) {
      if (prevProjects[boardId] !== data) {
        syncEngine.scheduleWriteProject(data)
      }
    }
    for (const boardId of Object.keys(prevProjects)) {
      if (!current[boardId]) {
        syncEngine.scheduleDeleteProject(boardId)
      }
    }

    prevProjects = current
  })

  return unsub
}
