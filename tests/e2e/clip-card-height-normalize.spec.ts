import { expect, test } from '@playwright/test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { installTestWorkspaceFs } from './helpers/testWorkspace'

test('legacy web card height is normalized to its layout height on load', async ({ page }) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abase-clip-height-'))
  const boardId = 'board-clip-height'
  fs.mkdirSync(path.join(tmpDir, 'boards'), { recursive: true })
  fs.mkdirSync(path.join(tmpDir, 'cards'), { recursive: true })
  fs.writeFileSync(
    path.join(tmpDir, 'boards', '_manifest.json'),
    JSON.stringify({ boards: [{ id: boardId, name: 'Height', createdAt: Date.now(), updatedAt: Date.now() }] }),
  )
  fs.writeFileSync(
    path.join(tmpDir, 'boards', `${boardId}.json`),
    JSON.stringify({
      version: 2,
      nodes: [{
        id: 'card-web',
        type: 'card',
        position: { x: 320, y: 120 },
        data: { cardId: 'card-web', color: 'white', width: 280, height: 200 },
        width: 280,
        height: 200,
      }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }),
  )
  fs.writeFileSync(
    path.join(tmpDir, 'cards', 'card-web.json'),
    JSON.stringify({
      id: 'card-web',
      title: '旧网页卡片',
      color: 'white',
      createdAt: Date.now(),
      content: '[{"type":"paragraph","content":[]}]',
      sourceUrl: 'https://example.com/legacy',
      contentKind: 'web',
      layout: 'standard',
      excerpt: '旧卡片的首行内容',
      siteName: 'example.com',
    }),
  )
  await installTestWorkspaceFs(page, tmpDir)
  try {
    await page.goto('/')
    await page.waitForSelector('.clip-card-face', { timeout: 30000 })
    await expect.poll(async () =>
      page.locator('.card-node-default').first().evaluate((el) => (el as HTMLElement).style.height),
    ).toBe('208px')
    const overflowed = await page.locator('.clip-card-face').first().evaluate(
      (el) => el.scrollHeight > el.clientHeight + 1,
    )
    expect(overflowed).toBe(false)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
