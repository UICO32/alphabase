import { test, expect } from '@playwright/test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAutomaticBackup } from '../../electron/backupService'
import { repairWorkspace } from '../../electron/workspaceRepair'
import { installTestWorkspaceFs } from './helpers/testWorkspace'

test('备份设置点击检查后比对文件，双击和返回都不会执行修复或覆盖', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'abase-repair-ui-'))
  try {
    for (const dir of ['cards', 'boards', 'trash']) await mkdir(join(root, dir))
    await writeFile(join(root, 'cards', 'a.json'), JSON.stringify({ id: 'a', content: '[]' }))
    await writeFile(join(root, 'boards', '_manifest.json'), JSON.stringify({ boards: [{ id: 'a', name: '测试' }] }))
    await writeFile(join(root, 'boards', 'a.json'), JSON.stringify({ version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }))
    await installTestWorkspaceFs(page, root)
    await page.goto('/')
    await expect(page.locator('.react-flow')).toBeVisible({ timeout: 25000 })
    await expect(page.locator('#splash')).toHaveCount(0)
    await page.evaluate(() => {
      const noop = async () => []
      const api = (window as any).electronAPI
      api.writes = 0
      const write = async () => { api.writes++; return { success: true } }
      api.backup = {
        listRecent: async () => [{ createdAt: 1700000000000, timestamp: '1700000000000', cardCount: 2, boardCount: 0, format: 'current' }],
        repair: write, restoreRecent: write, restoreExternal: write, inspectResidue: noop,
        createAutomatic: noop, exportCurrent: noop, exportRecent: noop, selectExternal: noop, openExportDirectory: noop,
      }
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    if (await button('打开左侧面板').isVisible()) await button('打开左侧面板').click()
    await button('打开设置').click()
    await page.getByRole('tab', { name: '备份与恢复' }).click()
    await button('检查并修复工作区').click()
    const dialog = page.getByRole('dialog', { name: '修复工作区' })
    await expect(dialog).toBeVisible()
    const currentRow = dialog.getByRole('button', { name: /当前磁盘文件/ })
    await expect(currentRow.getByText('+1', { exact: true })).toBeVisible()
    await expect(currentRow.getByText('−1', { exact: true })).toBeVisible()
    for (const [row, confirm] of [['当前磁盘文件', '确认修复工作区'], ['最近备份', '确认恢复备份']]) {
      await dialog.getByRole('button', { name: new RegExp(row) }).click()
      await expect(page.getByRole('button', { name: confirm })).toBeVisible()
      await expect(page.getByRole('button', { name: '返回' })).toBeFocused()
      await page.getByRole('button', { name: '返回' }).click()
    }
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(button('检查并修复工作区')).toBeVisible()
    expect(await page.evaluate(() => (window as any).electronAPI.writes)).toBe(0)
  } finally {
    await page.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('工作区坏卡阻止加载，客户端确认修复后重新显示原文', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'abase-repair-e2e-'))
  try {
    for (const dir of ['cards', 'boards', 'trash']) await mkdir(join(root, dir))
    const file = join(root, 'cards', 'card-a.json')
    const content = JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: '找回原文', styles: {} }] }])
    await writeFile(file, JSON.stringify({ id: 'card-a', content, color: 'white', createdAt: 1 }))
    await writeFile(join(root, 'boards', '_manifest.json'), JSON.stringify({ boards: [{ id: 'board-a', name: '测试', createdAt: 1 }] }))
    await writeFile(join(root, 'boards', 'board-a.json'), JSON.stringify({
      version: 2, viewport: { x: 0, y: 0, zoom: 1 }, edges: [],
      nodes: [{ id: 'card-a', type: 'card', position: { x: 360, y: 130 }, data: { cardId: 'card-a', color: 'white' } }],
    }))
    const backup = await createAutomaticBackup(root)
    expect(backup.success, JSON.stringify(backup)).toBe(true)
    await writeFile(file, '{broken')
    await installTestWorkspaceFs(page, root)
    await page.exposeFunction('testRepair', async (path: string) => {
      expect(path).toBe(root)
      const result = await repairWorkspace(root)
      return { success: result.restored === 1 }
    })
    await page.goto('/')
    const repairDialog = page.getByRole('dialog', { name: '修复工作区' })
    await expect(repairDialog).toBeVisible({ timeout: 20000 })
    await expect(repairDialog.getByRole('button', { name: '选择工作区' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '工作区加载失败' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '重试' })).toHaveCount(0)
    expect(await readFile(file, 'utf8')).toBe('{broken')
    await page.evaluate(() => {
      const noop = async () => []
      ;(window as any).electronAPI.backup = {
        repair: (window as any).testRepair, listRecent: noop, inspectResidue: noop,
        createAutomatic: noop, exportCurrent: noop, exportRecent: noop, selectExternal: noop,
        restoreRecent: noop, restoreExternal: noop, openExportDirectory: noop,
      }
    })
    page.on('dialog', dialog => dialog.accept())
    await repairDialog.getByRole('button', { name: /修复工作区/ }).click()
    await page.getByRole('button', { name: '确认修复工作区' }).click()
    await expect(page.locator('.react-flow__node .card-preview-native')).toContainText('找回原文', { timeout: 15000 })
    expect(JSON.parse(await readFile(file, 'utf8')).content).toBe(content)
  } finally {
    await page.close()
    await rm(root, { recursive: true, force: true })
  }
})
