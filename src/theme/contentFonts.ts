export type ContentFontPlatform = 'mac' | 'win' | 'linux'

export interface ContentFontOption {
  id: string
  label: string
  fontFamily: string
  /** 仅在这些平台展示；省略表示全平台。新增字体只需在此登记。 */
  platforms?: readonly ContentFontPlatform[]
}

export const SYSTEM_CONTENT_FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif'

export const CONTENT_FONT_OPTIONS: readonly ContentFontOption[] = [
  { id: 'system', label: '系统默认', fontFamily: SYSTEM_CONTENT_FONT_FAMILY },
  {
    id: 'pingfang',
    label: '苹方',
    fontFamily: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif',
    platforms: ['mac'],
  },
  {
    id: 'microsoft-yahei',
    label: '微软雅黑',
    fontFamily: '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif',
    platforms: ['win'],
  },
  {
    id: 'alibaba-puhuiti-3',
    label: '阿里巴巴普惠体 3.0',
    fontFamily: `"Alibaba PuHuiTi 3.0", "阿里巴巴普惠体 3.0", "Alibaba PuHuiTi 3.0 55 Regular", ${SYSTEM_CONTENT_FONT_FAMILY}`,
  },
  {
    id: 'noto-sans-sc',
    label: 'Noto Sans SC',
    fontFamily: `"Noto Sans SC", ${SYSTEM_CONTENT_FONT_FAMILY}`,
  },
]

export const DEFAULT_CONTENT_FONT_ID = 'system'

export function detectContentFontPlatform(): ContentFontPlatform {
  if (typeof navigator !== 'undefined') {
    const platform = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
    if (platform.includes('mac')) return 'mac'
    if (platform.includes('win')) return 'win'
  }
  return 'linux'
}

function isOptionAvailable(option: ContentFontOption, platform: ContentFontPlatform): boolean {
  return !option.platforms || option.platforms.includes(platform)
}

export function getVisibleContentFontOptions(
  platform: ContentFontPlatform = detectContentFontPlatform(),
): ContentFontOption[] {
  return CONTENT_FONT_OPTIONS.filter(option => isOptionAvailable(option, platform))
}

export function normalizeContentFontId(
  id: string | null | undefined,
  platform: ContentFontPlatform = detectContentFontPlatform(),
): string {
  const option = CONTENT_FONT_OPTIONS.find(item => item.id === id)
  return option && isOptionAvailable(option, platform) ? option.id : DEFAULT_CONTENT_FONT_ID
}

export function resolveContentFontFamily(
  id: string | null | undefined,
  platform: ContentFontPlatform = detectContentFontPlatform(),
): string {
  const option = CONTENT_FONT_OPTIONS.find(item => item.id === normalizeContentFontId(id, platform))
  return option?.fontFamily ?? SYSTEM_CONTENT_FONT_FAMILY
}

/**
 * 把字体设置写到根元素变量上，卡片编辑态、预览态、弹窗与回退渲染共用。
 * 平台不可用的字体（例如 Windows 上残留的苹方设置）回退到系统字体栈。
 */
export function applyContentFont(
  id: string | null | undefined,
  platform: ContentFontPlatform = detectContentFontPlatform(),
): string {
  const family = resolveContentFontFamily(id, platform)
  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--content-font-family', family)
  }
  return family
}
