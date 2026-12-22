import type { VectorDoc } from './EmbeddingService'
import { cosineSimilarity } from './vectorMath'

const MAX_NEIGHBORS = 7
const MIN_SIMILARITY = 0.78
const MIN_MEAN_SIMILARITY = 0.82
const MIN_VOTE_SHARE = 0.72
const MAX_SUGGESTIONS = 3

export function inferTagSuggestions(
  docs: Record<string, VectorDoc>,
  cardIds: readonly string[],
  userTagsByCardId: Record<string, string[]>,
): Record<string, string[]> {
  const getVector = (id: string) => (docs[id] ?? docs[`card_${id}`])?.vector
  const samples = Object.entries(userTagsByCardId).flatMap(([id, tags]) => {
    const vector = getVector(id)
    const uniqueTags = [...new Set(tags.filter(tag => tag.trim()))]
    return vector?.length && uniqueTags.length ? [{ id, tags: uniqueTags, vector }] : []
  })
  const suggestions: Record<string, string[]> = Object.create(null)
  if (samples.length < 2) return suggestions

  for (const cardId of cardIds) {
    const vector = getVector(cardId)
    if (!vector?.length) continue

    const scored: Array<{ id: string; tags: string[]; score: number }> = []
    for (const sample of samples) {
      if (sample.id === cardId || vector.length !== sample.vector.length) continue
      const score = cosineSimilarity(vector, sample.vector)
      if (score >= MIN_SIMILARITY) scored.push({ id: sample.id, tags: sample.tags, score })
    }
    const neighbors = scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, MAX_NEIGHBORS)

    const ownTags = new Set(userTagsByCardId[cardId])
    const votes = new Map<string, { count: number; weight: number }>()
    let totalWeight = 0
    for (const { tags, score } of neighbors) {
      totalWeight += score
      for (const tag of tags) {
        if (ownTags.has(tag)) continue
        const vote = votes.get(tag) ?? { count: 0, weight: 0 }
        vote.count++
        vote.weight += score
        votes.set(tag, vote)
      }
    }

    const tags = [...votes.entries()]
      .filter(([, { count, weight }]) => count >= 2 && weight / count >= MIN_MEAN_SIMILARITY && weight / totalWeight >= MIN_VOTE_SHARE)
      .sort(([tagA, voteA], [tagB, voteB]) => voteB.weight - voteA.weight || tagA.localeCompare(tagB))
      .slice(0, MAX_SUGGESTIONS)
      .map(([tag]) => tag)
    if (tags.length) suggestions[cardId] = tags
  }

  return suggestions
}
