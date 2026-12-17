import { useMemo } from 'react'
import { useCardStore } from '../../stores/cardStore'
import { useBoardStore } from '../../stores/boardStore'
import { useProjectStore } from '../../stores/projectStore'
import { useTrashStore, type TrashItem } from '../../stores/trashStore'
import { EmptyState } from './SharedUI'
import { Layers, Trash2, RotateCcw, Trash, X } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogTitle } from './shadcn/dialog'
import { WorkspaceService } from '../../services/WorkspaceService'
import { flushActiveSyncEngine, getActiveSyncEngine } from '../../sync/syncEngineRef'

const LAST_WORKSPACE_KEY = 'hepta-last-workspace-path'

interface TrashBinPanelProps {
  onClose: () => void
}

export function TrashBinPanel({ onClose }: TrashBinPanelProps) {
  const cards = useCardStore(s => s.cards)
  const restoreCard = useCardStore(s => s.restoreCard)
  const deleteCard = useCardStore(s => s.deleteCard)
  const trashItems = useTrashStore(s => s.items)
  const removeTrashItem = useTrashStore(s => s.removeItem)

  const deletedCards = useMemo(() =>
    Object.values(cards).filter(c => c.deletedAt),
    [cards]
  )
  const boards = useBoardStore(s => s.boards)
  const deletedBoards = useMemo(() =>
    // 画板已经回到清单里时忽略残留回收站条目，避免恢复出重复画板。
    trashItems.filter(item => item.kind === 'board' && !boards.some(board => board.id === item.cardId)),
    [trashItems, boards]
  )

  const handleRestore = (id: string) => {
    restoreCard(id)
    removeTrashItem(id)
  }

  const handlePermanentDelete = (id: string) => {
    const card = cards[id]
    if (!card) return
    if (window.confirm(`确定永久删除「${card.title || '无标题'}」？此操作不可撤销。`)) {
      removeTrashItem(id)
      deleteCard(id)
    }
  }

  const handleRestoreBoard = (item: TrashItem) => {
    useBoardStore.getState().addBoard({
      id: item.cardId,
      name: item.title || '未命名画板',
      createdAt: item.createdAt,
      updatedAt: item.updatedAt ?? item.createdAt,
      isProject: item.isProject,
    })
    removeTrashItem(item.cardId)
    const path = localStorage.getItem(LAST_WORKSPACE_KEY)
    if (path) {
      const service = new WorkspaceService()
      service.setWorkspacePath(path)
      void service.loadBoard(item.cardId).then(snapshot => {
        if (!snapshot) return
        useBoardStore.getState().saveBoardData(item.cardId, {
          nodes: snapshot.nodes,
          edges: snapshot.edges,
          viewport: snapshot.viewport,
        })
      }).catch(() => {})
    }
    void flushActiveSyncEngine()
  }

  const handlePermanentDeleteBoard = (item: TrashItem) => {
    if (!window.confirm(`确定永久删除画板「${item.title || '未命名画板'}」？此操作不可撤销。`)) return
    removeTrashItem(item.cardId)
    getActiveSyncEngine()?.scheduleDeleteBoard(item.cardId)
    if (item.isProject) useProjectStore.getState().deleteProject(item.cardId)
    void flushActiveSyncEngine()
  }

  const handleEmptyTrash = () => {
    if (deletedCards.length === 0 && deletedBoards.length === 0) return
    if (!window.confirm('确定清空回收站？此操作不可撤销。')) return
    for (const item of deletedBoards) {
      getActiveSyncEngine()?.scheduleDeleteBoard(item.cardId)
      if (item.isProject) useProjectStore.getState().deleteProject(item.cardId)
    }
    if (deletedBoards.length) {
      useTrashStore.getState().removeItems(new Set(deletedBoards.map(item => item.cardId)))
    }
    const current = useCardStore.getState().cards
    const ids = new Set(deletedCards.map(c => c.id).filter(id => current[id]?.deletedAt))
    if (ids.size) {
      useTrashStore.getState().removeItems(ids)
      useCardStore.getState().deleteCards(ids)
    }
    void flushActiveSyncEngine()
  }

  const total = deletedCards.length + deletedBoards.length

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="lg" showCloseButton={false} className="flex max-h-[80vh] flex-col gap-0 overflow-hidden p-0 glass-panel">
        <div
          className="flex items-center justify-between px-6 py-4 border-b border-line-default transition-theme"
        >
          <div className="flex items-center gap-3">
            <Trash2 size={20} className="text-fg-primary" />
            <DialogTitle className="font-semibold text-fg-primary">
              回收站
            </DialogTitle>
            <span
              className="text-sm px-2 py-0.5 rounded-full bg-surface-card text-fg-secondary"
            >
              {total} 项
            </span>
          </div>
          <div className="flex items-center gap-2">
            {total > 0 && (
              <button
                onClick={handleEmptyTrash}
                className="btn-base btn-danger px-3 py-1.5 rounded-lg text-sm"
              >
                清空回收站
              </button>
            )}
            <DialogClose asChild>
              <button aria-label="关闭回收站" className="btn-base interactive-control focus-ring p-2 rounded-lg text-fg-secondary">
                <X size={18} />
              </button>
            </DialogClose>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {total === 0 ? (
            <EmptyState
              icon={<Trash2 size={48} />}
              text="回收站为空"
            />
          ) : (
            <div className="space-y-2">
              {deletedBoards.map((item) => (
                <div
                  key={`board-${item.cardId}`}
                  className="hepta-list-item flex flex-wrap items-center gap-3 p-3 rounded-lg bg-surface-card border border-line-default"
                >
                  <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
                    <div className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center bg-surface-panel">
                      <Layers size={14} className="text-fg-secondary" />
                    </div>
                    <div className="min-w-0">
                      <div className="line-clamp-2 wrap-anywhere text-sm font-medium text-fg-primary" title={item.title}>
                        {item.title || '未命名画板'}
                      </div>
                      <div className="text-xs text-fg-secondary">
                        画板 · 删除于 {new Date(item.deletedAt).toLocaleString('zh-CN')}
                      </div>
                    </div>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-2">
                    <button
                      onClick={() => handleRestoreBoard(item)}
                      className="btn-base flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm bg-surface-panel text-fg-primary"
                    >
                      <RotateCcw size={14} />
                      恢复
                    </button>
                    <button
                      onClick={() => handlePermanentDeleteBoard(item)}
                      className="btn-base btn-danger flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm"
                    >
                      <Trash size={14} />
                      删除
                    </button>
                  </div>
                </div>
              ))}
              {deletedCards.map((card) => (
                <div
                  key={card.id}
                  className="hepta-list-item flex flex-wrap items-center gap-3 p-3 rounded-lg bg-surface-card border border-line-default"
                >
                  <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
                    <div
                      className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center bg-surface-panel"
                    >
                      <Trash2 size={14} className="text-fg-secondary" />
                    </div>
                    <div className="min-w-0">
                      <div className="line-clamp-2 wrap-anywhere text-sm font-medium text-fg-primary" title={card.title}>
                        {card.title || '无标题'}
                      </div>
                      <div className="text-xs text-fg-secondary">
                        删除于 {card.deletedAt ? new Date(card.deletedAt).toLocaleString('zh-CN') : ''}
                      </div>
                    </div>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-2">
                    <button
                      onClick={() => handleRestore(card.id)}
                      className="btn-base flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm bg-surface-panel text-fg-primary"
                    >
                      <RotateCcw size={14} />
                      恢复
                    </button>
                    <button
                      onClick={() => handlePermanentDelete(card.id)}
                      className="btn-base btn-danger flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm"
                    >
                      <Trash size={14} />
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
