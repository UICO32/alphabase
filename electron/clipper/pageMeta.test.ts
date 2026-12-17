import { describe, expect, it } from 'vitest'
import { extractPageMeta } from './pageMeta'

describe('extractPageMeta', () => {
  it('prefers Open Graph metadata and resolves relative urls', () => {
    const meta = extractPageMeta('https://example.com/posts/1', `
      <html><head>
        <title>Fallback title</title>
        <meta property="og:title" content="OG Title" />
        <meta property="og:description" content="  first   line  " />
        <meta property="og:image" content="/cover.jpg" />
        <meta property="og:site_name" content="Example" />
        <link rel="icon" href="/favicon.ico" />
      </head><body><p>Body text</p></body></html>
    `)
    expect(meta).toMatchObject({
      title: 'OG Title',
      excerpt: 'first line',
      coverImage: 'https://example.com/cover.jpg',
      siteName: 'Example',
      favicon: 'https://example.com/favicon.ico',
      contentKind: 'web',
    })
  })

  it('falls back to title and first paragraph', () => {
    const meta = extractPageMeta('https://example.com/posts/1', `
      <html><head><title>Page title</title></head><body><p>First paragraph</p></body></html>
    `)
    expect(meta.title).toBe('Page title')
    expect(meta.excerpt).toBe('First paragraph')
    expect(meta.siteName).toBe('example.com')
  })

  it('marks video pages and formats duration', () => {
    const meta = extractPageMeta('https://example.com/watch', `
      <html><head>
        <meta property="og:type" content="video.other" />
        <meta property="og:title" content="Clip" />
        <meta property="og:video:duration" content="125" />
      </head></html>
    `)
    expect(meta.contentKind).toBe('video')
    expect(meta.duration).toBe('2:05')
  })
})
