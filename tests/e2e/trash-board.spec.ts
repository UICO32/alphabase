import { expect, test } from '@playwright/test'
import { installMockFs, listMockFiles, readMockFile } from './helpers/mockWorkspaceFs'

const board = (id: string) => JSON.stringify({ version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } })

test('deleting a board moves it to the trash, restore brings it back, emptying removes the file', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept())
  await installMockFs(page, {
    files: {
      'D:/flaky-ws/_metadata.json': JSON.stringify({ version: 1, cardCount: 0, boardCount: 2, lastModified: Date.now() }),
      'D:/flaky-ws/boards/_manifest.json': JSON.stringify({
        boards: [
          { id: 'board-1', name: '画板A', createdAt: 1, updatedAt: 1 },
          { id: 'board-2', name: '画板B', createdAt: 2, updatedAt: 2 },
        ],
      }),
      'D:/flaky-ws/boards/board-1.json': board('board-1'),
      'D:/flaky-ws/boards/board-2.json': board('board-2'),
    },
  })

  await page.goto('/')
  await expect(page.locator('.react-flow')).toBeVisible({ timeout: 10000 })
  const openPanel = page.getByRole('button', { name: '打开左侧面板' })
  if (await openPanel.isVisible()) await openPanel.click()

  // 直接删画板：进回收站，快照文件保留。
  await page.getByText('画板B', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除' }).click()
  await expect(page.getByText('画板B', { exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: '回收站' }).click()
  const trash = page.getByRole('dialog', { name: '回收站' })
  await expect(trash.getByText('画板B')).toBeVisible()
  expect(await listMockFiles(page, 'D:/flaky-ws/boards')).toContain('board-2.json')

  // 恢复：回到画板列表，回收站条目消失。
  await trash.getByRole('button', { name: '恢复' }).click()
  await expect(trash.getByText('画板B')).toHaveCount(0)
  await page.getByRole('button', { name: '关闭回收站' }).click()
  await expect(page.getByText('画板B', { exact: true })).toBeVisible()

  // 再次删除并清空回收站：快照文件才真正删除。
  await page.getByText('画板B', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除' }).click()
  await page.getByRole('button', { name: '回收站' }).click()
  await page.getByRole('button', { name: '清空回收站' }).click()
  await expect.poll(async () => (await listMockFiles(page, 'D:/flaky-ws/boards')).includes('board-2.json')).toBe(false)

  const manifest = JSON.parse((await readMockFile(page, 'D:/flaky-ws/boards/_manifest.json')) ?? '{}')
  expect(manifest.boards.map((item: { id: string }) => item.id)).toEqual(['board-1'])

  // 重载后不应该再弹修复，也不应该复活画板。
  await page.getByRole('button', { name: '关闭回收站' }).click()
  await page.reload()
  await expect(page.locator('.react-flow')).toBeVisible({ timeout: 10000 })
  await expect(page.getByRole('dialog', { name: '修复工作区' })).toHaveCount(0)
  await expect(page.getByText('画板B', { exact: true })).toHaveCount(0)
})
