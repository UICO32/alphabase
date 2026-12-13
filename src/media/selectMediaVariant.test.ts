import { describe, expect, it } from 'vitest'
import { selectMediaVariant } from './selectMediaVariant'

const variants = [
  { width: 2048, url: 'w2048' },
  { width: 512, url: 'w512' },
  { width: 1024, url: 'w1024' },
]

describe('selectMediaVariant', () => {
  it('chooses the smallest source that covers the screen target', () => {
    expect(selectMediaVariant('original', variants, 480)).toBe('w512')
    expect(selectMediaVariant('original', variants, 900)).toBe('w1024')
    expect(selectMediaVariant('original', variants, 1600)).toBe('w2048')
  })

  it('uses the original above the largest tier or without variants', () => {
    expect(selectMediaVariant('original', variants, 3000)).toBe('original')
    expect(selectMediaVariant('original', [], 300)).toBe('original')
  })

  it('keeps the current tier inside the hysteresis band', () => {
    // 当前 w1024：目标宽度在 614–1024 之间保持不动
    expect(selectMediaVariant('original', variants, 900, 'w1024')).toBe('w1024')
    expect(selectMediaVariant('original', variants, 700, 'w1024')).toBe('w1024')
    expect(selectMediaVariant('original', variants, 1024, 'w1024')).toBe('w1024')
  })

  it('upgrades only after passing the current tier width', () => {
    expect(selectMediaVariant('original', variants, 1100, 'w1024')).toBe('w2048')
    expect(selectMediaVariant('original', variants, 2048, 'w1024')).toBe('w2048')
  })

  it('downgrades only after falling below 60% of the current tier', () => {
    // 1024 × 0.6 = 614.4，低于它才重新按覆盖宽度选
    expect(selectMediaVariant('original', variants, 500, 'w1024')).toBe('w512')
    expect(selectMediaVariant('original', variants, 615, 'w1024')).toBe('w1024')
  })

  it('ignores a current url that is no longer a variant', () => {
    expect(selectMediaVariant('original', variants, 900, 'original')).toBe('w1024')
    expect(selectMediaVariant('original', variants, 900, 'w999')).toBe('w1024')
  })
})
