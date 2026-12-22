import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'fs'
import { Worker } from 'node:worker_threads'
import { cosineSimilarity } from './vectorMath'
import { createHash } from 'node:crypto'
import { join, basename } from 'path'
import type { InferenceSession } from 'onnxruntime-node'
import { extractEmbeddingText, type EmbeddingPassage } from './textExtractor'
import { imageAnchor, projectContent, splitPassages } from '../../src/content/projection'
import { inferTagSuggestions } from './tagSuggestions'
import { BertTokenizer } from './tokenizer'

// --- Constants ---
const EMBEDDING_DIMENSIONS = 512
const DEFAULT_THRESHOLD = 0.45
const VECTORS_DIR_NAME = '.vectors'
const MODEL_FILENAME = 'model.onnx'
const TOKENIZER_FILENAME = 'vocab.txt'
const MAX_SEQ_LENGTH = 512
const PASSAGE_BATCH_SIZE = 4
const MAX_PASSAGE_MATCHES = 3
const PARAGRAPH_INDEX_VERSION = 1
export const CURRENT_INDEX_VERSION = 4
export const CURRENT_MODEL_VERSION = 'tiny-embed-27m-int8-512'

// --- Error codes ---
export const EMBEDDING_ERRORS = {
  MODEL_MISSING: 'MODEL_MISSING',
  NOT_INITIALIZED: 'NOT_INITIALIZED',
  INIT_FAILED: 'INIT_FAILED',
  INDEXING_IN_PROGRESS: 'INDEXING_IN_PROGRESS',
} as const

function errorWithCause(message: string, cause: unknown) {
  const error = new Error(message) as Error & { cause?: unknown }
  error.cause = cause
  return error
}

// --- Types ---
export interface SearchResult {
  cardId: string
  score: number
  modality: string
  matches?: Array<EmbeddingPassage & { score: number }>
}

export interface IndexProgress {
  indexed: number
  skipped: number
  total: number
}

export interface IndexAllResult {
  totalCards: number
  indexedCount: number
  newIndexed: number
  skipped: number
  empty: number
  failed: number
  removed: number
}

export interface IndexCardResult {
  indexed: boolean
  changed: boolean
  reason?: 'empty' | 'missing'
}

export interface MetaInfo {
  lastIndexedAt: string
  cardCount: number
  modelId: string
  dimensions: number
  threshold: number
}

export interface VectorDoc {
  id: string
  vector: number[]
  fields: Record<string, string>
  contentHash: string
}

interface IndexStore<T> {
  indexVersion: number
  modelVersion: string
  dimensions: number
  docs: Record<string, T>
}

interface ParagraphVector extends EmbeddingPassage {
  contentHash: string
  vector: number[]
}

interface CardReconciliation extends IndexCardResult {
  cardEncoded: boolean
  cardRemoved: boolean
}

function createEmptyStore<T>(indexVersion: number): IndexStore<T> {
  return {
    indexVersion,
    modelVersion: CURRENT_MODEL_VERSION,
    dimensions: EMBEDDING_DIMENSIONS,
    docs: {},
  }
}

function loadIndex<T>(path: string, version: number): IndexStore<T> {
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<IndexStore<T>>
      if (parsed.indexVersion === version
        && parsed.modelVersion === CURRENT_MODEL_VERSION
        && parsed.dimensions === EMBEDDING_DIMENSIONS
        && parsed.docs && typeof parsed.docs === 'object' && !Array.isArray(parsed.docs)) {
        return parsed as IndexStore<T>
      }
    } catch {
      // The index can be rebuilt from the cards.
    }
  }
  return createEmptyStore<T>(version)
}

function saveIndex(path: string, store: IndexStore<unknown>): void {
  const tempPath = `${path}.tmp`
  writeFileSync(tempPath, JSON.stringify(store), 'utf-8')
  renameSync(tempPath, path)
}

