import { describe, expect, it } from 'vitest'
import {
  getClipId, getVideoEmbedUrl, inferContentKind, isVideoUrl, normalizeClipId,
} from './clipCards'

describe('clipCards helpers', () => {
  it('recognizes video hosts by exact or subdomain match', () => {
    expect(isVideoUrl('https://www.bilibili.com/video/BV1xx')).toBe(true)
    expect(isVideoUrl('https://b23.tv/abc')).toBe(true)
    expect(isVideoUrl('https://youtu.be/abc')).toBe(true)
    expect(isVideoUrl('https://notyoutube.com/watch')).toBe(false)
    expect(isVideoUrl('not a url')).toBe(false)
  })

  it('normalizes clip ids without hash or trailing slash', () => {
    expect(normalizeClipId('https://example.com/post/#top')).toBe('https://example.com/post')
    expect(normalizeClipId('https://example.com/post/?a=1')).toBe('https://example.com/post?a=1')
    expect(normalizeClipId('https://example.com/post')).toBe('https://example.com/post')
  })

  it('infers content kind for new and legacy cards', () => {
    expect(inferContentKind({ sourceUrl: 'https://example.com/a' })).toBe('article')
    expect(inferContentKind({ sourceUrl: 'https://example.com/a', viewMode: 'web' })).toBe('web')
    expect(inferContentKind({ sourceUrl: 'https://youtu.be/x', viewMode: 'editor' })).toBe('video')
    expect(inferContentKind({ sourceUrl: 'https://example.com/a', contentKind: 'web', viewMode: 'editor' })).toBe('web')
    expect(inferContentKind({})).toBeNull()
  })

  it('uses explicit clipId before deriving it from the source url', () => {
    expect(getClipId({ clipId: 'clip-1', sourceUrl: 'https://example.com/a' })).toBe('clip-1')
    expect(getClipId({ sourceUrl: 'https://example.com/a/' })).toBe('https://example.com/a')
    expect(getClipId({})).toBeNull()
  })

  it('builds embeddable player urls with autoplay off', () => {
    expect(getVideoEmbedUrl('https://www.bilibili.com/video/BV1ab411c7mD'))
      .toContain('player.bilibili.com/player.html?bvid=BV1ab411c7mD&autoplay=0')
    expect(getVideoEmbedUrl('https://www.youtube.com/watch?v=abc123'))
      .toBe('https://www.youtube.com/embed/abc123?autoplay=0&rel=0')
    expect(getVideoEmbedUrl('https://youtu.be/xyz')).toBe('https://www.youtube.com/embed/xyz?autoplay=0&rel=0')
    expect(getVideoEmbedUrl('https://example.com/page')).toBe('https://example.com/page')
  })
})
