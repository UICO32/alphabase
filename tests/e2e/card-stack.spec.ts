import { expect, test, type Locator, type Page } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTempWorkspace, installTestWorkspaceFs } from './helpers/testWorkspace'

let workspace: string

const seedPrefix = 'annotation-strip'
const cardsOn = (page: Page) => page.locator('.react-flow__node-card')
const seedCard = (page: Page, index: number) => cardsOn(page).and(page.locator(`[data-id="${seedPrefix}-card-${index}"]`))

async function rectOf(locator: Locator) {
  const bounds = await locator.boundingBox()
  if (!bounds) throw new Error('Expected a visible canvas element')
  return bounds
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 16 })
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(40000)
  workspace = createTempWorkspace('alphabase-annotation-strip-')
  await installTestWorkspaceFs(page, workspace)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('.react-flow')).toBeVisible({ timeout: 30000 })
  const seed = await page.evaluate(prefix => (window as any).alphabaseAPI.canvas.seedPerformanceBoard({
    count: 4, columns: 2, width: 280, height: 200, spacingX: 440, spacingY: 360, prefix,
  }), seedPrefix)
  expect(seed.success, seed.error).toBe(true)
  await expect(cardsOn(page)).toHaveCount(4)
  await expect(cardsOn(page).first()).toBeVisible()
  await cardsOn(page).first().hover()
})

test('add, edit, reopen, and detach a top-left card annotation', async ({ page }) => {
  const cards = cardsOn(page)
  // 第二排在画板重载后仍有空间显示卡片上方的批注。
  const owner = seedCard(page, 3)
  const ownerId = await owner.getAttribute('data-id')
  const strip = owner.locator('[data-annotation-strip]')
  const input = page.locator('input[data-annotation-input]')
  const savedText = '有用但不多，稍后再看'

  await owner.click()
  await page.locator('button[title="添加批注"]').click()
  await expect(input).toBeFocused()
  await input.fill('有用但不多')
  await input.press('Enter')
  await expect(strip).toContainText('有用但不多')
  await expect(input).toHaveCount(0)
  await expect(cards).toHaveCount(4)

  await strip.dblclick()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('有用但不多')
  await input.fill(savedText)
  await input.press('Enter')
  await expect(strip).toContainText(savedText)

  await strip.dblclick()
  await expect(input).toHaveValue(savedText)
  await input.fill('放弃这次编辑')
  await input.press('Escape')
  await expect(strip).toContainText(savedText)
  await expect(strip).not.toContainText('放弃这次编辑')
  await expect(input).toHaveCount(0)

  const boards = join(workspace, 'boards')
  await expect.poll(() => readdirSync(boards).some(file => {
    if (!file.endsWith('.json') || file === '_manifest.json') return false
    const board = JSON.parse(readFileSync(join(boards, file), 'utf8')) as {
      nodes?: Array<{ id: string; data?: { annotationText?: string } }>
    }
    return board.nodes?.some(node => node.id === ownerId && node.data?.annotationText === savedText)
  }), { timeout: 10000 }).toBe(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(strip).toContainText(savedText)
  await expect(cards).toHaveCount(4)

  await strip.hover()
  const annotation = await rectOf(strip)
  const source = await rectOf(owner)
  expect(Math.abs(annotation.x - source.x)).toBeLessThan(2)
  expect(annotation.y + annotation.height).toBeLessThan(source.y)
  await page.screenshot({ path: test.info().outputPath('annotation.png'), clip: {
    x: source.x - 12, y: annotation.y - 8, width: source.width + 24, height: source.height + source.y - annotation.y + 20,
  } })
  const stripCenter = { x: annotation.x + annotation.width / 2, y: annotation.y + annotation.height / 2 }
  const gap = { x: stripCenter.x + source.width, y: stripCenter.y }
  await drag(page, stripCenter, { x: stripCenter.x, y: source.y + source.height / 2 })
  await expect(strip).toContainText(savedText)
  await expect(cards).toHaveCount(4)
  await drag(page, stripCenter, gap)
  await expect(strip).toHaveCount(0)
  await expect(cards).toHaveCount(5)
  await expect(cards.filter({ hasText: savedText })).toHaveCount(1)

  await page.keyboard.press('Control+z')
  await expect(strip).toContainText(savedText)
  await expect(cards).toHaveCount(4)
})

test('extract a short selection without modifying the original card', async ({ page }) => {
  const card = seedCard(page, 3)
  await card.getByText('Perf card 4', { exact: true }).first().click()
  const text = card.locator('.ProseMirror').getByText('Perf card 4', { exact: true }).first()
  const range = await text.evaluate(element => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const rect = range.getBoundingClientRect()
    return { x: rect.left, y: rect.top + rect.height / 2, right: rect.right }
  })
  await drag(page, { x: range.x + 1, y: range.y }, { x: range.right - 1, y: range.y })
  await page.getByRole('button', { name: '提为批注' }).click()
  const input = card.locator('[data-annotation-input]')
  await expect(input).toHaveValue('Perf card 4')
  await input.fill('我的提炼')
  await input.press('Enter')
  await expect(card.locator('[data-annotation-strip]')).toHaveText('我的提炼')
  await expect(card.getByText('Perf card 4', { exact: true }).first()).toBeVisible()
})

