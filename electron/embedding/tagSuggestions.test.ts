import { describe, expect, it } from 'vitest'
import type { VectorDoc } from './EmbeddingService'
import { inferTagSuggestions } from './tagSuggestions'

function vectors(entries: Record<string, number[]>): Record<string, VectorDoc> {
  return Object.fromEntries(Object.entries(entries).map(([id, vector]) => [
    id, { id, vector, fields: {}, contentHash: id },
  ]))
}

describe('inferTagSuggestions', () => {
  it('suggests existing labels supported by multiple close samples and omits existing target labels', () => {
    const docs = vectors({ target: [1, 0], card_first: [1, 0.05], second: [1, 0.08], distant: [0, 1] })
    const userTags = {
      target: ['写作'], first: ['写作', '调研'], second: ['写作', '调研'], distant: ['设计'],
    }

    expect(inferTagSuggestions(docs, ['target', 'missing'], userTags)).toEqual({ target: ['调研'] })
    expect(userTags.target).toEqual(['写作'])
  })

  it('requires distinct samples and abstains when close labels disagree', () => {
    const docs = vectors({ target: [1, 0], first: [1, 0.05], second: [1, 0.08], third: [1, 0.1], fourth: [1, 0.15] })

    expect(inferTagSuggestions(docs, ['target'], { first: ['写作', '写作'], missing: ['写作'] })).toEqual({})
    expect(inferTagSuggestions(docs, ['target'], {
      first: ['写作'], second: ['写作'], third: ['设计'], fourth: ['设计'],
    })).toEqual({})
  })
})
