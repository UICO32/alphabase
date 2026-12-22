import { expect, test, type Page } from '@playwright/test'

async function enterWorkspaceShell(page: Page) {
  await page.goto('/')
  await page.waitForSelector('.react-flow', { timeout: 30000 })
  await page.locator('#splash').waitFor({ state: 'hidden', timeout: 15000 }).catch(() => undefined)
  const closePicker = page.getByRole('button', { name: '关闭工作区选择' })
  await closePicker.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
  if (await closePicker.isVisible().catch(() => false)) {
    await closePicker.click()
    await expect(page.locator('.ui-dialog-overlay')).toHaveCount(0)
  }
}

test('clip creates a web card, switches shape, embeds and converts the same card to an article', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as any).electronAPI = {
      clipper: {
        meta: async (url: string) => ({
          title: '测试网页标题',
          excerpt: '网页首行内容',
          siteName: 'example.com',
          contentKind: 'web',
          coverImage: '',
          favicon: '',
        }),
        clip: async (url: string) => ({
          title: '测试网页标题',
          html: '<h1>正文标题</h1><p>正文内容</p>',
          markdown: '',
          sourceUrl: url,
          sourceName: 'example.com',
          images: [],
        }),
      },
    }
  })
  await enterWorkspaceShell(page)

  await page.getByRole('button', { name: '剪藏网页' }).click()
  await page.getByPlaceholder('粘贴网页链接...').fill('https://example.com/article')
  await page.keyboard.press('Enter')

  const webCard = page.locator('.clip-card-face').first()
  await expect(webCard).toBeVisible()
  await expect(webCard).toContainText('测试网页标题')
  await expect(webCard).toContainText('网页首行内容')

  await page.getByRole('button', { name: '收起右侧面板' }).click()
  await page.getByRole('button', { name: '适应视图' }).click()
  const node = page.locator('.react-flow__node').filter({ hasText: '测试网页标题' }).first()
  await node.hover()
  await node.locator('button[title="更多操作"]').click()
  await page.getByText('卡片形态', { exact: true }).hover()
  await page.getByRole('menuitem', { name: '长条' }).click()

  const wideBox = await webCard.boundingBox()
  expect(wideBox).not.toBeNull()
  expect(wideBox!.width / wideBox!.height).toBeGreaterThan(2)

  await page.getByRole('button', { name: '适应视图' }).click()
  await node.hover()
  await node.locator('button[title="更多操作"]').click()
  await page.getByRole('menuitem', { name: '嵌入网页' }).click()
  await expect(page.locator('webview')).toHaveCount(1)

  await page.getByRole('button', { name: '转为文章' }).last().click()
  await expect(page.locator('.react-flow__node')).toHaveCount(1)
  await expect(page.getByText('正文内容').first()).toBeVisible()
  await expect(page.locator('webview')).toHaveCount(0)

  const panel = page.locator('[data-right-panel-content]')
  await expect(panel.locator('.ProseMirror')).toBeEditable()
  await panel.getByRole('button', { name: '查看原网页' }).click()
  await expect(panel.locator('webview')).toHaveCount(1)
  await panel.getByRole('button', { name: '返回正文' }).click()
  await expect(panel.locator('webview')).toHaveCount(0)
  await expect(panel.locator('.ProseMirror')).toBeEditable()
  await expect(panel.getByText('正文内容').first()).toBeVisible()
  await expect.poll(async () => {
    return panel.locator('.bn-block-outer').first().evaluate(
      (el) => Number.parseFloat(getComputedStyle(el).lineHeight),
    )
  }).toBeCloseTo(22.4, 1)
})

test('converted article card grows to fit content instead of clipping it', async ({ page }) => {
  const paragraphs = Array.from(
    { length: 24 },
    (_, index) => `<p>第 ${index + 1} 段正文内容，用于验证文章卡片会随内容自动增高，避免标题和正文被裁切。</p>`,
  ).join('')
  await page.addInitScript((html: string) => {
    ;(window as any).electronAPI = {
      clipper: {
        meta: async () => ({
          title: '长文章标题',
          excerpt: '文章首行内容',
          siteName: 'example.com',
          contentKind: 'web',
        }),
        clip: async (url: string) => ({
          title: '长文章标题',
          html,
          markdown: '',
          sourceUrl: url,
          sourceName: 'example.com',
          images: [],
        }),
      },
    }
  }, paragraphs)
  await enterWorkspaceShell(page)

  await page.getByRole('button', { name: '剪藏网页' }).click()
  await page.getByPlaceholder('粘贴网页链接...').fill('https://example.com/long')
  await page.keyboard.press('Enter')

  const face = page.locator('.clip-card-face').first()
  await expect(face).toContainText('长文章标题')
  await face.click()
  const panel = page.locator('[data-right-panel-content]')
  await panel.getByRole('button', { name: '转为文章' }).click()
  await expect(panel.getByText('第 24 段正文内容').first()).toBeVisible()

  await expect.poll(async () => {
    return page.locator('.card-node-default').first().evaluate((el) => Number.parseInt((el as HTMLElement).style.height, 10))
  }).toBeGreaterThan(400)
  const clipped = await page.locator('.card-body-text').first().evaluate(
    (el) => el.scrollHeight > el.clientHeight + 2,
  )
  expect(clipped).toBe(false)
})

