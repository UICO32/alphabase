import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { installTestWorkspaceFs } from './helpers/testWorkspace'

/**
 * 卡片编辑器大文本粘贴回归。
 *
 * 修复前：粘贴 N 段文本时 BlockNote 的 UniqueID 插件会为每个缺 id 的块生成一步
 * setNodeMarkup，autolink 插件再对这条 N 步事务做 O(N²) 范围映射。4000 段实测
 * 单次粘贴 2.7s、撤销再叠加 2s，表现为卡死。修复后走「id 预置 + 单事务」路径，
 * 粘贴与撤销都退化为线性。
 *
 * 用例锚定三件事：
 * 1) 大粘贴耗时在线性预算内（4000 段 < 2.5s，修复前 2.7s 起步）；
 * 2) 一次撤销即可整体回退这次粘贴（修复前多出一笔 N 步事务，撤销被拆成两次）；
 * 3) 落盘内容与编辑器一致、块 id 唯一且非空（不丢数据、不产生重复 id）。
 */

const CARD_ID = 'card-large-paste'
const BOARD_ID = 'board-large-paste'
const LARGE_PASTE_BLOCKS = 4000

function createTmpWorkspace(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hepta-large-paste-'))
}

function seedWorkspace(tmpDir: string) {
  fs.mkdirSync(path.join(tmpDir, 'boards'), { recursive: true })
  fs.mkdirSync(path.join(tmpDir, 'cards'), { recursive: true })
  fs.writeFileSync(
    path.join(tmpDir, 'boards', '_manifest.json'),
    JSON.stringify({ boards: [{ id: BOARD_ID, name: 'Large Paste', createdAt: Date.now(), updatedAt: Date.now() }] }),
  )
  fs.writeFileSync(
    path.join(tmpDir, 'boards', `${BOARD_ID}.json`),
    JSON.stringify({
      version: 2,
      nodes: [{ id: CARD_ID, type: 'card', position: { x: 700, y: 120 }, data: { cardId: CARD_ID, color: 'white', width: 420, height: 320 }, width: 420, height: 320 }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }),
  )
  fs.writeFileSync(
    path.join(tmpDir, 'cards', `${CARD_ID}.json`),
    JSON.stringify({
      id: CARD_ID,
      title: '',
      color: 'white',
      createdAt: Date.now(),
      // 首次挂载不再触发全文替换。显式提供 BlockNote 的末尾空段，
      // 使首次真实事务无需补段，前后块数差只来自粘贴本身。
      content: JSON.stringify([
        { id: 'start', type: 'paragraph', props: {}, content: [{ type: 'text', text: '起始段落', styles: {} }] },
        { id: 'trailing', type: 'paragraph', props: {}, content: [] },
      ]),
    }),
  )
}

function buildParagraphHTML(lines: number): string {
  const parts: string[] = []
  for (let i = 0; i < lines; i += 1) {
    parts.push(`<p>第${i}行 内容文本abc内容文本abc内容文本abc内容文本abc</p>`)
  }
  return parts.join('')
}

interface SavedCardStats {
  blocks: number
  ids: { total: number; unique: number; empty: number }
}

function readSavedCardStats(tmpDir: string): SavedCardStats {
  const raw = JSON.parse(fs.readFileSync(path.join(tmpDir, 'cards', `${CARD_ID}.json`), 'utf-8')) as { content?: unknown }
  const blocks = typeof raw.content === 'string' ? JSON.parse(raw.content) : raw.content
  const ids: string[] = []
  const walk = (list: unknown[]) => {
    for (const item of list) {
      const block = item as { id?: string; children?: unknown[] }
      ids.push(block.id ?? '')
      if (Array.isArray(block.children)) walk(block.children)
    }
  }
  if (Array.isArray(blocks)) walk(blocks)
  return {
    blocks: Array.isArray(blocks) ? blocks.length : -1,
    ids: { total: ids.length, unique: new Set(ids).size, empty: ids.filter(id => !id).length },
  }
}

const countEditorBlocks = (page: Page) =>
  page.locator('.card-blocknote-editor--editable .bn-block-content').count()

async function enterEditor(page: Page) {
  await page.locator(`.react-flow__node[data-id="${CARD_ID}"] .card-preview-native p`).first().click()
  await expect(page.locator('.card-blocknote-editor--editable .ProseMirror')).toBeFocused()
}

test.describe('card editor large paste', () => {
  test('粘贴数千段落可线性完成、一次撤销回退并完整落盘', async ({ page }) => {
    test.slow()
    const tmpDir = createTmpWorkspace()
    seedWorkspace(tmpDir)
    await installTestWorkspaceFs(page, tmpDir)

    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('crash', () => errors.push('PAGE CRASHED'))

    await page.goto('/')
    await page.waitForSelector('.react-flow__node')
    await page.waitForTimeout(800)
    await enterEditor(page)

    const baselineBlocks = await countEditorBlocks(page)
    await page.waitForTimeout(600)
    const baselineSaved = readSavedCardStats(tmpDir)

    // 1) 大粘贴：同步 dispatch 耗时必须在线性预算内
    const pasteTiming = await page.evaluate((payload) => {
      const pm = document.querySelector('.card-blocknote-editor--editable .ProseMirror') as HTMLElement
      const data = new DataTransfer()
      data.setData('text/html', payload)
      data.setData('text/plain', payload.replace(/<[^>]+>/g, '\n'))
      const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      const start = performance.now()
      pm.dispatchEvent(event)
      return Math.round(performance.now() - start)
    }, buildParagraphHTML(LARGE_PASTE_BLOCKS))
    expect(pasteTiming, `大粘贴同步耗时 ${pasteTiming}ms 超出线性预算`).toBeLessThan(2500)

    const blocksAfterPaste = await countEditorBlocks(page)
    // 4000 段 p 粘贴到段落光标处：首段与当前段落合并，净增 3999 块
    expect(blocksAfterPaste).toBe(baselineBlocks + LARGE_PASTE_BLOCKS - 1)

    // 2) 落盘内容与编辑器一致、id 唯一非空
    await page.waitForTimeout(2200)
    const savedAfterPaste = readSavedCardStats(tmpDir)
    expect(savedAfterPaste.blocks).toBe(blocksAfterPaste)
    expect(savedAfterPaste.ids.empty).toBe(0)
    expect(savedAfterPaste.ids.unique).toBe(savedAfterPaste.ids.total)

    // 3) 一次撤销整体回退这次粘贴
    const undoStart = Date.now()
    await page.keyboard.press('Control+z')
    const undoWall = Date.now() - undoStart
    expect(undoWall, `撤销耗时 ${undoWall}ms 超出预算`).toBeLessThan(1500)
    await page.waitForTimeout(2200)

    const blocksAfterUndo = await countEditorBlocks(page)
    expect(blocksAfterUndo).toBe(baselineBlocks)
    await expect(page.locator('.card-blocknote-editor--editable .ProseMirror')).toHaveText('起始段落')
    const savedAfterUndo = readSavedCardStats(tmpDir)
    expect(savedAfterUndo.blocks).toBe(baselineSaved.blocks)

    expect(errors).toEqual([])
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  test('粘贴后退出编辑再进入，卡片级撤销一次回退整段内容', async ({ page }) => {
    test.slow()
    const tmpDir = createTmpWorkspace()
    seedWorkspace(tmpDir)
    await installTestWorkspaceFs(page, tmpDir)

    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('crash', () => errors.push('PAGE CRASHED'))

    await page.goto('/')
    await page.waitForSelector('.react-flow__node')
    await page.waitForTimeout(800)
    await enterEditor(page)

    const baselineBlocks = await countEditorBlocks(page)

    await page.evaluate((payload) => {
      const pm = document.querySelector('.card-blocknote-editor--editable .ProseMirror') as HTMLElement
      const data = new DataTransfer()
      data.setData('text/html', payload)
      pm.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, buildParagraphHTML(LARGE_PASTE_BLOCKS))
    await page.waitForTimeout(1600)
    expect(await countEditorBlocks(page)).toBe(baselineBlocks + LARGE_PASTE_BLOCKS - 1)

    // 点击画布空白退出编辑（触发快照记录），再重新进入：此时 ProseMirror 自身历史为空，
    // 撤销只能走卡片级快照 → 整篇内容替换（修复前是 N 步事务，3000 段实测卡 900ms）
    await page.mouse.click(120, 620)
    await page.waitForTimeout(800)
    await enterEditor(page)

    const undoStart = Date.now()
    await page.keyboard.press('Control+z')
    const undoWall = Date.now() - undoStart
    await expect.poll(() => countEditorBlocks(page), { timeout: 5000 }).toBe(baselineBlocks)
    await expect(page.locator('.card-blocknote-editor--editable .ProseMirror')).toHaveText('起始段落')
    expect(undoWall, `卡片级撤销耗时 ${undoWall}ms 超出预算`).toBeLessThan(500)

    expect(errors).toEqual([])
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })
})
