import { expect, test, type Page } from '@playwright/test'

async function enterWorkspaceShell(page: Page) {
  await page.goto('/')
  await page.waitForSelector('.react-flow', { timeout: 30000 })
  await page.locator('#splash').waitFor({ state: 'hidden', timeout: 15000 }).catch(() => undefined)
  const closePicker = page.getByRole('button', { name: '关闭工作区选择' })
  await closePicker.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
  if (await closePicker.isVisible().catch(() => false)) await closePicker.click()
}

test('260px card library fits its controls and compacts its sticky header', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 720 })
  await enterWorkspaceShell(page)

  const panel = page.locator('.workspace-integrated-panel.absolute.right-0')
  await expect(panel).toBeVisible()
  const libraryTab = panel.getByRole('tab', { name: '卡片库' })
  await libraryTab.click()

  const resizeHandle = panel.locator('.cursor-col-resize')
  const handleBox = await resizeHandle.boundingBox()
  const panelBox = await panel.boundingBox()
  expect(handleBox).not.toBeNull()
  expect(panelBox).not.toBeNull()
  const startX = handleBox!.x + handleBox!.width / 2
  await resizeHandle.dispatchEvent('pointerdown', {
    bubbles: true,
    clientX: startX,
    clientY: handleBox!.y + 40,
    pointerId: 1,
    pointerType: 'mouse',
  })
  await page.evaluate(({ clientX }) => {
    document.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true,
      clientX,
      pointerId: 1,
      pointerType: 'mouse',
    }))
    document.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true,
      pointerId: 1,
      pointerType: 'mouse',
    }))
  }, { clientX: startX + panelBox!.width - 260 })
  await expect.poll(async () => Math.round((await panel.boundingBox())!.width)).toBe(260)

  const header = panel.getByTestId('card-library-header')
  const track = panel.getByTestId('card-library-control-track')
  const filter = track.getByRole('button', { name: '筛选与排序' })
  const notes = header.getByRole('button', { name: '笔记', exact: true })
  const assets = header.getByRole('button', { name: '素材', exact: true })
  await expect(header.getByTestId('card-library-count')).toHaveCount(0)
  await expect(notes).toHaveAttribute('aria-pressed', 'true')
  await expect(assets).toHaveAttribute('aria-pressed', 'false')
  await assets.click()
  await expect(assets).toHaveAttribute('aria-pressed', 'true')
  await notes.click()
  await expect(notes).toHaveAttribute('aria-pressed', 'true')
  await expect(track.getByRole('group', { name: '卡片排列方式' })).toBeVisible()
  await expect(panel.getByRole('button', { name: /导入|写笔记|Flomo/ })).toHaveCount(0)
  await filter.click()
  const option = page.getByRole('button', { name: '创建时间', exact: true })
  // Playwright 的 click 会自动滚动溢出的工具栏，先检查真实鼠标落点。
  await expect.poll(() => option.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })).toBe(true)
  await option.click()
  await filter.click()
  await page.getByRole('button', { name: '最近修改', exact: true }).click()

  for (const area of [header, track]) {
    const horizontalOverflow = await area.evaluate(element => element.scrollWidth - element.clientWidth)
    expect(horizontalOverflow).toBeLessThanOrEqual(1)
  }

  const scrollRoot = panel.getByTestId('card-library-scroll-root')
  const search = panel.getByTestId('card-library-search')
  const types = header.getByRole('group', { name: '卡片类型' })
  const defaultTypes = (await types.boundingBox())!
  await expect(header).toHaveAttribute('data-compact', 'false')
  const defaultLayout = await Promise.all([header.getByRole('heading', { name: '卡片库' }), search]
    .map(async (element) => (await element.boundingBox())!))
  expect(defaultLayout[1].y).toBeGreaterThan(defaultLayout[0].y)

  await scrollRoot.evaluate((element) => {
    const spacer = document.createElement('div')
    spacer.style.height = '2000px'
    element.appendChild(spacer)
    element.scrollTop = 41
    element.dispatchEvent(new Event('scroll'))
  })
  await expect(header).toHaveAttribute('data-compact', 'true')

  // data-compact changes at the start of a 200ms layout transition. Wait for
  // the rendered geometry rather than sampling an arbitrary animation frame.
  await expect.poll(async () => {
    const compactCenters = await Promise.all([header.getByRole('heading', { name: '卡片库' }), search]
      .map(async (element) => {
        const box = (await element.boundingBox())!
        return box.y + box.height / 2
      }))
    return Math.max(...compactCenters) - Math.min(...compactCenters)
  }).toBeLessThanOrEqual(4)
  const foldedTypes = (await types.boundingBox())!
  expect(Math.abs(foldedTypes.y - defaultTypes.y)).toBeLessThanOrEqual(1)
  expect((await search.boundingBox())!.x).toBeGreaterThan(foldedTypes.x + foldedTypes.width)
  const searchTrigger = search.getByRole('button', { name: '展开搜索' })
  await expect(searchTrigger).toBeVisible()
  await expect(search.getByRole('textbox')).toBeHidden()
  await searchTrigger.click()
  await expect(search.getByRole('textbox')).toBeFocused()
  await header.getByRole('heading', { name: '卡片库' }).click()
  await expect(searchTrigger).toBeVisible()

  await scrollRoot.evaluate((element) => {
    element.scrollTop = 20
    element.dispatchEvent(new Event('scroll'))
  })
  await expect(header).toHaveAttribute('data-compact', 'true')

  await scrollRoot.evaluate((element) => {
    element.scrollTop = 8
    element.dispatchEvent(new Event('scroll'))
  })
  await expect(header).toHaveAttribute('data-compact', 'false')
})

