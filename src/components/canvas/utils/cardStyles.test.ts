import { describe, it, expect } from 'vitest'
import { getCardFill, getCardStroke, getCardTextColor } from './cardStyles'
import { CARD_COLORS, type CardColor } from '../../../types/card'

describe('getCardFill', () => {
  const colors: CardColor[] = ['white', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'gray']

  it('每种颜色亮模式应返回 fillLight', () => {
    for (const color of colors) {
      expect(getCardFill(color, false)).toBe(CARD_COLORS[color].fillLight)
    }
  })

  it('每种颜色暗模式应返回 fillDark', () => {
    for (const color of colors) {
      expect(getCardFill(color, true)).toBe(CARD_COLORS[color].fillDark)
    }
  })

  it('undefined 应默认白色', () => {
    expect(getCardFill(undefined, false)).toBe(CARD_COLORS.white.fillLight)
    expect(getCardFill(undefined, true)).toBe(CARD_COLORS.white.fillDark)
  })
})

describe('getCardStroke', () => {
  it('每种颜色应返回对应 stroke', () => {
    const colors: CardColor[] = ['white', 'red', 'blue', 'gray']
    for (const color of colors) {
      expect(getCardStroke(color)).toBe(CARD_COLORS[color].stroke)
    }
  })

  it('暗模式仅默认白卡使用 strokeDark', () => {
    expect(getCardStroke('white', true)).toBe(CARD_COLORS.white.strokeDark)
    expect(getCardStroke(undefined, true)).toBe(CARD_COLORS.white.strokeDark)
  })

  it('暗模式彩色卡应沿用原 stroke', () => {
    const colors: CardColor[] = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'gray']
    for (const color of colors) {
      expect(getCardStroke(color, true)).toBe(CARD_COLORS[color].stroke)
    }
  })

  it('undefined 应默认白色 stroke', () => {
    expect(getCardStroke(undefined)).toBe(CARD_COLORS.white.stroke)
  })
})

describe('getCardTextColor', () => {
  it('亮模式应返回 textLight', () => {
    expect(getCardTextColor('red', false)).toBe(CARD_COLORS.red.textLight)
  })

  it('暗模式应返回 textDark', () => {
    expect(getCardTextColor('red', true)).toBe(CARD_COLORS.red.textDark)
  })

  it('undefined 应默认白色', () => {
    expect(getCardTextColor(undefined, false)).toBe(CARD_COLORS.white.textLight)
  })
})
