import { test, expect } from '@playwright/test'
import { installMockFs } from './helpers/mockWorkspaceFs'

test('switching workspace from a conflicted workspace writes nothing', async ({ page }) => {
  await installMockFs(page, {
    files: {
      'D:/flaky-ws/_metadata.json': JSON.stringify({ version: 1, cardCount: 5, boardCount: 1, lastModified: 1 }),
      'D:/flaky-ws/boards/_manifest.json': JSON.stringify({ boards: [{ id: 'board-1', name: '画板', createdAt: 1, updatedAt: 1 }] }),
    },
  })

  await page.goto('/')

  const dialog = page.getByRole('dialog', { name: '修复工作区' })
  await expect(dialog).toBeVisible({ timeout: 10000 })
  await dialog.getByRole('button', { name: '选择工作区' }).click()
  const picker = page.getByRole('dialog', { name: '选择工作区' })
  await expect(picker).toBeVisible()
  await picker.getByRole('button', { name: '关闭工作区选择' }).click()
  await expect(dialog).toBeVisible()

  const writes = await page.evaluate(() => (window as unknown as { __writes: string[] }).__writes)
  expect(writes).toEqual([])
  await expect(dialog).toBeVisible()
})

test('a failed workspace load surfaces an error instead of demo cards', async ({ page }) => {
  await installMockFs(page, { files: {}, failExists: true })

  await page.goto('/')

  const dialog = page.getByRole('dialog', { name: '修复工作区' })
  await expect(dialog).toBeVisible({ timeout: 10000 })
  await expect(dialog.getByText('工作区无法完整加载。请选择要保留的文件版本，或换一个工作区。')).toBeVisible()
  await dialog.getByText('查看错误详情').click()
  await expect(dialog.getByText(/EACCES/)).toBeVisible()
  await dialog.getByRole('button', { name: '选择工作区' }).click()
  const picker = page.getByRole('dialog', { name: '选择工作区' })
  await expect(picker).toBeVisible()
  await picker.getByRole('button', { name: '关闭工作区选择' }).click()
  await expect(dialog).toBeVisible()
  await expect(page.locator('.react-flow__node')).toHaveCount(0)

  const writes = await page.evaluate(() => (window as unknown as { __writes: string[] }).__writes)
  expect(writes).toEqual([])
})

test('repairing a count mismatch reloads once without alerts or another prompt', async ({ page }) => {
  await installMockFs(page, {
    files: {
      'D:/flaky-ws/_metadata.json': JSON.stringify({ version: 1, cardCount: 2, boardCount: 1, lastModified: 1 }),
      'D:/flaky-ws/boards/_manifest.json': JSON.stringify({ boards: [{ id: 'board-1', name: '画板', createdAt: 1, updatedAt: 1 }] }),
      'D:/flaky-ws/boards/board-1.json': JSON.stringify({ version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }),
      'D:/flaky-ws/cards/c1.json': JSON.stringify({ id: 'c1', content: '[]', color: 'white', createdAt: 1 }),
    },
  })
  await page.addInitScript(() => {
    const api = (window as unknown as { electronAPI: Record<string, unknown> & { backup?: unknown } }).electronAPI
    ;(window as unknown as { __repairs: number }).__repairs = 0
    api.backup = {
      selectExternal: async () => null,
      createAutomatic: async () => ({ success: true }),
      listRecent: async () => [],
      inspectResidue: async () => [],
      exportCurrent: async () => ({ success: true }),
      exportRecent: async () => ({ success: true }),
      restoreExternal: async () => ({ success: true }),
      restoreRecent: async () => ({ success: true }),
      repair: async () => {
        ;(window as unknown as { __repairs: number }).__repairs++
        return { success: true, message: '没有需要补回的文件' }
      },
      openExportDirectory: async () => undefined,
    }
  })

  let alerts = 0
  page.on('dialog', dialog => {
    alerts++
    void dialog.dismiss()
  })

  await page.goto('/')
  const dialog = page.getByRole('dialog', { name: '修复工作区' })
  await expect(dialog).toBeVisible({ timeout: 10000 })
  await dialog.getByRole('button', { name: /用元数据记录/ }).click()
  await page.getByRole('button', { name: '确认修复工作区' }).click()

  await expect(dialog).toHaveCount(0, { timeout: 10000 })
  await expect(page.locator('.react-flow')).toBeVisible()
  // 修复后按当前文件重建记录，下一次启动不会再提示同一个冲突。
  await expect.poll(
    () => page.evaluate(() => (window as unknown as { __writes: string[] }).__writes.some(write => write.includes('_metadata.json'))),
    { timeout: 5000 },
  ).toBe(true)
  expect(await page.evaluate(() => (window as unknown as { __repairs: number }).__repairs)).toBe(1)
  expect(alerts).toBe(0)
})

test('a leftover board file does not trigger the repair dialog', async ({ page }) => {
  await installMockFs(page, {
    files: {
      'D:/flaky-ws/_metadata.json': JSON.stringify({ version: 1, cardCount: 0, boardCount: 1, lastModified: Date.now() }),
      'D:/flaky-ws/boards/_manifest.json': JSON.stringify({ boards: [{ id: 'board-1', name: '画板', createdAt: 1, updatedAt: 1 }] }),
      'D:/flaky-ws/boards/board-1.json': JSON.stringify({ version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }),
      // 删除画板后遗留的快照文件：不在清单里，不应计入可见画板，也不应触发修复。
      'D:/flaky-ws/boards/deleted.json': JSON.stringify({ version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }),
    },
  })

  await page.goto('/')
  await expect(page.locator('.react-flow')).toBeVisible({ timeout: 10000 })
  await expect(page.getByRole('dialog', { name: '修复工作区' })).toHaveCount(0)
})