function contentHash(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export interface TerrainCluster {
  id: string
  label: string
  centroid: number[]
  cardIds: string[]
  cohesion: number
  cardSimilarities: Record<string, number>
}

export interface ClusterResult {
  clusters: TerrainCluster[]
  orphanCards: string[]
  computedAt: number
}

export class EmbeddingService {
  suggestTags(workspacePath: string, ids: string[], tags: Record<string, string[]>) {
    if (this.cardsDir !== join(workspacePath, 'cards')) return {}
    return inferTagSuggestions(this.store.docs, ids, tags)
  }

  private session: InferenceSession | null = null
  private runtime: typeof import('onnxruntime-node') | null = null
  private tokenizer: BertTokenizer | null = null
  private store = createEmptyStore<VectorDoc>(CURRENT_INDEX_VERSION)
  private paragraphStore = createEmptyStore<ParagraphVector[]>(PARAGRAPH_INDEX_VERSION)
  private storeDirty = false
  private paragraphStoreDirty = false
  private pendingCards = new Map<string, symbol>()
  private passageBatchSize = PASSAGE_BATCH_SIZE
  modelLoaded: boolean = false
  private storePath: string = ''
  private vectorsDir: string = ''
  private modelDir: string = ''
  private cardsDir: string = ''
  private isIndexing: boolean = false
  private abortController: AbortController | null = null
  private threshold: number = DEFAULT_THRESHOLD
  private initializationError: string | null = null

  async init(workspacePath: string, modelDir?: string): Promise<{ modelLoaded: boolean; storeLoaded: boolean; docCount: number; totalCards: number }> {
    this.stopCluster()
    this.resetIndexing()
    this.passageBatchSize = PASSAGE_BATCH_SIZE
    this.initializationError = null
    this.cardsDir = join(workspacePath, 'cards')
    this.vectorsDir = join(workspacePath, VECTORS_DIR_NAME)
    this.modelDir = modelDir || join(workspacePath, '.embedding-model')
    this.storePath = join(this.vectorsDir, 'vectors.json')

    if (!existsSync(this.vectorsDir)) {
      mkdirSync(this.vectorsDir, { recursive: true })
    }

    let storeLoaded = false
    let docCount = 0
    try {
      this.store = loadIndex<VectorDoc>(this.storePath, CURRENT_INDEX_VERSION)
      this.paragraphStore = loadIndex<ParagraphVector[]>(this.paragraphStorePath, PARAGRAPH_INDEX_VERSION)
      this.storeDirty = false
      this.paragraphStoreDirty = false
      storeLoaded = true
      docCount = Object.keys(this.store.docs).length
    } catch {
      // No saved store yet
    }

    // Return immediately after store loads — model loads in background
    // Clustering only needs vectors, not the model
    this.loadModelInBackground()

    return { modelLoaded: false, storeLoaded, docCount, totalCards: this.getTotalCardCount() }
  }

  private loadModelInBackground(): void {
    this.loadModel()
      .then(() => {
        this.modelLoaded = true
        this.initializationError = null
      })
      .catch((error: unknown) => {
        this.modelLoaded = false
        this.initializationError = error instanceof Error ? error.message : String(error)
      })
  }

  private async loadModel(): Promise<void> {
    const modelPath = join(this.modelDir, MODEL_FILENAME)
    const tokenizerPath = join(this.modelDir, TOKENIZER_FILENAME)
    if (!existsSync(modelPath)) {
      throw new Error(EMBEDDING_ERRORS.MODEL_MISSING)
    }

    let runtime: typeof import('onnxruntime-node')
    try {
      runtime = await import('onnxruntime-node')
      this.runtime = runtime
    } catch (err) {
      this.runtime = null
      throw errorWithCause(
        `${EMBEDDING_ERRORS.INIT_FAILED}: native runtime load failed - ${(err as Error).message}`,
        err,
      )
    }

    try {
      this.tokenizer = new BertTokenizer(tokenizerPath, MAX_SEQ_LENGTH)
    } catch (err) {
      this.tokenizer = null
      throw errorWithCause(
        `${EMBEDDING_ERRORS.INIT_FAILED}: tokenizer load failed - ${(err as Error).message}`,
        err,
      )
    }

    try {
      this.session = await runtime.InferenceSession.create(modelPath, {
        executionProviders: ['cpu'],
      })
    } catch (err) {
      this.session = null
      throw errorWithCause(`${EMBEDDING_ERRORS.INIT_FAILED}: ${(err as Error).message}`, err)
    }
  }

  private get paragraphStorePath(): string {
    return join(this.vectorsDir, 'paragraphs.json')
  }

  private saveChanges(): void {
    try {
      if (this.paragraphStoreDirty) {
        saveIndex(this.paragraphStorePath, this.paragraphStore)
        this.paragraphStoreDirty = false
      }
    } finally {
      if (this.storeDirty) {
        saveIndex(this.storePath, this.store)
        this.storeDirty = false
      }
    }
  }

  private listCardIds(): string[] {
    if (!existsSync(this.cardsDir)) return []
    return readdirSync(this.cardsDir).filter(file => file.endsWith('.json')).map(file => basename(file, '.json'))
  }

  async indexAll(
    onProgress?: (done: number, total: number) => void,
  ): Promise<IndexAllResult> {
    if (this.isIndexing) throw new Error(EMBEDDING_ERRORS.INDEXING_IN_PROGRESS)
    if (!this.session || !this.tokenizer) throw new Error(EMBEDDING_ERRORS.NOT_INITIALIZED)

    this.isIndexing = true
    const controller = new AbortController()
    this.abortController = controller
    const store = this.store

    try {
      const cardIds = this.listCardIds()
      const totalCards = cardIds.length
      let newIndexed = 0
      let skipped = 0
      let empty = 0
      let failed = 0
      let removed = 0

      for (let i = 0; i < cardIds.length && !controller.signal.aborted; i++) {
        const cardId = cardIds[i]
        const hadCard = this.getCardVector(cardId) !== undefined
        try {
          const result = this.pendingCards.has(cardId) ? undefined : await this.reconcileCard(cardId, controller.signal)
          if (result?.cardRemoved) removed++
          if (result?.reason === 'empty') empty++
          else if (result?.cardEncoded) newIndexed++
          else if (result?.indexed) skipped++
        } catch (error) {
          failed++
          if (hadCard && !this.getCardVector(cardId)) removed++
          console.warn(`[embedding/indexAll] failed to index ${cardId}:`, error)
        }
        if (!controller.signal.aborted) onProgress?.(i + 1, totalCards)
      }

      if (this.abortController === controller) {
        if (!controller.signal.aborted) {
          removed += this.cleanStaleVectors(new Set(this.listCardIds()))
        }
        this.saveChanges()
      }

      return {
        totalCards,
        indexedCount: Object.keys(store.docs).length,
        newIndexed,
        skipped,
        empty,
        failed,
        removed,
      }
    } finally {
      if (this.abortController === controller) {
        this.isIndexing = false
        this.abortController = null
      }
    }
  }

  async indexCards(path: string, ids: string[]) {
    if (this.cardsDir !== join(path, 'cards') || !this.session || !this.tokenizer) {
      throw new Error(EMBEDDING_ERRORS.NOT_INITIALIZED)
    }
    const store = this.store
    const results: Array<{ success: boolean; changed?: boolean; error?: string }> = []
    try {
      for (const id of ids) {
        if (store !== this.store) throw new Error('Workspace changed')
        try {
          const result = await this.reconcileCard(id)
          results.push({ success: true, changed: result?.changed })
        } catch (error) {
          results.push({ success: false, error: String(error) })
        }
      }
      return results
    } finally {
      if (store === this.store && this.session) this.saveChanges()
    }
  }

  async indexCard(cardId: string): Promise<IndexCardResult> {
    if (!this.session || !this.tokenizer) throw new Error(EMBEDDING_ERRORS.NOT_INITIALIZED)

    const store = this.store
    try {
      const result = await this.reconcileCard(cardId)
      if (!result) return { indexed: store === this.store && !!this.getCardVector(cardId), changed: false }
      const { indexed, changed, reason } = result
      return { indexed, changed, ...(reason && { reason }) }
    } finally {
      if (store === this.store && this.session) this.saveChanges()
    }
  }

  private getCardVector(cardId: string): VectorDoc | undefined {
    return this.store.docs[cardId] ?? this.store.docs[`card_${cardId}`]
  }

  private async reconcileCard(cardId: string, signal?: AbortSignal): Promise<CardReconciliation | undefined> {
    const ticket = Symbol()
    this.pendingCards.set(cardId, ticket)
    const isCurrent = () => this.pendingCards.get(cardId) === ticket && !signal?.aborted
    const filePath = join(this.cardsDir, `${cardId}.json`)
    let raw: string | undefined
    let doc: VectorDoc | undefined
    let cardEncoded = false

    try {
      if (!existsSync(filePath)) return this.setCardIndex(cardId, undefined, [], false, 'missing')

      raw = readFileSync(filePath, 'utf-8')
      const card = JSON.parse(raw)
      const title = card.title ?? card.name ?? ''
      const content = card.content ?? ''
      const projection = projectContent(content)
      const imageBlocks: EmbeddingPassage[] = []
      if (projection.images.length) {
        const { readCachedMedia } = await import('../ocr')
        for (const media of new Set(projection.images.map(image => image.media))) {
          const cached = await readCachedMedia(join(this.cardsDir, '..'), media)
          if (!isCurrent()) return
          const text = cached?.lines.map(line => line.text).join('\n').trim()
          if (text) imageBlocks.push({ blockId: imageAnchor(media), text })
        }
      }
      // Image text is independently addressable. Only image-only cards need it as a card vector.
      const text = extractEmbeddingText(content, title) || imageBlocks.map(block => block.text).join('\n').slice(0, 500)
      const hash = text ? contentHash(text) : ''
      const old = this.getCardVector(cardId)
      if (text) {
        if (old?.contentHash === hash) {
          doc = old
        } else {
          const vector = await this.encodeText(text)
          if (!isCurrent()) return
          doc = { id: cardId, vector, fields: { title }, contentHash: hash }
          cardEncoded = true
        }
      }

      const passages = await this.encodePassages(
        splitPassages([...projection.blocks, ...imageBlocks]), this.paragraphStore.docs[cardId] ?? [], isCurrent,
      )
      if (!isCurrent() || !passages) return
      if (!existsSync(filePath)) return this.setCardIndex(cardId, undefined, [], false, 'missing')
      if (readFileSync(filePath, 'utf-8') !== raw) return
      return this.setCardIndex(cardId, doc, passages, cardEncoded, doc ? undefined : 'empty')
    } catch (error) {
      if (!isCurrent()) return
      // Keep a newer version if the file changed while encoding.
      if (raw === undefined || !existsSync(filePath)) {
        this.setCardIndex(cardId, undefined, [], false)
      } else if (readFileSync(filePath, 'utf-8') === raw) {
        this.setCardIndex(cardId, doc, [], cardEncoded)
      }
      throw error
    } finally {
      if (this.pendingCards.get(cardId) === ticket) this.pendingCards.delete(cardId)
    }
  }

  private async encodePassages(
    passages: EmbeddingPassage[], previous: ParagraphVector[], isCurrent: () => boolean,
  ): Promise<ParagraphVector[] | undefined> {
    const cached = new Map(previous.map(passage => [`${passage.blockId}:${passage.contentHash}`, passage]))
    const added: ParagraphVector[] = []
    const next = passages.map(passage => {
      const hash = contentHash(passage.text)
      const key = `${passage.blockId}:${hash}`
      const reusable = cached.get(key)
      if (reusable) return reusable
      const pending = { ...passage, contentHash: hash, vector: [] }
      cached.set(key, pending)
      added.push(pending)
      return pending
    })
    for (let offset = 0; offset < added.length;) {
      const batch = added.slice(offset, offset + this.passageBatchSize)
      try {
        const vectors = await this.encodeBatch(batch.map(passage => passage.text))
        if (!isCurrent()) return
        batch.forEach((passage, i) => { passage.vector = vectors[i] })
        offset += batch.length
      } catch (error) {
        if (!isCurrent()) return
        if (batch.length === 1) throw error
        this.passageBatchSize = 1
      }
    }
    return next
  }

  private setCardIndex(
    cardId: string, doc: VectorDoc | undefined, passages: ParagraphVector[], cardEncoded: boolean,
    reason?: IndexCardResult['reason'],
  ): CardReconciliation {
    const legacyId = `card_${cardId}`
    const cardChanged = doc !== this.store.docs[cardId] || !!this.store.docs[legacyId]
    if (cardChanged) {
      if (doc) this.store.docs[cardId] = doc.id === cardId ? doc : { ...doc, id: cardId }
      else delete this.store.docs[cardId]
      delete this.store.docs[legacyId]
      this.storeDirty = true
      this.vectorRevision++
    }

    const oldPassages = this.paragraphStore.docs[cardId] ?? []
    const passagesChanged = oldPassages.length !== passages.length
      || passages.some((passage, i) => passage !== oldPassages[i])
    if (passagesChanged) {
      if (passages.length) this.paragraphStore.docs[cardId] = passages
      else delete this.paragraphStore.docs[cardId]
      this.paragraphStoreDirty = true
    }

    return { indexed: !!doc, changed: cardChanged || passagesChanged, reason, cardEncoded, cardRemoved: !doc && cardChanged }
  }

  /**
   * Remove a deleted card from both indexes and prevent pending inference
   * from writing it back.
   */
  removeVector(cardId: string): boolean {
    this.pendingCards.delete(cardId)
    const { changed } = this.setCardIndex(cardId, undefined, [], false)
    this.saveChanges()
    return changed
  }

  private cleanStaleVectors(currentCardIds: Set<string>): number {
    const indexedIds = new Set([
      ...Object.keys(this.store.docs).map(id => id.replace(/^card_/, '')),
      ...Object.keys(this.paragraphStore.docs),
    ])
    let removed = 0
    for (const cardId of indexedIds) {
      if (currentCardIds.has(cardId)) continue
      this.pendingCards.delete(cardId)
      if (this.setCardIndex(cardId, undefined, [], false).cardRemoved) removed++
    }
    return removed
  }

  async search(cardId: string, topK: number = 20): Promise<SearchResult[]> {
    // Support both old (card_xxx) and new (xxx) key formats
    const doc = this.store.docs[cardId] || this.store.docs[`card_${cardId}`]
    if (!doc) return []

    const targetVector = doc.vector

    const scored = Object.values(this.store.docs)
      .filter(d => d !== doc)
      .map(d => ({
        cardId: d.id.replace(/^card_/, ''),
        score: cosineSimilarity(targetVector, d.vector),
        modality: d.fields.modality,
      }))
      .filter(r => r.score >= this.threshold)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)

    return scored
  }

  async searchByText(query: string, topK: number = 20): Promise<SearchResult[]> {
    if (!this.session) {
      throw new Error(EMBEDDING_ERRORS.NOT_INITIALIZED)
    }

    const store = this.store
    const [queryVector] = await this.encodeBatch([query])
    if (store !== this.store || !this.session) return []

    const results = new Map<string, SearchResult>()
    for (const doc of Object.values(store.docs)) {
      const cardId = doc.id.replace(/^card_/, '')
      const score = cosineSimilarity(queryVector, doc.vector)
      if (score >= this.threshold && score > (results.get(cardId)?.score ?? -Infinity)) {
        results.set(cardId, { cardId, score, modality: doc.fields.modality })
      }
    }

    for (const [cardId, passages] of Object.entries(this.paragraphStore.docs)) {
      const bestByBlock = new Map<string, NonNullable<SearchResult['matches']>[number]>()
      for (const { blockId, text, vector } of passages) {
        const score = cosineSimilarity(queryVector, vector)
        if (score >= this.threshold && score > (bestByBlock.get(blockId)?.score ?? -Infinity)) {
          bestByBlock.set(blockId, { blockId, text, score })
        }
      }
      const matches = [...bestByBlock.values()].sort((a, b) => b.score - a.score).slice(0, MAX_PASSAGE_MATCHES)
      if (!matches.length) continue

      const card = results.get(cardId)
      const doc = this.getCardVector(cardId)
      results.set(cardId, {
        cardId,
        score: Math.max(card?.score ?? -Infinity, matches[0].score),
        modality: doc ? doc.fields.modality : '',
        matches,
      })
    }

    return [...results.values()].sort((a, b) => b.score - a.score).slice(0, topK)
  }

  cancel(): void {
    if (this.abortController) {
      this.abortController.abort()
    }
  }

  private resetIndexing(): void {
    this.cancel()
    this.abortController = null
    this.isIndexing = false
    this.pendingCards.clear()
  }

  // --- Clustering ---

  // 同一时刻只保留一份距离矩阵。连续编辑/删除时丢弃旧版本，复用最新一次计算。
  private clusterJob?: { worker: Worker; size: number; result: Promise<ClusterResult> }
  private vectorRevision = 0

  private stopCluster(): void {
    const job = this.clusterJob
    this.clusterJob = undefined
    if (job) void job.worker.terminate()
  }

  async cluster(minClusterSize = 2, _clusterThreshold?: number): Promise<ClusterResult> {
    const active = this.clusterJob
    if (active) {
      if (active.size === minClusterSize) return active.result
      await active.result
      return this.cluster(minClusterSize)
    }
    const docs = Object.values(this.store.docs)
    if (!docs.length) return { clusters: [], orphanCards: [], computedAt: Date.now() }

    const revision = this.vectorRevision
    const entry = process.versions.electron
      ? join(__dirname.replace(/\.asar([/\\])/, '.asar.unpacked$1'), 'clusterWorker.cjs')
      : join(__dirname, 'clusterWorker.ts')
    const worker = new Worker(entry, { workerData: { docs, minClusterSize } })
    const result = new Promise<ClusterResult>((resolve, reject) => {
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', code => reject(new Error(`Clustering worker exited before returning a result (${code})`)))
    }).then(snapshot => {
      if (this.clusterJob?.worker !== worker) throw new Error('Clustering cancelled')
      this.clusterJob = undefined
      return revision === this.vectorRevision ? snapshot : this.cluster(minClusterSize)
    }).finally(() => {
      if (this.clusterJob?.worker === worker) this.clusterJob = undefined
    })
    this.clusterJob = { worker, size: minClusterSize, result }
    return result
  }

  isModelAvailable(): boolean {
    if (!this.modelDir) return false
    return [MODEL_FILENAME, TOKENIZER_FILENAME]
      .every(filename => existsSync(join(this.modelDir, filename)))
  }

  getModelDir(): string {
    return this.modelDir
  }

  isInitialized(): boolean {
    return this.session !== null
  }

  getStatus(): {
    initialized: boolean
    modelAvailable: boolean
    indexing: boolean
    docCount: number
    totalCards: number
    modelDir: string
    initializationError: string | null
  } {
    return {
      initialized: this.isInitialized(),
      modelAvailable: this.isModelAvailable(),
      indexing: this.isIndexing,
      docCount: Object.keys(this.store.docs).length,
      totalCards: this.getTotalCardCount(),
      modelDir: this.modelDir,
      initializationError: this.initializationError,
    }
  }

  private getTotalCardCount(): number {
    if (!this.cardsDir || !existsSync(this.cardsDir)) return 0
    try {
      return readdirSync(this.cardsDir).filter(file => file.endsWith('.json')).length
    } catch {
      return 0
    }
  }

  getThreshold(): number {
    return this.threshold
  }

  setThreshold(value: number): void {
    this.threshold = value
  }

  dispose(): void {
    this.stopCluster()
    this.resetIndexing()
    if (this.session) {
      this.session.release()
      this.session = null
    }
    this.runtime = null
    this.tokenizer = null
    // Keep store in memory — it will be re-loaded from disk on next init()
  }

  private async encodeText(text: string): Promise<number[]> {
    const vectors = await this.encodeBatch([text])
    return vectors[0]
  }

  private async encodeBatch(texts: string[]): Promise<number[][]> {
    if (!this.session || !this.tokenizer || !this.runtime) {
      throw new Error(EMBEDDING_ERRORS.NOT_INITIALIZED)
    }

    const encoded = texts.map(t => {
      const e = this.tokenizer!.encode(t)
      return {
        ids: e.ids,
        mask: e.attentionMask,
      }
    })

    // Pad all sequences to the max length in this batch
    const maxLen = Math.max(...encoded.map(e => e.ids.length))

    const batchSize = encoded.length
    const flatIds = new BigInt64Array(batchSize * maxLen)
    const flatMask = new BigInt64Array(batchSize * maxLen)

    for (let i = 0; i < batchSize; i++) {
      const ids = encoded[i].ids
      const mask = encoded[i].mask
      for (let j = 0; j < maxLen; j++) {
        flatIds[i * maxLen + j] = j < ids.length ? BigInt(ids[j]) : BigInt(0)
        flatMask[i * maxLen + j] = j < mask.length ? BigInt(mask[j]) : BigInt(0)
      }
    }

    const inputIds = new this.runtime.Tensor('int64', flatIds, [batchSize, maxLen])
    const attentionMask = new this.runtime.Tensor('int64', flatMask, [batchSize, maxLen])

    const output = await this.session.run({
      input_ids: inputIds,
      attention_mask: attentionMask,
    })

    // ONNX 图内已完成 mean pooling 与 L2 归一化，输出 [batch, 512]。
    const embeddingTensor = output['sentence_embedding']
    if (!embeddingTensor) {
      throw new Error('ONNX model did not produce sentence_embedding output')
    }

    const data = embeddingTensor.data as Float32Array
    const outputDims = embeddingTensor.dims as number[]
    if (outputDims.length !== 2 || outputDims[0] !== batchSize || outputDims[1] !== EMBEDDING_DIMENSIONS) {
      throw new Error(`Unexpected embedding shape: ${outputDims.join('x')}`)
    }

    const results: number[][] = []
    for (let i = 0; i < batchSize; i++) {
      const start = i * EMBEDDING_DIMENSIONS
      const fullVec = data.slice(start, start + EMBEDDING_DIMENSIONS)
      results.push(l2Normalize(Array.from(fullVec)))
    }

    return results
  }
}

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0))
  if (norm === 0) return vec
  return vec.map((v) => v / norm)
}
