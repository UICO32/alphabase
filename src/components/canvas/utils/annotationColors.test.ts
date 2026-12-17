import { expect, it } from 'vitest'
import { CARD_COLORS, type CardColor } from '../../../types/card'
import { getAnnotationColors, getCardStroke } from './cardStyles'

it.each([false, true])('keeps annotations readable on every stroke (dark mode %s)', dark => {
  for (const key of Object.keys(CARD_COLORS) as CardColor[]) {
    const { backgroundColor, color } = getAnnotationColors(key, dark)
    expect(backgroundColor).toBe(getCardStroke(key, dark))
    expect(backgroundColor).toMatch(/^#[a-f0-9]{6}$/i)
    const [r, g, b] = backgroundColor.slice(1).match(/../g)!.map(hex => {
      const v = parseInt(hex, 16) / 255
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
    })
    const light = .2126 * r + .7152 * g + .0722 * b
    const ratio = color === '#fff' ? 1.05 / (light + .05) : (light + .05) / .05
    expect(ratio, key).toBeGreaterThanOrEqual(4.5)
  }
})
