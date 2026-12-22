import { describe, expect, it, vi } from 'vitest'
import { renderBlocksToHTML } from '../../converters/renderBlocks'
import { parseMarkdownImport } from './parse'

describe('parseMarkdownImport', () => {
  it('keeps rich Markdown in one document and reads frontmatter', async () => {
    const markdown = [
      '---', 'title: "笔记标题"', 'tags:', '  - #study', '  - "project, notes"',
      'date: 2026-01-01', 'updated_at: 2026-01-02T13:00:00Z', 'source_url: https://example.com/note',
      'aliases: [备份]', '---', '# 原文标题', '', 'A **bold** paragraph with ~~strike~~ and https://example.com.',
      '', '- [x] done', '  - nested', '- [ ] todo', '',
      '| item | value |', '| :--- | ---: |', '| ~~old~~ | 42 |', '',
      '> [!NOTE] Obsidian callout', '>', '> second quoted paragraph', '',
      '```ts', 'const content = "<b>hello</b>"', '```', '', '## Last section',
    ].join('\n')
    const result = await parseMarkdownImport(markdown, 'note.md')
    expect(result).toMatchObject({
      title: '笔记标题', tags: ['study', 'project, notes'],
      createdAt: Date.parse('2026-01-01'), updatedAt: Date.parse('2026-01-02T13:00:00Z'),
      sourceUrl: 'https://example.com/note',
    })
    const blocks = JSON.parse(result.content)
    expect(blocks.map((block: { type: string }) => block.type)).toEqual([
      'heading', 'codeBlock', 'heading', 'paragraph', 'checkListItem', 'checkListItem',
      'table', 'quote', 'codeBlock', 'heading',
    ])
    expect(blocks[4]).toMatchObject({
      props: { checked: true }, children: [{ type: 'bulletListItem', content: [{ text: 'nested' }] }],
    })
    expect(blocks[6].content.rows[1].cells[1].props.textAlignment).toBe('right')
    expect(blocks[8]).toMatchObject({ props: { language: 'ts' }, content: [{ text: 'const content = "<b>hello</b>"' }] })
    const html = renderBlocksToHTML(result.content)
    expect(html).toContain('&lt;b&gt;hello&lt;/b&gt;')
    expect(html).toContain('second quoted paragraph')
    expect(html).toContain('<table')
  })

  it('requests decoded, distinct local images and retains unresolved references', async () => {
    const resolve = vi.fn(async () => ({ 'assets/a&b.png': 'media://abc.png', 'folder/photo.png': 'media://def.png' }))
    const markdown = [
      '# Title', '', '![one](assets/a&amp;b.png)', '', '![same][pic]', '',
      '![online](https://example.com/online.png)', '', '![[folder/photo.png|label]]', '',
      '![missing](./next.png?one=two#three)', '', '`![[code.png]]`', '',
      '[pic]: assets/a&amp;b.png',
    ].join('\n')
    const { title, content } = await parseMarkdownImport(markdown, 'fallback.md', resolve)
    expect(title).toBe('Title')
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledWith(['assets/a&b.png', 'folder/photo.png', './next.png?one=two#three'])
    const blocks = JSON.parse(content)
    expect(blocks.filter((block: { type: string }) => block.type === 'image').map((block: { props: { url: string } }) => block.props.url)).toEqual([
      'media://abc.png', 'media://abc.png', 'https://example.com/online.png', 'media://def.png',
    ])
    expect(content).toContain('![missing](./next.png?one=two#three)')
    expect(content).toContain('![[code.png]]')
  })

  it('keeps formulas, unsupported syntax and raw HTML visible without executing it', async () => {
    const markdown = [
      '---', '', 'Normal body above a rule.', '', '---', '', 'Math $x_{a*b*c}$, [[Note|alias]] and ==highlight==.', '',
      '$$', 'a*b + c', '$$', '', '<script>alert(1)</script>', '',
      'A footnote[^one].', '', '[^one]: footnote body', '',
      '[unsafe](javascript:alert%281%29)',
    ].join('\n')
    const { title, content } = await parseMarkdownImport(markdown, 'fallback.md')
    expect(title).toBe('fallback')
    const blocks = JSON.parse(content)
    expect(blocks).toContainEqual(expect.objectContaining({ type: 'codeBlock', props: { language: 'math' } }))
    expect(content).toContain('$x_{a*b*c}$')
    expect(content).toContain('[[Note|alias]]')
    expect(content).toContain('footnote body')
    expect(content).toContain('Normal body above a rule.')
    expect(content).not.toContain('"href":"javascript:')
    expect(renderBlocksToHTML(content)).not.toContain('<script>')
  })
})
