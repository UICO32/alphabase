// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  CONTENT_FONT_OPTIONS,
  SYSTEM_CONTENT_FONT_FAMILY,
  applyContentFont,
  getVisibleContentFontOptions,
  normalizeContentFontId,
  resolveContentFontFamily,
} from './contentFonts'

afterEach(() => {
  document.documentElement.style.removeProperty('--content-font-family')
})

describe('content font registry', () => {
  it('hides platform-specific fonts on other platforms', () => {
    const shared = ['alibaba-puhuiti-3', 'noto-sans-sc']
    expect(getVisibleContentFontOptions('win').map(option => option.id)).toEqual(['system', 'microsoft-yahei', ...shared])
    expect(getVisibleContentFontOptions('mac').map(option => option.id)).toEqual(['system', 'pingfang', ...shared])
    expect(getVisibleContentFontOptions('linux').map(option => option.id)).toEqual(['system', ...shared])
  })

  it('falls back to the system stack for unavailable or unknown ids', () => {
    expect(normalizeContentFontId('pingfang', 'win')).toBe('system')
    expect(normalizeContentFontId('microsoft-yahei', 'mac')).toBe('system')
    expect(normalizeContentFontId('missing-font', 'mac')).toBe('system')
    expect(resolveContentFontFamily('pingfang', 'win')).toBe(SYSTEM_CONTENT_FONT_FAMILY)
    expect(resolveContentFontFamily('microsoft-yahei', 'win')).toContain('Microsoft YaHei UI')
    expect(resolveContentFontFamily('pingfang', 'mac')).toContain('PingFang SC')
  })

  it('writes the resolved stack to the shared CSS variable', () => {
    const family = applyContentFont('microsoft-yahei', 'win')
    expect(document.documentElement.style.getPropertyValue('--content-font-family')).toBe(family)
    expect(family).toContain('Microsoft YaHei')

    applyContentFont('pingfang', 'win')
    expect(document.documentElement.style.getPropertyValue('--content-font-family')).toBe(SYSTEM_CONTENT_FONT_FAMILY)
  })

  it('exposes a data-driven list for adding future fonts', () => {
    expect(CONTENT_FONT_OPTIONS.every(option => option.id && option.label && option.fontFamily)).toBe(true)
  })
})
