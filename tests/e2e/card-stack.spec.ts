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

test('add, edit, reopen, and detach a bottom card annotation', async ({ page }) => {
  const cards = cardsOn(page)
  const owner = seedCard(page, 1)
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
  expect(Math.abs(annotation.x + annotation.width / 2 - source.x - source.width / 2)).toBeLessThan(2)
  expect(annotation.y).toBeLessThan(source.y + source.height)
  expect(annotation.y + annotation.height).toBeGreaterThan(source.y + source.height)
  await page.screenshot({ path: test.info().outputPath('annotation.png'), clip: {
    x: source.x - 12, y: source.y - 12, width: source.width + 24, height: source.height + 70,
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