test('web card clamps title to one line and excerpt to one line without vertical clipping or resize', async ({ page }) => {
  const title = '一个很长的网页标题，用来验证两行截断与省略号展示是否稳定，不会把卡片底部裁掉'
  const excerpt = '这是一段很长的网页首行内容，用来验证正文只展示一行并在超宽时显示省略号，同时卡片底部不能出现内容被裁切的问题。'
  await page.addInitScript(({ title, excerpt }) => {
    ;(window as any).electronAPI = {
      clipper: {
        meta: async () => ({
          title,
          excerpt,
          siteName: 'example.com',
          contentKind: 'web',
        }),
        clip: async (url: string) => ({
          title,
          html: `<p>${excerpt}</p>`,
          markdown: '',
          sourceUrl: url,
          sourceName: 'example.com',
          images: [],
        }),
      },
    }
  }, { title, excerpt })
  await enterWorkspaceShell(page)

  await page.getByRole('button', { name: '剪藏网页' }).click()
  await page.getByPlaceholder('粘贴网页链接...').fill('https://example.com/long-title')
  await page.keyboard.press('Enter')

  const face = page.locator('.clip-card-face').first()
  await expect(face).toContainText(title.slice(0, 8))
  await expect.poll(async () =>
    page.locator('.card-node-default').first().evaluate((el) => (el as HTMLElement).style.width),
  ).toBe('200px')
  const titleEl = face.locator(`[title="${title}"]`).first()
  const excerptEl = face.locator(`[title="${excerpt}"]`).first()
  await expect(titleEl).toHaveCSS('-webkit-line-clamp', '1')
  await expect(excerptEl).toHaveCSS('-webkit-line-clamp', '1')
  expect(await face.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)

  await face.hover()
  await expect(page.locator('.react-flow__resize-control.line.top')).toBeHidden()
  await expect(page.locator('.react-flow__resize-control.line.bottom')).toBeHidden()
  await expect(page.locator('.react-flow__resize-control.line.left')).toBeVisible()
})

test('collapsed web card shows a small square cover thumbnail on the left', async ({ page }) => {
  const cover = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22100%22 height=%22100%22%3E%3Crect width=%22100%22 height=%22100%22 fill=%22%236b8cae%22/%3E%3C/svg%3E'
  await page.addInitScript((coverImage: string) => {
    ;(window as any).electronAPI = {
      clipper: {
        meta: async () => ({
          title: '折叠态网页卡片',
          excerpt: '折叠后仍展示摘要',
          siteName: 'example.com',
          contentKind: 'web',
          coverImage,
        }),
        clip: async () => null,
      },
    }
  }, cover)
  await enterWorkspaceShell(page)

  await page.getByRole('button', { name: '剪藏网页' }).click()
  await page.getByPlaceholder('粘贴网页链接...').fill('https://example.com/collapsed')
  await page.keyboard.press('Enter')
  const face = page.locator('.clip-card-face').first()
  await expect(face).toContainText('折叠态网页卡片')
  await page.locator('.card-node-default').first().hover()
  await page.getByRole('button', { name: '折叠/展开' }).click()

  const thumbnail = page.getByTestId('collapsed-card-thumbnail')
  await expect(thumbnail).toBeVisible()
  await expect(thumbnail.locator('img')).toHaveAttribute('src', cover)
  const box = await thumbnail.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.width).toBeCloseTo(box!.height, 0)
})

test('board icon can be changed from the board menu', async ({ page }) => {
  await enterWorkspaceShell(page)

  await page.getByRole('button', { name: '新建画板' }).click()
  const nameInput = page.getByPlaceholder('输入画板名称...')
  await nameInput.fill('图标测试')
  await nameInput.press('Enter')

  const row = page.locator('.hepta-list-item').filter({ hasText: '图标测试' })
  await expect(row).toBeVisible()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '更换图标' }).last().click()

  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('更换画板图标')).toBeVisible()
  await dialog.getByRole('button', { name: '书籍' }).click()
  await expect(row.locator('svg.lucide-book-open')).toBeVisible()
})
