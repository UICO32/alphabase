import { useEffect, useMemo, useState } from 'react'
import { getElectronCapabilities } from '../../platform/electronCapabilities'
import type { GlobalCard } from '../../stores/cardStore'

const NO_SUGGESTIONS: Record<string, string[]> = {}

interface SuggestionResult {
  workspacePath: string
  userTagsKey: string
  vectorRevision: number
  tagsByCardId: Record<string, string[]>
}

export function useCardLibraryAutoTags(
  workspacePath: string | undefined,
  cards: Record<string, GlobalCard>,
  visibleCardIds: string[],
  vectorRevision: number,
  enabled: boolean,
): Record<string, string[]> {
  const [result, setResult] = useState<SuggestionResult>()
  const visibleIdsKey = JSON.stringify(visibleCardIds)
  const userTagsKey = useMemo(() => {
    if (!enabled) return ''
    const userTags = Object.values(cards).flatMap(card =>
      !card.deletedAt && card.tags?.length ? [[card.id, card.tags] as const] : [],
    )
    return userTags.length >= 2 ? JSON.stringify(Object.fromEntries(userTags)) : ''
  }, [cards, enabled])

  useEffect(() => {
    if (!workspacePath || !userTagsKey || visibleIdsKey === '[]') return
    const capabilities = getElectronCapabilities()
    const suggestTags = capabilities.ok ? capabilities.value.embedding?.suggestTags : undefined
    if (!suggestTags) return

    let current = true
    const timer = setTimeout(async () => {
      try {
        const tagsByCardId = await suggestTags(workspacePath, JSON.parse(visibleIdsKey), JSON.parse(userTagsKey))
        if (current) setResult({ workspacePath, userTagsKey, vectorRevision, tagsByCardId })
      } catch {
        if (current) setResult(undefined)
      }
    }, 100)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [workspacePath, userTagsKey, visibleIdsKey, vectorRevision])

  return enabled && userTagsKey && result && result.workspacePath === workspacePath &&
    result.userTagsKey === userTagsKey && result.vectorRevision === vectorRevision
    ? result.tagsByCardId : NO_SUGGESTIONS
}
