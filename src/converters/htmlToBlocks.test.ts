// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { htmlToBlocks } from './htmlToBlocks'

describe('htmlToBlocks lists', () => {
  it('preserves ordered and nested bullet items without duplicating nested text', () => {
    const blocks = htmlToBlocks(`
      <ol>
        <li>
          First <strong>item</strong>
          <ul><li>Nested item</li></ul>
        </li>
        <li>Second item</li>
      </ol>
    `)

    expect(blocks).toEqual([
      {
        type: 'numberedListItem',
        content: [
          { type: 'text', text: 'First ', styles: {} },
          { type: 'text', text: 'item', styles: { bold: true } },
        ],
        children: [{
          type: 'bulletListItem',
          content: [{ type: 'text', text: 'Nested item', styles: {} }],
        }],
      },
      {
        type: 'numberedListItem',
        content: [{ type: 'text', text: 'Second item', styles: {} }],
      },
    ])
  })
})
