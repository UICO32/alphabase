import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CURRENT_INDEX_VERSION, CURRENT_MODEL_VERSION, EmbeddingService } from './EmbeddingService'
import { extractEmbeddingText } from './textExtractor'

const tempPaths: string[] = []

function vectorStore(docs: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    indexVersion: CURRENT_INDEX_VERSION,
    modelVersion: CURRENT_MODEL_VERSION,
    dimensions: 512,
    docs,
    ...overrides,
  }
}

afterEach(() => {
  for (const path of tempPaths.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('EmbeddingService passage index', () => {
  function workspace() {
    const path = mkdtempSync(join(tmpdir(), 'abase-embedding-passages-'))
    tempPaths.push(path)
    const vectorsPath = join(path, '.vectors')
    mkdirSync(vectorsPath)
    mkdirSync(join(path, 'cards'))
    return { path, vectorsPath, cardPath: join(path, 'cards', 'card1.json') }
  }

  function document(first = 'Opening paragraph', second = 'Search target') {
    return JSON.stringify([
      { id: 'first', type: 'paragraph', content: [{ type: 'text', text: first }] },
      { id: 'second', type: 'paragraph', content: [{ type: 'text', text: second }] },
    ])
  }

  function mockModel(service: EmbeddingService) {
    const mock = service as unknown as {
      session: object
      tokenizer: object
      encodeText: (text: string) => Promise<number[]>
      encodeBatch: (texts: string[], query?: boolean) => Promise<number[][]>
    }
    mock.session = {}
    mock.tokenizer = {}
    return {
      encodeText: vi.spyOn(mock, 'encodeText').mockResolvedValue([0, 1]),
      encodeBatch: vi.spyOn(mock, 'encodeBatch').mockImplementation(async (texts) => (
        texts.map(text => (text === 'Search target' || text === 'target') ? [1, 0] : [0, 1])
      )),
    }
  }

  it('saves a workspace batch once and rejects stale workspace requests', async () => {
    const { path, cardPath } = workspace()
    const card = JSON.stringify({ title: 'Card title', content: document() })
    writeFileSync(cardPath, card)
    writeFileSync(join(path, 'cards', 'card2.json'), card)
    const service = new EmbeddingService()
    await service.init(path, join(path, 'missing-model'))
    mockModel(service)
    const save = vi.spyOn(service as unknown as { saveChanges(): void }, 'saveChanges')
    await expect(service.indexCards(path, ['card1', 'card2'])).resolves.toEqual([
      { success: true, changed: true }, { success: true, changed: true },
    ])
    expect(save).toHaveBeenCalledTimes(1)
    await expect(service.indexCards(join(path, 'other'), ['card1'])).rejects.toThrow()
  })

  it('backfills legacy cards, restores persisted matches, and re-encodes only edited passages', async () => {
    const { path, vectorsPath, cardPath } = workspace()
    const card = { title: 'Card title', content: document() }
    const writeCard = () => writeFileSync(cardPath, JSON.stringify(card))
    writeCard()
    const cached = vectorStore({ card1: {
      id: 'card1', vector: [0, 1], fields: { title: card.title, modality: 'text' },
      contentHash: createHash('sha256').update(extractEmbeddingText(card.content, card.title)).digest('hex'),
    } })
    const cardIndexPath = join(vectorsPath, 'vectors.json')
    writeFileSync(cardIndexPath, JSON.stringify(cached))

    const service = new EmbeddingService()
    await service.init(path, join(path, 'missing-model'))
    const model = mockModel(service)
    expect(await service.indexAll()).toMatchObject({ newIndexed: 0, skipped: 1, indexedCount: 1 })
    expect(model.encodeText).not.toHaveBeenCalled()
    expect(model.encodeBatch).toHaveBeenCalledTimes(1)
    expect(model.encodeBatch).toHaveBeenCalledWith(['Opening paragraph', 'Search target'])
    expect(readFileSync(cardIndexPath, 'utf-8')).toBe(JSON.stringify(cached))

    const restarted = new EmbeddingService()
    await restarted.init(path, join(path, 'missing-model'))
    const restartedModel = mockModel(restarted)
    expect(await restarted.searchByText('target')).toEqual([{
      cardId: 'card1', score: 1, modality: 'text',
      matches: [{ blockId: 'second', text: 'Search target', score: 1 }],
    }])
    expect(await restarted.search('card1')).toEqual([])
    restartedModel.encodeBatch.mockClear()

    card.content = document('Edited opening')
    writeCard()
    expect(await restarted.indexCard('card1')).toEqual({ indexed: true, changed: true })
    expect(restartedModel.encodeBatch).toHaveBeenCalledTimes(1)
    expect(restartedModel.encodeBatch).toHaveBeenCalledWith(['Edited opening'])
    expect(restartedModel.encodeText).toHaveBeenCalledTimes(1)
    expect(await restarted.indexCard('card1')).toEqual({ indexed: true, changed: false })
    expect(restartedModel.encodeBatch).toHaveBeenCalledTimes(1)

    expect(restarted.removeVector('card1')).toBe(true)
    expect(await restarted.searchByText('target')).toEqual([])
    expect(JSON.parse(readFileSync(join(vectorsPath, 'paragraphs.json'), 'utf-8')).docs).toEqual({})
  })

  it('discards passage inference after cancellation or a workspace switch', async () => {
    const first = workspace()
    const second = workspace()
    writeFileSync(first.cardPath, JSON.stringify({ title: 'Old workspace', content: document() }))
    const service = new EmbeddingService()
    await service.init(first.path, join(first.path, 'missing-model'))
    const model = mockModel(service)

    async function duringInference(action: () => void | Promise<unknown>) {
      let release: (vectors: number[][]) => void = () => {}
      let started: () => void = () => {}
      const waiting = new Promise<void>(resolve => { started = resolve })
      model.encodeBatch.mockImplementationOnce(() => new Promise(resolve => {
        release = resolve
        started()
      }))
      const indexing = service.indexAll()
      await waiting
      await action()
      release([[0, 1], [1, 0]])
      expect(await indexing).toMatchObject({ indexedCount: 0, newIndexed: 0 })
      expect(await service.searchByText('target')).toEqual([])
    }

    await duringInference(() => service.cancel())
    await duringInference(() => service.init(second.path, join(second.path, 'missing-model')))
  })

  it('keeps card vectors on a passage error and removes passages for empty or deleted cards', async () => {
    const { path, vectorsPath, cardPath } = workspace()
    const card = { title: '', content: document() }
    writeFileSync(cardPath, JSON.stringify(card))
    const service = new EmbeddingService()
    await service.init(path, join(path, 'missing-model'))
    const model = mockModel(service)
    model.encodeBatch.mockRejectedValueOnce(new Error('Batch inference failed'))
    model.encodeBatch.mockRejectedValueOnce(new Error('Passage inference failed'))

    await expect(service.indexCard('card1')).rejects.toThrow('Passage inference failed')
    expect(service.getStatus().docCount).toBe(1)
    expect(await service.indexCard('card1')).toEqual({ indexed: true, changed: true })
    expect(model.encodeText).toHaveBeenCalledTimes(1)
    expect(model.encodeBatch.mock.calls).toEqual([
      [['Opening paragraph', 'Search target']],
      [['Opening paragraph']],
      [['Opening paragraph']],
      [['Search target']],
    ])

    writeFileSync(cardPath, JSON.stringify({ ...card, content: '' }))
    expect(await service.indexCard('card1')).toEqual({ indexed: false, changed: true, reason: 'empty' })
    expect(await service.searchByText('target')).toEqual([])

    writeFileSync(cardPath, JSON.stringify(card))
    await service.indexCard('card1')
    rmSync(cardPath)
    expect(await service.indexAll()).toMatchObject({ totalCards: 0, indexedCount: 0, removed: 1 })
    expect(JSON.parse(readFileSync(join(vectorsPath, 'paragraphs.json'), 'utf-8')).docs).toEqual({})
  })
})

describe('EmbeddingService native runtime boundary', () => {
  it('requires the ONNX graph and tokenizer before reporting the model available', () => {
    const modelDir = mkdtempSync(join(tmpdir(), 'abase-model-'))
    tempPaths.push(modelDir)
    const service = new EmbeddingService()
    ;(service as unknown as { modelDir: string }).modelDir = modelDir

    writeFileSync(join(modelDir, 'model.onnx'), 'model')
    expect(service.isModelAvailable()).toBe(false)

    writeFileSync(join(modelDir, 'vocab.txt'), '[PAD]\n[UNK]\n[CLS]\n[SEP]\n')
    expect(service.isModelAvailable()).toBe(true)
  })

  it('can load cached-vector services without loading onnxruntime-node', () => {
    const service = new EmbeddingService()

    expect(service.getStatus()).toMatchObject({
      initialized: false,
      initializationError: null,
      docCount: 0,
    })
  })

  it('keeps cached-vector clustering available when no native model can initialize', async () => {
    const workspacePath = mkdtempSync(join(tmpdir(), 'abase-embedding-'))
    tempPaths.push(workspacePath)
    const vectorsPath = join(workspacePath, '.vectors')
    mkdirSync(vectorsPath, { recursive: true })
    writeFileSync(join(vectorsPath, 'vectors.json'), JSON.stringify(vectorStore({
        card1: {
          id: 'card1',
          vector: [1, 0],
          fields: { title: 'Cached card' },
          contentHash: 'cached',
        },
    })))

    const service = new EmbeddingService()
    await service.init(workspacePath, join(workspacePath, 'missing-model'))
    const result = await service.cluster(2)

    expect(service.getStatus().docCount).toBe(1)
    expect(result.orphanCards).toContain('card1')

    const first = service.cluster()
    expect(service.removeVector('card1')).toBe(true)
    const next = service.cluster()
    const [a, b] = await Promise.all([first, next])
    expect(a).toBe(b)
    expect(a.orphanCards).toEqual([])
  })

  it('removes a stale vector when a card no longer has indexable text', async () => {
    const workspacePath = mkdtempSync(join(tmpdir(), 'abase-embedding-'))
    tempPaths.push(workspacePath)
    const vectorsPath = join(workspacePath, '.vectors')
    const cardsPath = join(workspacePath, 'cards')
    mkdirSync(vectorsPath, { recursive: true })
    mkdirSync(cardsPath, { recursive: true })
    writeFileSync(join(vectorsPath, 'vectors.json'), JSON.stringify(vectorStore({
      card1: { id: 'card1', vector: [1, 0], fields: { title: 'Old title' }, contentHash: 'stale' },
    })))
    writeFileSync(join(cardsPath, 'card1.json'), JSON.stringify({ id: 'card1', title: '', content: '' }))

    const service = new EmbeddingService()
    await service.init(workspacePath, join(workspacePath, 'missing-model'))
    ;(service as unknown as { session: object }).session = {}
    ;(service as unknown as { tokenizer: object }).tokenizer = {}

    const result = await service.indexCard('card1')

    expect(result).toEqual({ indexed: false, changed: true, reason: 'empty' })
    expect(service.getStatus().docCount).toBe(0)
  })

  it('reports title-only, empty, and failed cards during reconciliation', async () => {
    const workspacePath = mkdtempSync(join(tmpdir(), 'abase-embedding-'))
    tempPaths.push(workspacePath)
    const vectorsPath = join(workspacePath, '.vectors')
    const cardsPath = join(workspacePath, 'cards')
    mkdirSync(vectorsPath, { recursive: true })
    mkdirSync(cardsPath, { recursive: true })
    writeFileSync(join(vectorsPath, 'vectors.json'), JSON.stringify(vectorStore({
      empty: { id: 'empty', vector: [1, 0], fields: { title: 'Stale' }, contentHash: 'stale' },
    })))
    writeFileSync(join(cardsPath, 'title-only.json'), JSON.stringify({ id: 'title-only', title: 'Useful title', content: '' }))
    writeFileSync(join(cardsPath, 'empty.json'), JSON.stringify({ id: 'empty', title: '', content: '' }))
    writeFileSync(join(cardsPath, 'broken.json'), '{')

    const service = new EmbeddingService()
    await service.init(workspacePath, join(workspacePath, 'missing-model'))
    ;(service as unknown as { session: object }).session = {}
    ;(service as unknown as { tokenizer: object }).tokenizer = {}
    const encodeText = vi.fn().mockResolvedValue([0.5, 0.5])
    ;(service as unknown as { encodeText: typeof encodeText }).encodeText = encodeText
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const result = await service.indexAll()

      expect(result).toMatchObject({
        totalCards: 3,
        indexedCount: 1,
        newIndexed: 1,
        empty: 1,
        failed: 1,
        removed: 1,
      })
      expect(encodeText).toHaveBeenCalledWith('Useful title')

      const secondResult = await service.indexAll()
      expect(secondResult).toMatchObject({ newIndexed: 0, skipped: 1, empty: 1, failed: 1 })
      expect(encodeText).toHaveBeenCalledTimes(1)

      const saved = JSON.parse(readFileSync(join(vectorsPath, 'vectors.json'), 'utf-8'))
      expect(saved).toMatchObject({
        indexVersion: CURRENT_INDEX_VERSION,
        modelVersion: CURRENT_MODEL_VERSION,
        dimensions: 512,
      })
      expect(saved.docs['title-only'].contentHash).toMatch(/^[a-f0-9]{64}$/)
    } finally {
      warn.mockRestore()
    }
  })

  it('reuses vectors by content hash even when a workspace file is rewritten', async () => {
    const workspacePath = mkdtempSync(join(tmpdir(), 'abase-embedding-'))
    tempPaths.push(workspacePath)
    const cardsPath = join(workspacePath, 'cards')
    mkdirSync(cardsPath, { recursive: true })
    const cardPath = join(cardsPath, 'card1.json')
    const cardJson = JSON.stringify({ id: 'card1', title: 'Same title', content: 'Same body' })
    writeFileSync(cardPath, cardJson)

    const service = new EmbeddingService()
    await service.init(workspacePath, join(workspacePath, 'missing-model'))
    ;(service as unknown as { session: object }).session = {}
    ;(service as unknown as { tokenizer: object }).tokenizer = {}
    const encodeText = vi.fn().mockResolvedValue([0.5, 0.5])
    ;(service as unknown as { encodeText: typeof encodeText }).encodeText = encodeText

    expect(await service.indexAll()).toMatchObject({ newIndexed: 1, skipped: 0 })
    writeFileSync(cardPath, cardJson)
    expect(await service.indexAll()).toMatchObject({ newIndexed: 0, skipped: 1 })
    expect(encodeText).toHaveBeenCalledTimes(1)
  })

  it('skips incremental card indexing when normalized content is unchanged', async () => {
    const workspacePath = mkdtempSync(join(tmpdir(), 'abase-embedding-'))
    tempPaths.push(workspacePath)
    const cardsPath = join(workspacePath, 'cards')
    mkdirSync(cardsPath, { recursive: true })
    writeFileSync(join(cardsPath, 'card1.json'), JSON.stringify({ id: 'card1', title: 'Same title', content: 'Same body' }))

    const service = new EmbeddingService()
    await service.init(workspacePath, join(workspacePath, 'missing-model'))
    ;(service as unknown as { session: object }).session = {}
    ;(service as unknown as { tokenizer: object }).tokenizer = {}
    const encodeText = vi.fn().mockResolvedValue([0.5, 0.5])
    ;(service as unknown as { encodeText: typeof encodeText }).encodeText = encodeText

    expect(await service.indexCard('card1')).toEqual({ indexed: true, changed: true })
    expect(await service.indexCard('card1')).toEqual({ indexed: true, changed: false })
    expect(encodeText).toHaveBeenCalledTimes(1)
  })

  it('rebuilds cached vectors when the model metadata is incompatible', async () => {
    const workspacePath = mkdtempSync(join(tmpdir(), 'abase-embedding-'))
    tempPaths.push(workspacePath)
    const vectorsPath = join(workspacePath, '.vectors')
    const cardsPath = join(workspacePath, 'cards')
    mkdirSync(vectorsPath, { recursive: true })
    mkdirSync(cardsPath, { recursive: true })
    writeFileSync(join(cardsPath, 'card1.json'), JSON.stringify({ id: 'card1', title: 'Same title' }))
    writeFileSync(join(vectorsPath, 'vectors.json'), JSON.stringify(vectorStore({
      card1: { id: 'card1', vector: [1, 0], fields: { title: 'Same title' }, contentHash: 'same' },
    }, { modelVersion: 'old-model' })))

    const service = new EmbeddingService()
    await service.init(workspacePath, join(workspacePath, 'missing-model'))
    ;(service as unknown as { session: object }).session = {}
    ;(service as unknown as { tokenizer: object }).tokenizer = {}
    const encodeText = vi.fn().mockResolvedValue([0.5, 0.5])
    ;(service as unknown as { encodeText: typeof encodeText }).encodeText = encodeText

    expect(service.getStatus().docCount).toBe(0)
    expect(await service.indexAll()).toMatchObject({ newIndexed: 1, skipped: 0 })
    expect(encodeText).toHaveBeenCalledTimes(1)
  })

  it('大规模聚类保持在交互预算内且不丢卡片', async () => {
    // 回归基线：640 张 512 维向量原先的字符串键 Map 实现在主进程跑 8.2s，
    // 删除/编辑卡片都会触发，期间所有 IPC 停摆（表现为卡死数秒）。
    // 判定标准：同规模下 < 3s，且每张卡恰好出现在 clusters 或 orphanCards 中一次。
    const CARD_COUNT = 640
    const DIMENSIONS = 512
    const workspacePath = mkdtempSync(join(tmpdir(), 'abase-embedding-'))
    tempPaths.push(workspacePath)
    const vectorsPath = join(workspacePath, '.vectors')
    mkdirSync(vectorsPath, { recursive: true })

    let seed = 20261119
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0xffffffff
    }
    const groupCenters = Array.from({ length: 4 }, () =>
      Array.from({ length: DIMENSIONS }, () => random() * 2 - 1),
    )
    const docs: Record<string, unknown> = {}
    for (let index = 0; index < CARD_COUNT; index += 1) {
      const center = groupCenters[index % groupCenters.length]
      const cardId = `card${index}`
      docs[cardId] = {
        id: cardId,
        vector: center.map(value => value + (random() - 0.5) * 0.25),
        fields: { title: `Card ${index}` },
        contentHash: `hash-${index}`,
      }
    }
    writeFileSync(join(vectorsPath, 'vectors.json'), JSON.stringify(vectorStore(docs)))

    const service = new EmbeddingService()
    await service.init(workspacePath, join(workspacePath, 'missing-model'))

    const startedAt = performance.now()
    const pending = service.cluster(2)
    // 计算期间主线程仍能调度其他任务。
    const tick = await Promise.race([pending.then(() => 'blocked'), new Promise(resolve => setTimeout(() => resolve('tick'), 0))])
    expect(tick).toBe('tick')
    const result = await pending
    const elapsedMs = performance.now() - startedAt

    expect(elapsedMs, `640 张卡聚类耗时 ${Math.round(elapsedMs)}ms`).toBeLessThan(3000)
    expect(result.clusters.length).toBeGreaterThan(1)
    expect(result.clusters.length).toBeLessThanOrEqual(12)

    const membership = [
      ...result.clusters.flatMap(cluster => cluster.cardIds),
      ...result.orphanCards,
    ]
    expect(membership).toHaveLength(CARD_COUNT)
    expect(new Set(membership).size).toBe(CARD_COUNT)
    for (const cluster of result.clusters) {
      expect(Object.keys(cluster.cardSimilarities).sort()).toEqual([...cluster.cardIds].sort())
    }
  })
})
