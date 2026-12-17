import { expect, test } from '@playwright/test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { installTestWorkspaceFs } from './helpers/testWorkspace'

function seedTwoCards(tmpDir: string) {
  const boardId = 'board-follow'
  fs.mkdirSync(path.join(tmpDir, 'boards'), { recursive: true })
  fs.mkdirSync(path.join(tmpDir, 'cards'), { recursive: true })
  fs.writeFileSync(
    path.join(tmpDir, 'boards', '_manifest.json'),
    JSON.stringify({ boards: [{ id: boardId, name: 'Follow', createdAt: Date.now(), updatedAt: Date.now() }] }),
  )
  const node = (cardId: string, y: number) => ({
    id: cardId,
    type: 'card',
    position: { x: 320, y },
    data: { cardId, color: 'white', width: 280, height: 200 },
    width: 280,
    height: 200,
  })
  fs.writeFileSync(
    path.join(tmpDir, 'boards', `${boardId}.json`),
    JSON.stringify({
      version: 2,
      nodes: [node('card-a', 70), node('card-b', 330)],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }),
  )
  const writeCard = (cardId: string, text: string) => {
    fs.writeFileSync(
      path.join(tmpDir, 'cards', `${cardId}.json`),
      JSON.stringify({
        id: cardId,
        title: text,
        color: 'white',
        createdAt: Date.now(),
        content: JSON.stringify([
          { type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] },
        ]),
      }),
    )
  }
  writeCard('card-a', '卡片A正文内容')
  writeCard('card-b', '卡片B正文内容')
}

test('right panel editor follows switching to another card', async ({ page }) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abase-right-panel-follow-'))
  seedTwoCards(tmpDir)
  await installTestWorkspaceFs(page, tmpDir)
  try {
    await page.goto('/')
    await page.waitForSelector('.react-flow', { timeout: 30000 })
    const cardA = page.locator('.react-flow__node').filter({ hasText: '卡片A正文内容' }).first()
    const cardB = page.locator('.react-flow__node').filter({ hasText: '卡片B正文内容' }).first()
    await cardA.hover()
    await cardA.getByRole('button', { name: '在右侧面板中编辑' }).click()

    const panel = page.locator('[data-right-panel-content]')
    await expect(panel.locator('.ProseMirror')).toContainText('卡片A正文内容')

    await cardB.locator('.card-preview-native p').first().click()
    await expect(panel.locator('.ProseMirror')).toContainText('卡片B正文内容')
    await expect(panel.getByRole('tab', { name: '编辑', exact: true })).toHaveAttribute('aria-selected', 'true')
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