test('卡片库按行加载，排序后重置滚动，标签取交集，多选中仍可点卡编辑', async ({ page }) => {
  await enterWorkspaceShell(page)
  await page.evaluate(async () => {
    const stores = '/src/stores/'
    const { useViewStore } = await import(stores + 'viewStore.ts')
    useViewStore.getState().setViewMode('cards')
  })
  await expect(page.getByTestId('card-library-scroll-root').first()).toBeVisible()
  await page.evaluate(async () => {
    const stores = '/src/stores/'
    const { useCardStore } = await import(stores + 'cardStore.ts')
    const cards = Object.fromEntries(Array.from({ length: 500 }, (_, i) => {
      const id = 'library-' + i
      return [id, {
        id, title: '笔记' + i, color: 'white',
        tags: ['主题' + (i % 100), ...([299, 399, 499, 398, 498].includes(i) ? ['交集'] : [])],
        createdAt: 1700000000000 + i, updatedAt: 1700000001000 - i,
        content: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: '正文' + i, styles: {} }] }]),
      }]
    }))
    useCardStore.setState({ cards, isLoaded: true })
  })
  const root = page.getByTestId('card-library-scroll-root').first()
  const items = root.locator('[data-on-canvas]')
  await expect(items.first()).toContainText('正文0')
  expect(await items.count()).toBeLessThan(40)
  const library = page.locator('main')
  const filter = library.getByTestId('card-library-control-track').getByRole('button', { name: '筛选与排序' })
  await library.getByRole('button', { name: '展开标签', exact: true }).click()
  await library.getByRole('button', { name: '收起标签', exact: true }).click()
  await root.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect(items.last()).toContainText('正文499')
  expect(await items.count()).toBeLessThan(40)
  await filter.click()
  await page.getByRole('button', { name: '创建时间', exact: true }).click()
  await expect(items.first()).toContainText('正文499')
  await library.getByRole('button', { name: '展开标签', exact: true }).click()
  const tags = library.locator('.library-tag-row')
  const theme = tags.getByRole('button', { name: '#主题99', exact: true })
  const intersection = tags.getByRole('button', { name: '#交集', exact: true })
  await theme.click()
  await expect(theme).toHaveAttribute('aria-pressed', 'true')
  await expect(items).toHaveCount(5)
  await intersection.click()
  await expect(theme).toHaveAttribute('aria-pressed', 'true')
  await expect(intersection).toHaveAttribute('aria-pressed', 'true')
  await expect(items).toHaveCount(3)
  await expect(root.getByRole('checkbox')).toHaveCount(0)
  await filter.click()
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await items.first().getByRole('checkbox').click()
  await items.nth(2).getByRole('checkbox').click({ modifiers: ['Shift'] })
  await expect(page.getByText('已选 3 张')).toBeVisible()
  await items.first().click()
  await expect(page.locator('[data-card-dialog-phase="editing"] .ProseMirror')).toContainText('正文499')
})
