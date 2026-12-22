import { expect, test, type Locator } from '@playwright/test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTempWorkspace, installTestWorkspaceFs } from './helpers/testWorkspace'

let dir: string
const initialText = '第一行文字\n第二行'
const content = (text: string) => JSON.stringify(text.split('\n').map(value => ({
  type: 'paragraph', content: [{ type: 'text', text: value, styles: {} }],
})))

test.beforeEach(async ({ page }) => {
  dir = createTempWorkspace('abase-annotation-')
  mkdirSync(join(dir, 'boards'))
  mkdirSync(join(dir, 'cards'))
  const write = (file: string, data: unknown) => writeFileSync(join(dir, file + '.json'), JSON.stringify(data))
  write('boards/_manifest', { boards: [{ id: 'board', name: 'Test', createdAt: Date.now(), updatedAt: Date.now() }] })
  write('boards/board', {
    version: 2, viewport: { x: 0, y: 0, zoom: 1 }, edges: [],
    nodes: [
      { id: 'note', type: 'text', position: { x: 340, y: 180 },
        data: { content: content(initialText), width: 280, height: 180, fontSize: 'md', color: 'white' } },
      { id: 'other', type: 'card', position: { x: 740, y: 180 }, width: 260, height: 180,
        data: { cardId: 'other', color: 'white', width: 260, height: 180 } },
    ],
  })
  write('cards/other', { id: 'other', title: '', color: 'white', createdAt: Date.now(), content: content('相邻卡片') })
  await installTestWorkspaceFs(page, dir)
  await page.goto('/')
  await expect(page.locator('.annotation-textarea')).toHaveValue(initialText)
})

test.afterEach(async ({ page }) => {
  await page.close()
  rmSync(dir, { recursive: true, force: true })
})

async function box(element: Locator) {
  const rect = await element.boundingBox()
  if (!rect) throw new Error('元素不可见')
  return rect
}

test('隐藏新建入口，已有文本注释仍可编辑，退出后恢复操作条', async ({ page }) => {
  await expect(page.getByRole('button', { name: '文本注释工具' })).toHaveCount(0)
  await page.locator('.annotation-textarea').click()
  const editing = page.locator('.text-anno-node--editing')
  const area = editing.locator('textarea')
  await expect(area).toBeFocused()
  await area.fill('k')
  await expect(area).toHaveValue('k')
  await expect(area).toHaveCSS('caret-color', await area.evaluate(el => getComputedStyle(el).color))
  await expect(editing).toHaveCSS('outline-style', 'none')
  await expect(editing).toHaveCSS('box-shadow', 'none')
  await expect(editing.getByTitle('删除注释')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTitle('删除注释')).toBeVisible()
  await expect(page.locator('.text-anno-node--editing')).toHaveCount(0)
})

test('正文按下可立即移动，单击编辑后点空白不残留选框', async ({ page }) => {
  const note = page.locator('.text-anno-node')
  const area = note.locator('textarea')
  const start = await box(note)
  await page.mouse.move(start.x + 24, start.y + 12)
  await page.mouse.down()
  await expect(area).not.toBeFocused()
  await page.mouse.move(start.x + 104, start.y + 62, { steps: 20 })
  await page.mouse.up()
  await expect(area).not.toBeFocused()
  const moved = await box(note)
  expect(moved.x - start.x).toBeGreaterThan(70)
  expect(moved.y - start.y).toBeGreaterThan(40)
  await area.click({ position: { x: 1, y: 28 } })
  await page.keyboard.insertText('A')
  await expect(area).toHaveValue('第一行文字\nA第二行')
  await page.mouse.click(430, 500)
  await expect(area).not.toBeFocused()
  await expect(note).toHaveAttribute('data-selected', 'false')
  await expect(note).toHaveCSS('outline-style', 'none')
  await expect(note.getByTitle('删除注释')).toHaveCount(0)
})

test('四周内外热区点击唤起菜单，光标区分正文、菜单和调宽', async ({ page }) => {
  const note = page.locator('.text-anno-node')
  const area = note.locator('textarea')
  const { x, y, width: w, height: h } = await box(note)
  const menu = note.getByTitle('删除注释')
  await expect(area).toHaveCSS('cursor', 'grab')
  for (const offset of [-9, 6]) {
    for (const [dx, dy] of [[offset, h / 2], [w - offset, h / 2], [w / 2, offset], [w / 2, h - offset]]) {
      const cursor = await page.evaluate(([px, py]) =>
        getComputedStyle(document.elementFromPoint(px, py)!).cursor, [x + dx, y + dy])
      expect(cursor).toBe(dx === w - 6 ? 'ew-resize' : 'pointer')
      await page.mouse.click(x + dx, y + dy)
      await expect(menu).toBeVisible()
      await expect(area).not.toBeFocused()
      await page.mouse.click(430, 500)
      await expect(menu).not.toBeVisible()
    }
  }
  await area.click()
  await expect(area).toHaveCSS('cursor', 'text')
})

