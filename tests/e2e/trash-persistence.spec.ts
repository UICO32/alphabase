import { test, expect } from '@playwright/test'

test.describe('卡片删除与回收站数据持久化', () => {
  async function setupDemoMode(page: import('@playwright/test').Page) {
    await page.evaluate(() => {
      localStorage.removeItem('hepta-last-workspace-path')
      ;(window as any).electronAPI = {
        dialog: { openDirectory: async () => null },
        fs: {
          readFile: async () => new Uint8Array(0),
          writeFile: async () => {},
          deleteFile: async () => {},
          readdir: async () => [] as string[],
          mkdir: async () => {},
          stat: async () => ({ isDirectory: false, size: 0, mtimeMs: Date.now() }),
          exists: async () => false,
          rename: async () => {},
          rmdir: async () => {},
        },
      }
    })
    await page.reload()
    // 等待应用加载 - 使用更通用的选择器
    await page.waitForSelector('main', { timeout: 15000 })
    // 等待 React Flow 初始化完成
    await page.waitForTimeout(2000)
    // 空工作区首次启动会自动打开工作区选择器；这些用例只需要回收站面板，先关掉它。
    const picker = page.getByRole('dialog', { name: '选择工作区' })
    if (await picker.isVisible()) await page.getByRole('button', { name: '关闭工作区选择' }).click()
  }

  test('softDelete 后 trashStore 包含完整卡片数据', async ({ page }) => {
    await page.goto('/')
    await setupDemoMode(page)

    const testResult = await page.evaluate(() => {
      const api = (window as any).alphabaseAPI

      const createResult = api.cards.create({
        content: '[{"type":"heading","props":{"level":2},"content":[{"type":"text","text":"同步测试"}]}]',
        color: 'blue',
        variant: 'solid',
      })
      if (!createResult.success) return { error: createResult.error }
      const cardId = createResult.data.id

      const softDeleteResult = api.cards.softDelete(cardId)
      if (!softDeleteResult.success) return { error: softDeleteResult.error }

      const trashResult = api.trash.list()
      if (!trashResult.success) return { error: trashResult.error }

      const trashItem = trashResult.data.find((i: any) => i.cardId === cardId)

      return {
        trashHasItem: !!trashItem,
        trashCardId: trashItem?.cardId,
        trashColor: trashItem?.color,
        trashVariant: trashItem?.variant,
        trashTitle: trashItem?.title,
        trashHasContent: !!trashItem?.content,
        trashCreatedAt: !!trashItem?.createdAt,
        trashExpiresAt: !!trashItem?.expiresAt,
        cardDeletedAt: !!createResult.data?.deletedAt || api.cards.get(cardId)?.data?.deletedAt !== undefined,
      }
    })

    expect(testResult.trashHasItem).toBe(true)
    expect(testResult.trashCardId).toBeTruthy()
    expect(testResult.trashColor).toBe('blue')
    expect(testResult.trashVariant).toBe('solid')
    expect(testResult.trashHasContent).toBe(true)
    expect(testResult.trashCreatedAt).toBe(true)
    expect(testResult.trashExpiresAt).toBe(true)
  })

  test('恢复卡片后 deletedAt 清除且 trashStore 项移除', async ({ page }) => {
    await page.goto('/')
    await setupDemoMode(page)

    const testResult = await page.evaluate(() => {
      const api = (window as any).alphabaseAPI

      const createResult = api.cards.create({
        content: '[{"type":"heading","props":{"level":2},"content":[{"type":"text","text":"恢复测试"}]}]',
        color: 'pink',
        variant: 'outline',
      })
      if (!createResult.success) return { error: createResult.error }
      const cardId = createResult.data.id

      api.cards.update(cardId, {
        title: '恢复测试',
        enforceInitialHeading: true,
        fixedHeight: true,
      })

      api.cards.softDelete(cardId)

      const restoreResult = api.cards.restore(cardId)
      if (!restoreResult.success) return { error: restoreResult.error }

      const cardAfter = api.cards.get(cardId).data
      const trashAfter = api.trash.list().data
      const trashItemForCard = trashAfter.find((i: any) => i.cardId === cardId)

      return {
        cardExists: !!cardAfter,
        deletedAtCleared: cardAfter?.deletedAt === undefined,
        colorPreserved: cardAfter?.color === 'pink',
        variantPreserved: cardAfter?.variant === 'outline',
        titlePreserved: cardAfter?.title === '恢复测试',
        enforceInitialHeadingPreserved: cardAfter?.enforceInitialHeading === true,
        fixedHeightPreserved: cardAfter?.fixedHeight === true,
        trashItemRemoved: !trashItemForCard,
      }
    })

    expect(testResult.cardExists).toBe(true)
    expect(testResult.deletedAtCleared).toBe(true)
    expect(testResult.colorPreserved).toBe(true)
    expect(testResult.variantPreserved).toBe(true)
    expect(testResult.titlePreserved).toBe(true)
    expect(testResult.enforceInitialHeadingPreserved).toBe(true)
    expect(testResult.fixedHeightPreserved).toBe(true)
    expect(testResult.trashItemRemoved).toBe(true)
  })

  test('永久删除后卡片和回收站记录均移除', async ({ page }) => {
    await page.goto('/')
    await setupDemoMode(page)

    const testResult = await page.evaluate(() => {
      const api = (window as any).alphabaseAPI

      const createResult = api.cards.create({
        content: '[]',
        color: 'green',
        variant: 'glass',
      })
      if (!createResult.success) return { error: createResult.error }
      const cardId = createResult.data.id

      api.cards.softDelete(cardId)

      api.trash.permanentDelete(cardId)

      const cardAfter = api.cards.get(cardId).data
      const trashAfter = api.trash.list().data
      const trashItemForCard = trashAfter.find((i: any) => i.cardId === cardId)

      return {
        cardGone: !cardAfter,
        trashGone: !trashItemForCard,
      }
    })

    expect(testResult.cardGone).toBe(true)
    expect(testResult.trashGone).toBe(true)
  })

  test('取消清空保留回收站，确认后仅永久删除已回收卡片', async ({ page }) => {
    await page.goto('/')
    await setupDemoMode(page)

    const deletedTitles = ['清空测试卡片甲', '清空测试卡片乙']
    const normalTitle = '清空测试保留卡片'
    const { deletedIds, normalId } = await page.evaluate(({ deletedTitles, normalTitle }) => {
      const api = window.alphabaseAPI
      const createCard = (title: string) => {
        const result = api.cards.create({ title, content: '[]' })
        if (!result.success || !result.data) throw new Error(result.error)
        return result.data.id
      }

      const deletedIds = deletedTitles.map(createCard)
      const normalId = createCard(normalTitle)
      for (const cardId of deletedIds) {
        const result = api.cards.softDelete(cardId)
        if (!result.success) throw new Error(result.error)
      }
      return { deletedIds, normalId }
    }, { deletedTitles, normalTitle })

    const readCardAndTrashState = () => page.evaluate(({ deletedIds, normalId }) => {
      const api = window.alphabaseAPI
      const trash = api.trash.list()
      if (!trash.success || !trash.data) throw new Error(trash.error)
      return {
        trashedCards: deletedIds.map(id => {
          const card = api.cards.get(id).data
          return card ? Boolean(card.deletedAt) : null
        }),
        trashRecordIds: trash.data.map(item => item.cardId),
        normalCardTitle: api.cards.get(normalId).data?.title,
      }
    }, { deletedIds, normalId })

    const openSidebar = page.getByRole('button', { name: '打开左侧面板' })
    if (await openSidebar.isVisible()) await openSidebar.click()
    await page.getByRole('button', { name: '回收站', exact: true }).click()
    const trashPanel = page.getByRole('dialog', { name: '回收站' })
    for (const title of deletedTitles) await expect(trashPanel.getByText(title)).toBeVisible()

    const clearTrash = trashPanel.getByRole('button', { name: '清空回收站' })
    await Promise.all([
      page.waitForEvent('dialog').then(dialog => dialog.dismiss()),
      clearTrash.click(),
    ])
    for (const title of deletedTitles) await expect(trashPanel.getByText(title)).toBeVisible()
    const afterCancel = await readCardAndTrashState()
    expect(afterCancel.trashedCards).toEqual([true, true])
    expect(afterCancel.trashRecordIds).toEqual(expect.arrayContaining(deletedIds))
    expect(afterCancel.normalCardTitle).toBe(normalTitle)

    await Promise.all([
      page.waitForEvent('dialog').then(dialog => dialog.accept()),
      clearTrash.click(),
    ])
    await expect(trashPanel.getByText('回收站为空')).toBeVisible()
    await expect(clearTrash).toBeHidden()
    await expect.poll(readCardAndTrashState).toEqual({
      trashedCards: [null, null],
      trashRecordIds: [],
      normalCardTitle: normalTitle,
    })
  })
})
