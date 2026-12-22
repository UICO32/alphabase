export type EventMap = {
  'data-ready': undefined
  'switch-board': { boardId: string; showCanvas?: boolean }
  'save-current-board': undefined
  'reinit-workspace': { path?: string; skipValidation?: boolean }
  'workspace-changed': { path: string }
  'select-folder': undefined
  'add-card-node': {
    cardId: string
    color: string
    anchorCardId?: string
    width?: number
    height?: number
  }
  'focus-card': { cardId: string }
  'focus-node': { boardId: string; nodeId: string }
  'remove-card-from-board': undefined
  'flush-card-editors': undefined
  'open-in-explorer': { path: string }
  'write-error': { path: string; error: string }
  'startup-progress': { step: string; progress: number; total: number }
  'zoom-in': undefined
  'zoom-out': undefined
  'fit-view': undefined
}

export type EventKey = keyof EventMap

type Listener<T> = (detail: T) => void

const listeners = new Map<string, Set<Listener<unknown>>>()

export function emit<K extends EventKey>(event: K, detail: EventMap[K]): void {
  const set = listeners.get(event)
  if (set) {
    for (const fn of set) {
      fn(detail)
    }
  }
}

export function on<K extends EventKey>(event: K, listener: Listener<EventMap[K]>): () => void {
  let set = listeners.get(event)
  if (!set) {
    set = new Set()
    listeners.set(event, set)
  }
  set.add(listener as Listener<unknown>)
  return () => {
    set!.delete(listener as Listener<unknown>)
    if (set!.size === 0) listeners.delete(event)
  }
}

export const useEventBus = { getState: () => ({ emit, on }) } as const
