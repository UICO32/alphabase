import { expect, test } from '@playwright/test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTempWorkspace, installTestWorkspaceFs } from './helpers/testWorkspace'

test('100 张卡片连续缩放时保持预览稳定，远景不切换点阵', async ({ page }) => {
  const root = createTempWorkspace('abase-zoom-')
  try {
    for (const dir of ['cards', 'boards', 'trash']) mkdirSync(join(root, dir), { recursive: true })
    const write = (name: string, data: unknown) => writeFileSync(join(root, name), JSON.stringify(data))
    const nodes = Array.from({ length: 100 }, (_, i) => {
      const id = 'card-' + i
      const blocks = Array.from({ length: 5 }, (_, j) => ({
        type: !j && i % 2 ? 'heading' : 'paragraph',
        content: [{ type: 'text', text: '缩放预览示例 ' + i + ' LongWord'.repeat(5), styles: {} }],
      }))
      write('cards/' + id + '.json', { id, content: JSON.stringify(blocks), color: 'white', createdAt: 1 })
      return { id, type: 'card', position: { x: (i % 10) * 340, y: Math.floor(i / 10) * 300 }, data: { cardId: id, color: 'white' } }
    })
    write('boards/_manifest.json', { boards: [{ id: 'main', name: '缩放', createdAt: 1 }] })
    write('boards/main.json', { version: 2, viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [] })
    await installTestWorkspaceFs(page, root)
    await page.goto('/')
    await expect(page.locator('.react-flow__node').first()).toBeVisible({ timeout: 25000 })
    await expect(page.locator('#splash')).toHaveCount(0)
    const flow = page.locator('.react-flow').first()
    const timings = await flow.evaluate(async el => {
      const frames: number[] = []
      const panels = ['.glass-card.fixed', '.workspace-chrome-strip-top'].map(selector => document.querySelector(selector)!)
      const readBlur = () => panels.map(panel => getComputedStyle(panel).backdropFilter).join('|')
      const blur = readBlur()
      let movingBlur = ''
      const tick = () => new Promise<number>(resolve => requestAnimationFrame(resolve))
      let last = await tick()
      for (let i = 0; i < 60; i++) {
        el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 600, clientY: 360, deltaY: 46 }))
        const now = await tick()
        if (i === 30) movingBlur = readBlur()
        frames.push(now - last)
        last = now
      }
      frames.sort((a, b) => a - b)
      return {
        blur, movingBlur, fps: 60000 / frames.reduce((a, b) => a + b),
        p95: frames[56], max: frames[59], mounted: el.querySelectorAll('.react-flow__node').length,
      }
    })
    console.log('zoom sample', JSON.stringify(timings))
    expect(timings.mounted).toBe(100)
    expect(timings.blur.split('|').every(value => value.includes('blur('))).toBe(true)
    expect(timings.movingBlur).toBe(timings.blur)
    await expect(page.locator('[data-zoom-preview-visible="true"]').first()).toBeVisible()
    await expect(page.locator('.density-overview-enabled, .density-overview-layer')).toHaveCount(0)
    await expect(page.locator('.zoom-preview').first()).toBeVisible()
    const viewport = page.locator('.react-flow__viewport').first()
    await expect.poll(() => viewport.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeLessThan(0.15)
    await expect(page.locator('.zoom-preview-text')).toHaveCount(100)
    // 缩略图态直接隐藏描边（80ms 过渡后生效）。
    await expect.poll(() => page.locator('.card-node-default').first().evaluate(el => getComputedStyle(el).boxShadow)).toBe('none')
    const readLayout = () => page.locator('.zoom-preview-text').evaluateAll(elements => elements.map(el => {
      const outer = el.parentElement!.getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return {
        id: el.closest('.react-flow__node')?.getAttribute('data-id'),
        title: el.getAttribute('data-title'),
        font: style.fontSize,
        lines: el.clientHeight / parseFloat(style.lineHeight),
        fits: rect.top >= outer.top && rect.bottom <= outer.bottom && rect.left >= outer.left && rect.right <= outer.right,
      }
    }).sort((a, b) => String(a.id).localeCompare(String(b.id))))
    const layout = await readLayout()
    expect(layout.filter(item => item.title === 'true')).toHaveLength(50)
    expect(layout.every(item => item.fits && Math.abs(item.lines - Math.round(item.lines)) < 0.03 && item.lines <= 3.03)).toBe(true)
    await flow.dispatchEvent('wheel', { deltaY: -220, clientX: 600, clientY: 360 })
    await expect.poll(() => viewport.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeGreaterThan(0.14)
    await expect.poll(() => viewport.evaluate(el => el.style.willChange)).toBe('')
    expect(await readLayout()).toEqual(layout)
    await flow.dispatchEvent('wheel', { deltaY: -2800, clientX: 600, clientY: 360 })
    await expect(page.locator('.zoom-preview')).toHaveCount(0)
    await expect(page.locator('.card-preview-content').first()).toBeVisible()
    // 回到正文（无缩略图）后描边恢复，且整个过程中不隐藏。
    await expect.poll(() => page.locator('.card-node-default').first().evaluate(el => getComputedStyle(el).boxShadow)).not.toBe('none')

    // 按钮缩放停在固定档位，而不是任意倍率。
    await page.getByRole('button', { name: '放大' }).click()
    await expect.poll(() => viewport.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBe(2)
    await page.getByRole('button', { name: '缩小' }).click()
    await expect.poll(() => viewport.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBe(1)
    // 手势结束后描边反算必须补上：流内宽度 × 缩放 = 屏幕 1px。
    await expect.poll(() => page.locator('.card-node-default').first().evaluate(el => {
      const zoom = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a
      return Number((el as HTMLElement).style.getPropertyValue('--card-inv-zoom')) * zoom
    })).toBeCloseTo(1, 1)

  } finally {
    await page.close()
    rmSync(root, { recursive: true, force: true })
  }
})