test('色板直接改变正文颜色，编辑和重载保留颜色，默认色可恢复', async ({ page }) => {
  const note = page.locator('.text-anno-node')
  const area = note.locator('textarea')
  const initialColor = await area.evaluate(el => getComputedStyle(el).color)
  const choose = async (name: string) => {
    await note.getByTitle('颜色').click()
    await note.getByTitle(name, { exact: true }).click()
  }
  await area.click()
  await page.keyboard.press('Escape')
  await choose('黄色')
  await expect(area).not.toHaveCSS('color', initialColor)
  await expect(note.getByRole('textbox')).toHaveCount(1)
  const yellow = await area.evaluate(el => getComputedStyle(el).color)
  await choose('红色')
  await expect(area).not.toHaveCSS('color', yellow)
  const red = await area.evaluate(el => getComputedStyle(el).color)
  await area.click()
  await expect(area).toHaveCSS('color', red)
  await expect(area).toHaveCSS('font-weight', '500')
  await expect.poll(() => {
    const board = JSON.parse(readFileSync(join(dir, 'boards/board.json'), 'utf8'))
    return board.nodes.find((n: { id: string }) => n.id === 'note')?.data.color
  }).toBe('red')
  await page.reload()
  await expect(area).toHaveCSS('color', red)
  await area.click()
  await page.keyboard.press('Escape')
  await choose('默认')
  await expect(area).toHaveCSS('color', initialColor)
  await expect(area).toHaveValue(initialText)
})

test('双击边线按最长行贴合，保留位置、行数和重载后的宽度', async ({ page }) => {
  const note = page.locator('.text-anno-node')
  const before = await box(note)
  expect(before.width).toBe(280)
  await page.mouse.dblclick(before.x + before.width - 1, before.y + 12)
  await expect.poll(async () => (await box(note)).width).toBeLessThan(110)
  const after = await box(note)
  expect(after.width).toBeGreaterThan(75)
  expect(after.height).toBeCloseTo(before.height, 0)
  expect([after.x, after.y]).toEqual([before.x, before.y])
  await expect(page.locator('.react-flow__node')).toHaveCount(2)
  await expect.poll(() => {
    const board = JSON.parse(readFileSync(join(dir, 'boards/board.json'), 'utf8'))
    return board.nodes.find((n: { id: string }) => n.id === 'note')?.width
  }).toBe(after.width)
  await page.reload()
  await expect(note).toHaveCSS('width', after.width + 'px')
  // 贴合后的最后一个字不能被右侧拖拽热区遮住。
  const area = note.locator('textarea')
  const r = await box(area)
  await page.mouse.click(r.x + r.width - 2, r.y + 9)
  await page.keyboard.insertText('！')
  await expect(area).toHaveValue('第一行文字！\n第二行')
})

test('正文点击定位、反向拖选、删除和撤销均留在当前文本', async ({ page }) => {
  const area = page.locator('.annotation-textarea')
  const other = page.locator('.react-flow__node[data-id="other"]')
  const card = await box(other)
  const r = await box(area)
  await page.mouse.click(r.x + 1, r.y + 9)
  await page.keyboard.insertText('A')
  await expect(area).toHaveValue('A' + initialText)
  await page.mouse.move(r.x + 78, r.y + 9)
  await page.mouse.down()
  await page.mouse.move(r.x + 1, r.y + 9, { steps: 10 })
  await page.mouse.up()
  await page.keyboard.press('Backspace')
  await expect(area).toHaveValue('\n第二行')
  await page.keyboard.press('Control+z')
  await expect(area).toHaveValue('A' + initialText)
  await expect(area).toBeFocused()
  expect(await box(area)).toEqual(r)
  expect(await box(other)).toEqual(card)
  await expect(other).toContainText('相邻卡片')
})

test('编辑白色文本时边缘可移动，右边线调宽并重新换行，双击上边恢复贴合', async ({ page }) => {
  const note = page.locator('.text-anno-node')
  const other = page.locator('.react-flow__node[data-id="other"]')
  const card = await box(other)
  const start = await box(note)
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 12 })
    await page.mouse.up()
  }
  await note.locator('textarea').click()
  await drag(start.x + 3, start.y + 12, 50, 30)
  const moved = await box(note)
  // React Flow 越过 3px 阈值的首个移动事件才开始拖动。
  expect(Math.abs(moved.x - start.x - 50)).toBeLessThanOrEqual(5)
  expect(Math.abs(moved.y - start.y - 30)).toBeLessThanOrEqual(5)
  await drag(moved.x + moved.width - 2, moved.y + 8, -220, 0)
  await expect.poll(async () => (await box(note)).width).toBeLessThan(70)
  expect((await box(note)).height).toBeGreaterThan(moved.height)
  await page.mouse.dblclick(moved.x + 17, moved.y + 1)
  await expect.poll(async () => (await box(note)).height).toBeCloseTo(start.height, 0)
  expect(await box(other)).toEqual(card)
  await expect(note.locator('textarea')).toHaveValue(initialText)
})

test('缩放后贴合刚输入的单行，删除空文本不影响其他节点', async ({ page }) => {
  const note = page.locator('.text-anno-node')
  const area = note.locator('textarea')
  const before = await box(note)
  await page.mouse.move(before.x, before.y)
  await page.mouse.wheel(0, -250)
  await expect.poll(async () => (await box(note)).width).toBeGreaterThan(before.width)
  await area.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('标题')
  const current = await box(note)
  await page.mouse.dblclick(current.x + 2, current.y + 10)
  await expect.poll(() => note.evaluate(el => el.offsetWidth)).toBeLessThan(55)
  expect(await note.evaluate(el => el.offsetHeight)).toBeLessThan(35)
  await expect(area).toHaveValue('标题')
  await area.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await expect(area).toHaveValue('')
  await page.mouse.click(420, 480)
  await expect(note).toHaveCount(0)
  await expect(page.locator('.react-flow__node')).toHaveCount(1)
  await expect(page.locator('.react-flow__node[data-id="other"]')).toContainText('相邻卡片')
})
