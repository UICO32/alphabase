// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceSyncEngine } from './syncEngine'

const {
  mockWriteFile,
  mockDeleteFile,
  mockExists,
  mockMkdir,
  mockRename,
} = vi.hoisted(() => ({
  mockWriteFile: vi.fn().mockResolvedValue(undefined),
  mockDeleteFile: vi.fn().mockResolvedValue(undefined),
  mockExists: vi.fn().mockResolvedValue(true),
  mockMkdir: vi.fn().mockResolvedValue(undefined),
  mockRename: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../utils/workspace/fs', () => ({
  writeFile: mockWriteFile,
  deleteFile: mockDeleteFile,
  exists: mockExists,
  mkdir: mockMkdir,
  rename: mockRename,
}))

vi.mock('../stores/eventBus', () => {
  const mockEmit = vi.fn()
  const mockOn = vi.fn(() => vi.fn())
  return {
    emit: mockEmit,
    on: mockOn,
    useEventBus: { getState: () => ({ emit: mockEmit, on: mockOn }) },
  }
})

describe('WorkspaceSyncEngine', () => {
  let engine: WorkspaceSyncEngine

  beforeEach(async () => {
    // mockReset 而不只是 clearAllMocks：个别用例会注入阻塞/抛错实现，不能泄漏到后续用例。
    mockWriteFile.mockReset().mockResolvedValue(undefined)
    mockDeleteFile.mockReset().mockResolvedValue(undefined)
    mockExists.mockReset().mockResolvedValue(true)
    mockMkdir.mockReset().mockResolvedValue(undefined)
    mockRename.mockReset().mockResolvedValue(undefined)
    engine = new WorkspaceSyncEngine()
    await engine.init('/test-workspace')
  })

  afterEach(async () => {
    await engine.stop()
  })

  it('cleans up a new board after a manifest write fails and persists it on retry', async () => {
    const path = '/test-workspace/boards'
    const files = new Map<string, string>()
    mockExists.mockImplementation(async file => files.has(file))
    mockWriteFile.mockImplementation(async (file, content) => { files.set(file, content) })
    mockDeleteFile.mockImplementation(async file => { files.delete(file) })
    let failManifest = true
    mockRename.mockImplementation(async (from, to) => {
      if (failManifest && to === `${path}/_manifest.json`) throw new Error('manifest write failed')
      files.set(to, files.get(from)!)
      files.delete(from)
    })
    const snapshot = { version: 2 as const, nodes: [], edges: [], viewport: { x: 60, y: 60, zoom: 1 } }
    const board = { id: 'selected', name: '新画布', createdAt: 1, updatedAt: 1 }
    const getManifest = () => ({ boards: [board] })

    await expect(engine.persistNewBoard(board.id, snapshot, getManifest)).rejects.toThrow('manifest write failed')
    expect(files.size).toBe(0)
    await engine.flushAll()
    expect(files.size).toBe(0)

    failManifest = false
    await engine.persistNewBoard(board.id, snapshot, getManifest)
    expect(JSON.parse(files.get(`${path}/selected.json`)!)).toEqual(snapshot)
    expect(JSON.parse(files.get(`${path}/_manifest.json`)!)).toEqual(getManifest())
    expect(files.size).toBe(2)
  })

  describe('scheduleWriteCard', () => {
    it('writes cards via tmp file rename for atomic writes', async () => {
      engine.scheduleWriteCard({
        id: 'card-1',
        title: 'Test',
        color: 'white',
        content: '[]',
        createdAt: 1000,
      }, 100)

      await new Promise(r => setTimeout(r, 300))

      expect(mockWriteFile).toHaveBeenCalledWith(
        '/test-workspace/cards/card-1.json.tmp',
        expect.any(String),
      )
      expect(mockRename).toHaveBeenCalledWith(
        '/test-workspace/cards/card-1.json.tmp',
        '/test-workspace/cards/card-1.json',
      )
    })

    it('coalesces repeated writes so the last payload wins', async () => {
      engine.scheduleWriteCard({
        id: 'card-1', title: 'v1', color: 'white', content: '[]', createdAt: 1000,
      }, 100)
      engine.scheduleWriteCard({
        id: 'card-1', title: 'v2', color: 'white', content: '[]', createdAt: 1000,
      }, 100)

      await new Promise(r => setTimeout(r, 300))

      const writeCalls = mockWriteFile.mock.calls.filter(
        (c: string[]) => c[0].includes('card-1.json.tmp'),
      )
      expect(writeCalls.length).toBe(1)
      expect(JSON.parse(writeCalls[0][1]).title).toBe('v2')
    })
  })

  describe('scheduleDeleteCard', () => {
    it.each(['timer', 'flushAll', 'flushNow'])('keeps the last operation per path (%s)', async mode => {
      vi.useFakeTimers()
      try {
        const card = { id: 'a', title: '', color: 'white' as const, content: '[]', createdAt: 1 }
        engine.scheduleWriteCard(card)
        engine.scheduleDeleteCard('a')
        engine.scheduleWriteCard({ ...card, content: 'restored' })
        engine.scheduleDeleteCard('b')
        engine.scheduleWriteCard({ ...card, id: 'b' })
        engine.scheduleDeleteCard('b')
        if (mode === 'timer') await vi.advanceTimersByTimeAsync(500)
        if (mode === 'flushNow') engine.flushNow()
        await engine.flushAll()
        expect(mockWriteFile).toHaveBeenCalledTimes(1)
        expect(mockWriteFile).toHaveBeenCalledWith('/test-workspace/cards/a.json.tmp', expect.stringContaining('restored'))
        expect(mockDeleteFile).toHaveBeenCalledTimes(1)
        expect(mockDeleteFile).toHaveBeenCalledWith('/test-workspace/cards/b.json')
      } finally {
        vi.useRealTimers()
      }
    })

    it('deletes cards after debounce', async () => {
      engine.scheduleDeleteCard('card-1')

      await new Promise(r => setTimeout(r, 700))

      expect(mockDeleteFile).toHaveBeenCalledWith(
        '/test-workspace/cards/card-1.json',
      )
    })
  })

  describe('drag suppression', () => {
    it('skips board writes while dragging', async () => {
      engine.setDragging(true)
      engine.scheduleWriteBoard('board-1', {
        version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 },
      })

      await new Promise(r => setTimeout(r, 100))

      const boardWrites = mockWriteFile.mock.calls.filter(
        (c: string[]) => c[0].includes('board-1'),
      )
      expect(boardWrites.length).toBe(0)
    })

    it('flushes the latest suppressed board snapshot instead of dropping it', async () => {
      engine.setDragging(true)
      engine.scheduleWriteBoard('board-1', {
        version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 },
      }, 0)

      await engine.flushAll()

      // 拖拽中不按防抖排盘，但 flush（关闭窗口/切工作区）会写出最新快照。
      const boardWrites = mockWriteFile.mock.calls.filter(
        (c: string[]) => c[0].includes('board-1'),
      )
      expect(boardWrites.length).toBe(1)
    })

    it('flushes once with the drag-time snapshot when an older write is still pending', async () => {
      // 拖拽前已排队但还没触发的旧快照。
      engine.scheduleWriteBoard('board-1', {
        version: 2,
        nodes: [{ id: 'old', type: 'card', position: { x: 0, y: 0 }, data: {} }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      }, 5000)

      engine.setDragging(true)
      engine.scheduleWriteBoard('board-1', {
        version: 2,
        nodes: [{ id: 'new', type: 'card', position: { x: 40, y: 0 }, data: {} }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      })

      await engine.flushAll()

      // 同一画板只写一次，且写的是拖拽期间的最新快照（并行写入时旧快照不能后落盘覆盖）。
      const boardWrites = mockWriteFile.mock.calls.filter(
        (c: string[]) => c[0].includes('board-1.json.tmp'),
      )
      expect(boardWrites.length).toBe(1)
      expect(JSON.parse(boardWrites[0][1]).nodes[0].id).toBe('new')
    })

    it('does not write the suppressed snapshot after dragging stops without a new change', async () => {
      engine.setDragging(true)
      engine.scheduleWriteBoard('board-1', {
        version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 },
      }, 0)

      engine.setDragging(false)
      await new Promise(r => setTimeout(r, 100))

      const boardWrites = mockWriteFile.mock.calls.filter(
        (c: string[]) => c[0].includes('board-1'),
      )
      expect(boardWrites.length).toBe(0)
    })

    it('still writes cards while dragging', async () => {
      engine.setDragging(true)
      engine.scheduleWriteCard({
        id: 'card-1', title: 'Test', color: 'white', content: '[]', createdAt: 1000,
      }, 100)

      await new Promise(r => setTimeout(r, 300))

      expect(mockWriteFile).toHaveBeenCalled()
    })

    it('restores board writes after dragging stops', async () => {
      engine.setDragging(true)
      engine.setDragging(false)
      engine.scheduleWriteBoard('board-1', {
        version: 2, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 },
      }, 100)

      await new Promise(r => setTimeout(r, 300))

      const boardWrites = mockWriteFile.mock.calls.filter(
        (c: string[]) => c[0].includes('board-1'),
      )
      expect(boardWrites.length).toBe(1)
    })
  })

  describe('flushAll', () => {
    it('blocks snapshots on persistent failure and recovers when the disk is writable', async () => {
      mockRename.mockRejectedValue(new Error('disk full'))
      engine.scheduleWriteCard({ id: 'a', title: '', color: 'white', content: '[]', createdAt: 1 })
      await expect(engine.flushForSnapshot()).rejects.toThrow('未写入磁盘')
      mockRename.mockResolvedValue(undefined)
      await expect(engine.flushForSnapshot()).resolves.toBeUndefined()
      expect(mockRename).toHaveBeenCalledTimes(3)
    })
    it('retries a transient rename failure inside the same flush', async () => {
      mockRename.mockRejectedValueOnce(new Error('busy'))
      engine.scheduleWriteCard({ id: 'a', title: '', color: 'white', content: '[]', createdAt: 1 })
      await engine.flushAll()
      expect(mockRename).toHaveBeenCalledTimes(2)
      await engine.flushAll()
      expect(mockRename).toHaveBeenCalledTimes(2)
    })

    it('retains failed writes for the next flush but lets later deletions replace them', async () => {
      mockRename.mockRejectedValue(new Error('busy'))
      for (const id of ['a', 'b']) {
        engine.scheduleWriteCard({ id, title: '', color: 'white', content: '[]', createdAt: 1 })
      }
      await engine.flushAll()
      expect(mockRename).toHaveBeenCalledTimes(4)
      mockRename.mockClear().mockResolvedValue(undefined)
      engine.scheduleDeleteCard('b')
      await engine.flushAll()
      expect(mockRename).toHaveBeenCalledTimes(1)
      expect(mockRename).toHaveBeenCalledWith('/test-workspace/cards/a.json.tmp', '/test-workspace/cards/a.json')
      expect(mockDeleteFile).toHaveBeenCalledWith('/test-workspace/cards/b.json')
    })

    it('flushes every pending write immediately', async () => {
      engine.scheduleWriteCard({
        id: 'c1', title: 'A', color: 'white', content: '[]', createdAt: 1000,
      }, 5000)
      engine.scheduleWriteCard({
        id: 'c2', title: 'B', color: 'white', content: '[]', createdAt: 1000,
      }, 5000)

      await engine.flushAll()

      expect(mockWriteFile).toHaveBeenCalledTimes(2)
    })

    it('同一路径的并发写入被串行化，不会争用同一个 .tmp', async () => {
      // 真实故障：连续新建卡片时 addCard 里的 flushAll 与上一轮 flush 重叠，
      // 两次写都把内容写进 `_metadata.json.tmp`，先完成的 rename 把临时文件消费掉，
      // 后到的 rename 报 ENOENT（审计日志里 _metadata.json.tmp 的失败即此）。
      const events: string[] = []
      let releaseFirstWrite!: () => void
      const firstWriteBlocked = new Promise<void>((resolve) => { releaseFirstWrite = resolve })
      let markFirstWriteStarted!: () => void
      const firstWriteStarted = new Promise<void>((resolve) => { markFirstWriteStarted = resolve })

      let writeCount = 0
      mockWriteFile.mockImplementation(async () => {
        writeCount += 1
        events.push(`write:${writeCount}`)
        if (writeCount === 1) {
          markFirstWriteStarted()
          await firstWriteBlocked
        }
      })
      mockRename.mockImplementation(async () => {
        events.push('rename')
      })

      const metadata = (cardCount: number) => ({ version: 1 as const, cardCount, boardCount: 1, lastModified: 1 })

      engine.scheduleWriteMetadata(metadata(1), 5000)
      const firstFlush = engine.flushAll()
      await firstWriteStarted

      engine.scheduleWriteMetadata(metadata(2), 5000)
      const secondFlush = engine.flushAll()
      await Promise.resolve()

      // 第二次写必须排在第一次的 rename 之后：串行链未放行前不应再写临时文件
      expect(events.filter(event => event.startsWith('write:'))).toHaveLength(1)
      expect(events).not.toContain('rename')

      releaseFirstWrite()
      await Promise.all([firstFlush, secondFlush])

      expect(events).toEqual(['write:1', 'rename', 'write:2', 'rename'])
      const metadataWrites = mockWriteFile.mock.calls.map(call => JSON.parse(String(call[1])))
      expect(metadataWrites.map(data => data.cardCount)).toEqual([1, 2])
      expect(mockRename).toHaveBeenCalledTimes(2)
    })

    it('会等待 flush 之前已经开始的写入落盘', async () => {
      let releaseWrite!: () => void
      const writeBlocked = new Promise<void>((resolve) => { releaseWrite = resolve })
      let markWriteStarted!: () => void
      const writeStarted = new Promise<void>((resolve) => { markWriteStarted = resolve })

      mockWriteFile.mockImplementation(async () => {
        markWriteStarted()
        await writeBlocked
      })

      engine.scheduleWriteMetadata({ version: 1, cardCount: 1, boardCount: 1, lastModified: 1 }, 0)
      await writeStarted

      let settled = false
      const flush = engine.flushAll().then(() => { settled = true })
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(settled).toBe(false)

      releaseWrite()
      await flush
      expect(settled).toBe(true)
      expect(mockRename).toHaveBeenCalledTimes(1)
    })
  })

  describe('stop', () => {
    it('flushes pending writes and marks the engine as stopped', async () => {
      engine.scheduleWriteCard({
        id: 'c1', title: 'A', color: 'white', content: '[]', createdAt: 1000,
      }, 5000)

      await engine.stop()

      expect(mockWriteFile).toHaveBeenCalled()
      expect(engine.isRunning()).toBe(false)
    })
  })
})
