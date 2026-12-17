import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { installTestWorkspaceFs } from './helpers/testWorkspace'

/**
 * 卡片内文本选区回归。
 *
 * 真实故障：在卡片里从段落尾部向段落头部反向选字，鼠标松开时很容易落在正文外的
 * 卡片内边距上（向内边距只有 24px）。此时浏览器把 click 派发到内边距，卡片的
 * onClick 走 focusAtCoords 重定位光标，把刚拖出来的选区清成光标，表现为「选中失效」。
 * 正向选中收尾在正文里，所以只有反向选中会中招。
 *
 * 用例锚定两件事：
 * 1) 选区手势收尾落在内边距时，编辑态与选区都要保留；
 * 2) 同一点上的普通点击（没有拖动）仍然要把光标定位过去，不能把旧行为一起干掉。
 */

const CARD_ID = 'card-selection'
const BOARD_ID = 'board-selection'

function seedWorkspace(tmpDir: string, width = 420) {
  fs.mkdirSync(path.join(tmpDir, 'boards'), { recursive: true })
  fs.mkdirSync(path.join(tmpDir, 'cards'), { recursive: true })
  fs.writeFileSync(
    path.join(tmpDir, 'boards', '_manifest.json'),
    JSON.stringify({ boards: [{ id: BOARD_ID, name: 'Selection', createdAt: Date.now(), updatedAt: Date.now() }] }),
  )
  fs.writeFileSync(
    path.join(tmpDir, 'boards', `${BOARD_ID}.json`),
    JSON.stringify({
      version: 2,
      nodes: [{
        id: CARD_ID,
        type: 'card',
        position: { x: 330, y: 120 },
        data: { cardId: CARD_ID, color: 'white', width, height: 360 },
        width,
        height: 360,
      }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }),
  )
  const text = (value: string) => ({ type: 'text', text: value, styles: {} })
  fs.writeFileSync(
    path.join(tmpDir, 'cards', `${CARD_ID}.json`),
    JSON.stringify({
      id: CARD_ID,
      title: '',
      color: 'white',
      createdAt: Date.now(),
      content: JSON.stringify([
        { type: 'paragraph', props: {}, content: [text('第一段：从尾部选中到段落头部测试')], children: [] },
        { type: 'paragraph', props: {}, content: [text('第二段：另一段测试文本子丑寅卯辰巳')], children: [] },
      ]),
    }),
  )
}

interface SelectionState {
  editing: boolean
  selType: string | null
  selText: string
}

function readSelection(page: Page): Promise<SelectionState> {
  return page.evaluate(() => {
    const selection = window.getSelection()
    return {
      editing: !!document.querySelector('.card-blocknote-editor--editable'),
      selType: selection?.type ?? null,
      selText: selection?.toString() ?? '',
    }
  })
}

test.describe('card editor text selection', () => {
  test('空标题下的正文、空行、引用和表格在预览与编辑时布局一致', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abase-card-layout-'))
    try {
      seedWorkspace(tmpDir)
      const file = path.join(tmpDir, 'cards', `${CARD_ID}.json`)
      const card = JSON.parse(fs.readFileSync(file, 'utf-8'))
      const text = (value: string) => ({ type: 'text', text: value, styles: {} })
      const table = (columnWidths?: number[]) => ({
        type: 'table',
        content: {
          type: 'tableContent', headerRows: 1, columnWidths,
          rows: [{ cells: [[text('列名')], [], []] }, { cells: [[], [], []] }],
        },
      })
      card.content = JSON.stringify([
        { type: 'heading', props: { level: 2 }, content: [] },
        { type: 'paragraph', content: [{ ...text('正文'), styles: { bold: true } }] },
        { type: 'paragraph', content: [] },
        { type: 'paragraph', content: [] },
        { type: 'quote', content: [text('引用第一行\n第二行')] },
        { type: 'quote', content: [] },
        table(), table([90, 130, 110]),
        { type: 'paragraph', content: [text('末行')] },
      ])
      fs.writeFileSync(file, JSON.stringify(card))
      await installTestWorkspaceFs(page, tmpDir)
      await page.goto('/')
      const body = page.locator('.card-body-text')
      const preview = body.locator('.card-preview-native')
      const editor = body.locator('.ProseMirror')
      const layout = (root: Locator) => root.evaluate(element => {
        const origin = element.getBoundingClientRect()
        return Array.from(element.querySelectorAll('.bn-block-content, strong, blockquote, table, th, td, p'), node => {
          const rect = node.getBoundingClientRect()
          const style = getComputedStyle(node)
          return [node.tagName, rect.x - origin.x, rect.y - origin.y, rect.width, rect.height, style.lineHeight, style.fontWeight]
        })
      })
      await expect(preview.locator('strong')).toHaveCSS('font-weight', '600')
      await expect(preview.locator('table')).toHaveCount(2)
      await expect(preview.locator('[data-content-type="heading"]')).toHaveCount(0)
      const tableBox = await preview.locator('table').last().boundingBox()
      const nextLine = await preview.getByText('末行', { exact: true }).boundingBox()
      expect(nextLine!.y - (tableBox!.y + tableBox!.height)).toBeCloseTo(22)
      const before = await layout(preview)
      await preview.locator('strong').click()
      await expect(editor).toBeFocused()
      await expect(editor.locator('[data-content-type="heading"]')).toHaveCount(0)
      await expect.poll(() => layout(editor)).toEqual(before)
    } finally {
      await page.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
  test('窄卡片头部无重叠，边缘热区稳定，正文显示文本光标，色块可直接选择', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abase-card-chrome-'))
    seedWorkspace(tmpDir, 200)
    await installTestWorkspaceFs(page, tmpDir)
    try {
      await page.goto('/')
      const card = page.locator('.card-node-default')
      const edit = card.locator('.card-preview-native p').first()
      await expect(edit).toBeVisible()
      await expect(edit).toHaveCSS('cursor', 'text')
      const bounds = (await card.boundingBox())!
      const more = card.getByRole('button', { name: '更多操作' })
      // 穿过边线并往返数次，悬停工具条保持可见。
      for (const y of [bounds.y + 18, bounds.y + 1, bounds.y - 4, bounds.y + 2]) {
        await page.mouse.move(bounds.x + bounds.width / 2, y)
        await expect(more).toBeVisible()
      }
      const actions = await card.locator('.card-drag-handle button:not(.canvas-card-summary button)').evaluateAll(buttons => buttons.map(button => {
        const r = button.getBoundingClientRect()
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return { inside: button.contains(hit), top: r.top, bottom: r.bottom }
      }))
      // 卡片工具条：折叠、发起连接、侧边编辑、更多操作（摘要按钮单独排除）。
      expect(actions.length).toBeGreaterThanOrEqual(4)
      expect(actions.every(action => action.inside && action.top >= bounds.y && action.bottom < bounds.y + 36)).toBeTruthy()

      await more.press('Enter')
      const colors = page.getByRole('menuitemradio', { name: /卡片颜色/ })
      await expect(colors).toHaveCount(10)
      await expect(colors.first()).toHaveAttribute('aria-checked', 'true')
      const red = page.getByRole('menuitemradio', { name: '卡片颜色：红色' })
      await red.press('Enter')
      await expect(card).toHaveCSS('background-color', 'rgb(253, 232, 232)')

      const rightEdge = card.locator('.canvas-card-resize-edge.right')
      await card.hover()
      const edge = (await rightEdge.boundingBox())!
      await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
      await page.mouse.down()
      await page.mouse.move(edge.x + 28, edge.y + edge.height / 2, { steps: 8 })
      await page.mouse.up()
      await expect.poll(async () => (await card.boundingBox())!.width).toBeGreaterThan(215)

      const handle = (await edit.boundingBox())!
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
      await page.mouse.down()
      await page.mouse.move(handle.x + 70, handle.y + 35, { steps: 10 })
      await page.mouse.up()
      await expect.poll(async () => (await card.boundingBox())!.x).toBeGreaterThan(bounds.x + 40)
      await expect(card.locator('.ProseMirror')).toHaveCount(0)
      await edit.click()
      await expect(card.locator('.ProseMirror')).toBeFocused()
    } finally {
      await page.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('双击空白后立即输入，首键保留，离开后写盘', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-first-key-'))
    seedWorkspace(tmpDir)
    await installTestWorkspaceFs(page, tmpDir)
    try {
      const externalStyles: string[] = []
      await page.route('https://fonts.googleapis.com/**', route => {
        externalStyles.push(route.request().url())
        return route.abort()
      })
      await page.goto('/', { waitUntil: 'domcontentloaded' })
      await page.locator('.react-flow__node .card-preview-native').first().waitFor()
      expect(externalStyles).toEqual([])
      await page.mouse.dblclick(810, 150)
      await page.keyboard.press('k')
      const editor = page.locator('.react-flow__node .ProseMirror')
      await expect(editor).toBeFocused()
      await expect(editor).toHaveText('k')
      const id = await editor.evaluate(el => el.closest('.react-flow__node')!.getAttribute('data-id'))
      await page.mouse.click(800, 610)
      await expect(page.locator('.react-flow__node')).toHaveCount(2)
      // 不等待历史或落盘防抖，连续撤销、重做也应保留同一张卡片。
      const created = page.locator(`.react-flow__node[data-id="${id}"]`)
      for (const redo of ['Control+Shift+Z', 'Control+y']) {
        await page.keyboard.press('Control+z')
        await expect(created).toHaveCount(0)
        await page.keyboard.press(redo)
        await expect(created).toContainText('k')
      }
      await expect.poll(() => {
        const file = path.join(tmpDir, 'cards', id + '.json')
        return fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).content
      }).toContain('"k"')
    } finally {
      await page.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('正文撤销重做不穿透画布，重新进入编辑后仍能恢复并写盘', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-history-'))
    seedWorkspace(tmpDir)
    await installTestWorkspaceFs(page, tmpDir)
    try {
      await page.goto('/')
      const preview = page.locator('.react-flow__node .card-preview-native')
      const editor = page.locator('.react-flow__node .ProseMirror')
      const marker = 'history-marker'
      await preview.locator('p').first().click()
      await expect(editor).toBeFocused()
      await page.keyboard.insertText(marker)
      await expect(editor).toContainText(marker)
      await page.keyboard.press('Control+z')
      await expect(editor).not.toContainText(marker)
      await page.keyboard.press('Control+Shift+Z')
      await expect(editor).toContainText(marker)
      await page.mouse.click(800, 610)
      await expect(preview).toContainText(marker)
      await preview.locator('p').first().click()
      await expect(editor).toBeFocused()
      await page.keyboard.press('Control+z')
      await expect(editor).not.toContainText(marker)
      await page.keyboard.press('Control+y')
      await expect(editor).toContainText(marker)
      await page.keyboard.insertText('tail-marker')
      await page.evaluate(async () => {
        window.dispatchEvent(new Event('pagehide'))
        await (window as any).__activeSyncEngine.flushAll()
      })
      const file = path.join(tmpDir, 'cards', CARD_ID + '.json')
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')).content
      expect(saved).toContain(marker)
      expect(saved).toContain('tail-marker')
    } finally {
      await page.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('第二段起点与第一段末尾是不同的插入位置', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-caret-'))
    seedWorkspace(tmpDir)
    await installTestWorkspaceFs(page, tmpDir)
    try {
      await page.goto('/')
      const paragraph = page.locator('.react-flow__node .card-preview-native p').nth(1)
      await paragraph.click({ position: { x: 1, y: 9 } })
      await expect(page.locator('.react-flow__node .ProseMirror')).toBeFocused()
      await page.keyboard.insertText('Z')
      const paragraphs = page.locator('.react-flow__node .ProseMirror p')
      await expect(paragraphs.nth(1)).toHaveText(/^Z第二段/)
      await expect(paragraphs.first()).not.toContainText('Z')
    } finally {
      await page.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('新卡粘贴后立即切卡不丢内容，空卡仍会清理', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-new-paste-'))
    seedWorkspace(tmpDir)
    await installTestWorkspaceFs(page, tmpDir)
    try {
      await page.goto('/')
      await page.locator('.react-flow__node .card-preview-native').first().waitFor()
      await page.mouse.dblclick(810, 150)
      const editor = page.locator('.react-flow__node .ProseMirror')
      await expect(editor).toBeFocused()
      await editor.evaluate(el => {
        const data = new DataTransfer()
        data.setData('text/plain', '新卡第一段')
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      })
      await page.locator(`[data-id="${CARD_ID}"] .card-preview-native p`).first().click()
      await expect(page.locator(`[data-id="${CARD_ID}"] .ProseMirror`)).toBeFocused()
      await expect(page.locator('.react-flow__node .card-preview-native')).toContainText('新卡第一段')
      // 初始视口会自动适配，按实际卡片位置取两张卡片之间的空白。
      const [left, right] = await page.locator('.card-node-default').evaluateAll(cards =>
        cards.map(card => card.getBoundingClientRect().toJSON()).sort((a, b) => a.left - b.left),
      )
      const gapX = (left.right + right.left) / 2
      const gapY = left.top + left.height / 2
      await page.mouse.dblclick(gapX, gapY)
      await expect(editor).toBeFocused()
      await page.mouse.click((left.right + gapX) / 2, gapY)
      await expect(page.locator('.react-flow__node')).toHaveCount(2)
    } finally {
      await page.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('长卡滚动到第 900 段后点击，输入仍在目标段内', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-long-caret-'))
    seedWorkspace(tmpDir)
    const file = path.join(tmpDir, 'cards', CARD_ID + '.json')
    const card = JSON.parse(fs.readFileSync(file, 'utf8'))
    const [sample] = JSON.parse(card.content)
    card.content = JSON.stringify(Array.from({ length: 1000 }, (_, i) => ({
      ...sample, id: 'block-' + i, content: [{ ...sample.content[0], text: '第' + (i + 1) + '段文字' }],
    })))
    fs.writeFileSync(file, JSON.stringify(card))
    await installTestWorkspaceFs(page, tmpDir)
    try {
      await page.goto('/')
      const target = page.locator('.react-flow__node .card-preview-native p').nth(899)
      await target.scrollIntoViewIfNeeded()
      await target.click({ position: { x: 1, y: 8 } })
      await page.keyboard.insertText('Z')
      const inserted = page.locator('.react-flow__node .ProseMirror p').nth(899)
      await expect(inserted).toHaveText('Z第900段文字')
      await expect(inserted).toBeInViewport()
    } finally {
      await page.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('移出白板后仍可立即新建编辑，原卡保留在库中', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-remove-card-'))
    seedWorkspace(tmpDir)
    await installTestWorkspaceFs(page, tmpDir)
    try {
      await page.goto('/')
      const node = page.locator(`.react-flow__node[data-id="${CARD_ID}"]`)
      await node.hover()
      await node.getByRole('button', { name: '更多操作' }).click()
      await page.getByRole('menuitem', { name: '移出白板' }).click()
      await expect(node).toHaveCount(0)
      await page.keyboard.press('Control+z')
      await expect(node).toHaveCount(1)
      await page.keyboard.press('Control+Shift+Z')
      await expect(node).toHaveCount(0)
      await page.mouse.dblclick(810, 150)
      await page.keyboard.press('k')
      await expect(page.locator('.react-flow__node .ProseMirror')).toHaveText('k')
      expect(fs.existsSync(path.join(tmpDir, 'cards', CARD_ID + '.json'))).toBe(true)
    } finally {
      await page.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  for (const [mode, delta] of [['缩小', 230], ['原尺寸', 0], ['放大', -340]] as const) {
    test(`${mode}时从同段尾部向段首选字`, async ({ page }) => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-zoom-selection-'))
      seedWorkspace(tmpDir)
      await installTestWorkspaceFs(page, tmpDir)
      try {
        await page.goto('/')
        const node = page.locator('.react-flow__node').first()
        await node.waitFor()
        await page.locator('#splash').waitFor({ state: 'hidden' })
        if (delta) {
          // 放大时保持段首留在视口内，避免拖选起止坐标落到画布外。
          const rect = (await node.boundingBox())!
          await page.mouse.move(rect.x + 60, rect.y + 35)
          await page.mouse.wheel(0, delta)
          const width = () => node.evaluate(el => el.getBoundingClientRect().width)
          if (delta > 0) await expect.poll(width).toBeLessThan(400)
          else await expect.poll(width).toBeGreaterThan(440)
        }
        await node.locator('.card-preview-native p').first().click()
        await expect(node.locator('.ProseMirror')).toBeFocused()
        const range = await node.locator('.ProseMirror p').first().evaluate(p => {
          const r = document.createRange()
          r.selectNodeContents(p)
          const { left, right, top, height } = r.getBoundingClientRect()
          return { left, right, y: top + height / 2 }
        })
        await page.mouse.move(range.right + 1, range.y)
        await page.mouse.down()
        await page.mouse.move(range.left - 5, range.y, { steps: 10 })
        await page.mouse.up()
        await expect.poll(async () => (await readSelection(page)).selText).toContain('第一段：从尾部选中到段落头部测试')
        await page.keyboard.insertText('替换')
        await expect(node.locator('.ProseMirror p').first()).toHaveText('替换')
        await expect(node.locator('.ProseMirror p').nth(1)).toHaveText(/^第二段/)
      } finally {
        await page.close()
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })
  }

  test('反向选区收尾在卡片内边距时不丢失', async ({ page }) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-selection-'))
    seedWorkspace(tmpDir)
    await installTestWorkspaceFs(page, tmpDir)
    try {
      await page.goto('/')
      await page.waitForSelector('.react-flow__node')
      await page.waitForTimeout(800)
      await page.locator(`.react-flow__node[data-id="${CARD_ID}"]`).click()
      await page.waitForSelector('.card-blocknote-editor--editable .ProseMirror', { timeout: 20000 })
      await page.waitForTimeout(600)

      const paragraphs = page.locator(`.react-flow__node[data-id="${CARD_ID}"] .card-blocknote-editor--editable .ProseMirror p`)
      const first = await paragraphs.nth(0).boundingBox()
      const second = await paragraphs.nth(1).boundingBox()
      expect(first).not.toBeNull()
      expect(second).not.toBeNull()
      if (!first || !second) return

      const startX = second.x + second.width - 8
      const startY = second.y + second.height / 2
      // 段落头部左侧是卡片内边距，落在 contenteditable 之外
      const endX = first.x - 12
      const endY = first.y + first.height / 2

      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(endX, endY, { steps: 8 })
      await page.mouse.up()
      await page.waitForTimeout(300)

      const state = await readSelection(page)
      expect(state.editing, '选区结束后卡片应仍处于编辑态').toBe(true)
      expect(state.selType, '松手后文本选区应保留').toBe('Range')
      expect(state.selText).toContain('第一段')
      expect(state.selText).toContain('第二段')

      // 同一位置再普通点击（没有拖动）：应恢复「点击定位光标」的既有行为
      await page.mouse.move(endX, endY)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(300)

      const afterClick = await readSelection(page)
      expect(afterClick.editing).toBe(true)
      expect(afterClick.selType, '普通点击应收起选区并定位光标').toBe('Caret')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
