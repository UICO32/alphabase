import { describe, expect, it } from 'vitest'
import { extractEmbeddingPassages, extractEmbeddingText } from './textExtractor'

describe('extractEmbeddingText', () => {
  it('indexes a title-only card', () => {
    expect(extractEmbeddingText('', '  Project direction  ')).toBe('Project direction')
  })

  it('places the title before body content', () => {
    const content = JSON.stringify([{
      type: 'paragraph', content: [{ type: 'text', text: 'Body text', styles: { bold: true } }],
    }])
    const result = extractEmbeddingText(content, 'Card title')

    expect(result.startsWith('Card title')).toBe(true)
    expect(result).toContain('Body text')
  })
})

describe('extractEmbeddingPassages', () => {
  it('keeps BlockNote IDs and extracts nested, linked, and tabular text', () => {
    const blocks = [{
      id: 'heading', type: 'heading', content: [{ type: 'text', text: 'Research', styles: { bold: true } }],
      children: [
        { id: 'list', type: 'bulletListItem', content: [{ type: 'link', content: [{ text: 'Read more' }] }] },
        { id: 'empty', type: 'paragraph', content: '   ' },
        { id: 'table', type: 'table', content: { rows: [{ cells: [{ content: [{ text: 'Result' }] }, [{ text: 'Approved' }]] }] } },
      ],
    }]

    expect(extractEmbeddingPassages(JSON.stringify(blocks))).toEqual([
      { blockId: 'heading', text: 'Research' },
      { blockId: 'list', text: 'Read more' },
      { blockId: 'table', text: 'Result Approved' },
    ])
    expect(extractEmbeddingPassages('legacy plain text')).toEqual([])
  })

  it('keeps passage fragments bounded and anchored to the same block', () => {
    const content = `${'语'.repeat(499)}😀${'块'.repeat(1500)}`
    const passages = extractEmbeddingPassages(JSON.stringify([{ id: 'long', content }]))

    expect(passages).toHaveLength(5)
    expect(passages.every(passage => passage.blockId === 'long' && passage.text.length <= 500)).toBe(true)
    expect(passages[1].text.startsWith('😀')).toBe(true)
    expect(passages.map(passage => passage.text).join('')).toBe(content)
  })
})
