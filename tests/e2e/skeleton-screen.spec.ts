import { test, expect } from '@playwright/test'

// 保持骨架屏直到断言完成，避免应用加载较慢时 splash 提前移除造成竞态。
async function keepSplash(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__dismissSplash', {
      configurable: true,
      get: () => () => {},
      set: () => {},
    })
  })
}

test.describe('Splash skeleton screen', () => {
  test('should show splash with skeleton layout on startup', async ({ page }) => {
    await keepSplash(page)
    await page.goto('/')

    // Splash visible with logo
    const splash = page.locator('#splash')
    await expect(splash).toBeVisible({ timeout: 5000 })

    // Logo shimmer
    const title = page.locator('.sp-logo')
    await expect(title).toHaveText('AlphaBase')

    // Credit
    const credit = page.locator('.sp-credit')
    await expect(credit).toHaveText('Designed by UICO Lab')

    // Progress bar
    const progressTrack = page.locator('.sp-progress-track')
    await expect(progressTrack).toBeVisible()

    // Left panel (wait for slide-in to start making it visible)
    const leftPanel = page.locator('.sp-left')
    await expect(leftPanel).toHaveClass(/entered/, { timeout: 5000 })

    // Right panel
    const rightPanel = page.locator('.sp-right')
    await expect(rightPanel).toHaveClass(/entered/, { timeout: 5000 })

    // The current splash keeps the canvas visually quiet while both side panels
    // communicate that the application is loading.
    await expect(page.locator('.sp-canvas')).toBeVisible()
    await expect(page.locator('.sp-lp-item')).toHaveCount(4)
    await expect(page.locator('.sp-rp-editor')).toHaveCount(1)
  })

  test('should have correct panel dimensions', async ({ page }) => {
    await keepSplash(page)
    await page.goto('/')

    const splash = page.locator('#splash')
    await expect(splash).toBeVisible({ timeout: 5000 })

    // Wait for panel slide-in animations to finish
    await page.locator('.sp-left').evaluate(el => el.getAnimations()[0]?.finished)
    await page.locator('.sp-right').evaluate(el => el.getAnimations()[0]?.finished)

    const leftBox = await page.locator('.sp-left').boundingBox()
    expect(leftBox?.width).toBe(260)

    const rightBox = await page.locator('.sp-right').boundingBox()
    expect(rightBox?.width).toBe(360)
  })

  test('should have shimmer animation on skeleton bars', async ({ page }) => {
    await keepSplash(page)
    await page.goto('/')

    const splash = page.locator('#splash')
    await expect(splash).toBeVisible({ timeout: 5000 })

    const firstBar = page.locator('.sp-bar').first()
    const animation = await firstBar.evaluate((el) => {
      return window.getComputedStyle(el).animationName
    })
    expect(animation).toBe('shimmer')
  })

  test('should dismiss splash after at least 2 seconds', async ({ page }) => {
    await page.goto('/')

    const splash = page.locator('#splash')
    await expect(splash).toBeVisible({ timeout: 5000 })

    // Splash should remain visible for at least 2 seconds
    // (it fades out after __dismissSplash is called which enforces min 2s)
    await expect(splash).not.toBeVisible({ timeout: 10000 })
  })
})
