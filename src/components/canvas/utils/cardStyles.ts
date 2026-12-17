import { CARD_COLORS, type CardColor } from '../../../types/card'

export function getCardFill(color: CardColor | undefined, isDarkMode: boolean): string {
  const c = CARD_COLORS[color ?? 'white'] ?? CARD_COLORS.white
  return isDarkMode ? c.fillDark : c.fillLight
}

export function getCardStroke(color: CardColor | undefined, isDarkMode = false): string {
  const c = CARD_COLORS[color ?? 'white'] ?? CARD_COLORS.white
  return isDarkMode ? (c.strokeDark ?? c.stroke) : c.stroke
}

export function getAnnotationColors(color: CardColor | undefined, darkMode: boolean) {
  const backgroundColor = getCardStroke(color, darkMode)
  // 将六位描边色转成相对亮度，再选黑白中对比度更高的一种。
  const channel = (offset: number) => {
    const s = parseInt(backgroundColor.slice(offset, offset + 2), 16) / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  const blackContrast = (luminance + 0.05) / 0.05
  const whiteContrast = 1.05 / (luminance + 0.05)
  return { backgroundColor, color: blackContrast >= whiteContrast ? '#000' : '#fff' }
}

export function getCardTextColor(color: CardColor | undefined, isDarkMode: boolean): string {
  const c = CARD_COLORS[color ?? 'white'] ?? CARD_COLORS.white
  return isDarkMode ? c.textDark : c.textLight
}

export function getCardMutedTextColor(color: CardColor | undefined, isDarkMode: boolean): string {
  const c = CARD_COLORS[color ?? 'white'] ?? CARD_COLORS.white
  return isDarkMode ? c.mutedDark : c.mutedLight
}