test('group selected cards, move together and undo dissolution', async ({ page }) => {
  const a = seedCard(page, 2)
  const b = seedCard(page, 3)
  await a.click()
  await b.click({ modifiers: ['Control'] })
  await page.getByRole('button', { name: '并列', exact: true }).click()
  const handle = page.getByRole('button', { name: '移动整组' })
  await expect(handle).toBeVisible()
  const first = await rectOf(a)
  const second = await rectOf(b)
  expect(second.x).toBeGreaterThan(first.x + first.width)
  expect(Math.abs(first.y + first.height - second.y - second.height)).toBeLessThan(1)
  const grip = await rectOf(handle)
  await drag(page, { x: grip.x + 8, y: grip.y + 8 }, { x: grip.x + 88, y: grip.y + 8 })
  await expect.poll(async () => (await rectOf(a)).x - first.x).toBeCloseTo(80, 0)
  expect((await rectOf(b)).x - second.x).toBeCloseTo(80, 0)
  await page.getByRole('button', { name: '解组', exact: true }).click()
  await expect(handle).toHaveCount(0)
  await page.keyboard.press('Control+z')
  // 画布撤销会清除选中态，重新选择成员验证关系已恢复。
  await b.click()
  await expect(handle).toBeVisible()
})

test('persist a folded row, preview it, expand and undo', async ({ page }) => {
  // 给并列组和两侧面板留出足够空间，重载前后保持同一画布尺寸。
  await page.setViewportSize({ width: 1600, height: 720 })
  const owner = seedCard(page, 3)
  const other = seedCard(page, 1)
  const dest = await rectOf(owner)
  const src = await rectOf(other)
  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2)
  await page.mouse.down()
  await page.mouse.move(dest.x + dest.width - 3, dest.y + dest.height / 2, { steps: 16 })
  await expect(owner).toHaveAttribute('data-row-ready', 'true')
  await page.mouse.up()
  const tools = page.getByRole('group', { name: '并列组工具' })
  await expect(tools).toBeVisible()
  await expect.poll(async () => (await rectOf(other)).x).toBeGreaterThan(dest.x + dest.width)
  await tools.getByText('整组批注').click()
  const input = page.getByLabel('组批注', { exact: true })
  await input.fill('需要验证')
  await input.press('Enter')
  await tools.getByText('收起').click()
  const count = owner.locator('.row-face-count')
  await expect(count).toBeVisible()
  await expect(other).toBeHidden()
  await expect.poll(() => readdirSync(join(workspace, 'boards')).some(file => {
    if (!file.endsWith('.json') || file === '_manifest.json') return false
    const data = JSON.parse(readFileSync(join(workspace, 'boards', file), 'utf8'))
    return data.nodes?.filter((node: NodeWithRow) =>
      node.data.row?.collapsed && node.data.row.annotation === '需要验证').length === 2
  }), { timeout: 10000 }).toBe(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(owner.locator('.row-face-annotation')).toContainText('需要验证')
  await count.hover()
  await expect(page.locator('.row-face-preview article')).toHaveCount(2)
  await count.click()
  await expect(other).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(count).toBeVisible()
  await expect(other).toBeHidden()
  await count.click()
  const label = owner.locator('.row-face-annotation button')
  const bounds = await rectOf(label)
  await drag(page, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    { x: bounds.x, y: bounds.y - 150 })
  await expect(label).toHaveCount(0)
  await expect(cardsOn(page).filter({ hasText: '需要验证' })).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(label).toHaveText('需要验证')
  await owner.click()
  await tools.getByLabel('向右排序').click()
  await expect(other.locator('.row-face-annotation')).toContainText('需要验证')
  await tools.getByText('移出').click()
  await expect(tools).toHaveCount(0)
  await expect(other.locator('[data-annotation-strip]')).toContainText('需要验证')
})

type NodeWithRow = { data: { row?: { collapsed: boolean; annotation?: string } } }

test('ordinary cards can overlap without forming a stack', async ({ page }) => {
  const cards = cardsOn(page)
  const source = seedCard(page, 1)
  const target = seedCard(page, 3)
  const start = await rectOf(source)
  const end = await rectOf(target)
  await drag(page, { x: start.x + start.width * .45, y: start.y + start.height * .45 }, {
    x: end.x + end.width * .45, y: end.y + end.height * .45,
  })

  await expect.poll(async () => {
    const moved = await rectOf(source)
    const dx = Math.max(0, end.width - Math.abs(moved.x - end.x))
    const dy = Math.max(0, end.height - Math.abs(moved.y - end.y))
    return dx * dy / (end.width * end.height)
  }).toBeGreaterThan(.7)
  await expect(cards).toHaveCount(4)
  await expect(page.locator('[data-stack-index], [data-annotation-strip]')).toHaveCount(0)
})
