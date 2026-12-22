import { create } from 'zustand'
import { imageAnchor, projectContent, type ContentProjection, type OcrResult } from '../content/projection'
import { useCardStore, type GlobalCard } from './cardStore'
import { embeddingStore } from './embeddingStore'

const projections = new WeakMap<GlobalCard, ContentProjection>()
export function projectionFor(card: GlobalCard) {
  let projection = projections.get(card)
  if (!projection) {
    projection = projectContent(card.content)
    projections.set(card, projection)
  }
  return projection
}

export const useContentIndex = create(() => ({ revision: 0, pending: 0, failed: 0 }))
interface Session {
  path: string
  owners: Map<string, Set<string>>
  texts: Map<string, string>
  failed: Set<string>
  queue: Set<string>
  busy: boolean
}
let session: Session | undefined

function notify(current: Session, changed = false) {
  if (current !== session) return
  useContentIndex.setState(state => ({
    revision: state.revision + Number(changed),
    pending: current.queue.size + Number(current.busy),
    failed: current.failed.size,
  }))
}

export function publishOcr(path: string, media: string, result: OcrResult) {
  const current = session
  if (!current || current.path !== path || !current.owners.has(media)) return
  const text = result.lines.map(line => line.text).join('\n').trim()
  current.failed.delete(media)
  current.queue.delete(media)
  if (current.texts.get(media) === text) return
  current.texts.set(media, text)
  for (const id of current.owners.get(media) ?? []) {
    embeddingStore.getState().indexCardDebounced(id)
  }
  notify(current, true)
}

async function drain(current: Session) {
  if (current.busy || !window.electronAPI?.ocr) return
  current.busy = true
  try {
    while (session === current && current.queue.size) {
      const media = current.queue.values().next().value!
      current.queue.delete(media)
      try {
        const result = await window.electronAPI.ocr.recognize(current.path, media)
        if (session === current) publishOcr(current.path, media, result)
      } catch {
        if (current.owners.has(media) && !current.texts.has(media)) current.failed.add(media)
      }
      notify(current)
    }
  } finally {
    current.busy = false
    notify(current)
  }
}

// A session follows the loaded workspace. Reconcile references after a burst of edits/imports.
export function startContentIndex(path: string) {
  const current: Session = {
    path, owners: new Map(), texts: new Map(), failed: new Set(), queue: new Set(), busy: false,
  }
  session = current
  function reconcile() {
    if (session !== current) return
    const owners = new Map<string, Set<string>>()
    for (const card of Object.values(useCardStore.getState().cards)) {
      if (card.deletedAt || !/hepta-media:|media\//i.test(card.content)) continue
      for (const { media } of projectionFor(card).images) {
        if (!owners.has(media)) owners.set(media, new Set())
        owners.get(media)!.add(card.id)
        if (!current.texts.has(media) && !current.failed.has(media)) current.queue.add(media)
      }
    }
    for (const key of current.owners.keys()) {
      if (owners.has(key)) continue
      current.queue.delete(key)
      current.failed.delete(key)
      current.texts.delete(key)
    }
    current.owners = owners
    notify(current)
    void drain(current)
  }
  let timer = setTimeout(reconcile, 100)
  const unsubscribe = useCardStore.subscribe((state, prev) => {
    if (state.cards === prev.cards) return
    clearTimeout(timer)
    timer = setTimeout(reconcile, 600)
  })
  return () => {
    unsubscribe()
    clearTimeout(timer)
    if (session === current) {
      session = undefined
      useContentIndex.setState(state => ({ revision: state.revision + 1, pending: 0, failed: 0 }))
    }
  }
}

export function keywordHit(card: GlobalCard, keyword: string, path?: string) {
  const projection = projectionFor(card)
  const block = projection.blocks.find(item => item.text.toLowerCase().includes(keyword))
  if (block) return block
  if (session && session.path === path) {
    for (const { media } of projection.images) {
      const text = session.texts.get(media)
      if (text?.toLowerCase().includes(keyword)) return { blockId: imageAnchor(media), text }
    }
  }
  return undefined
}
