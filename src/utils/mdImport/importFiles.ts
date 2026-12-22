import { useCardStore, type GlobalCard } from '../../stores/cardStore'
import { getActiveSyncEngine } from '../../sync/syncEngineRef'
import { isWorkspaceActive } from '../../sync/workspaceGuard'
import type { ElectronAPI } from '../../platform/electronCapabilities'

type MarkdownImportAPI = ElectronAPI['markdownImport']

export type MarkdownImportSelection = NonNullable<Awaited<ReturnType<MarkdownImportAPI['select']>>>

interface ImportIssue {
  path: string
  message: string
}

export interface MarkdownImportSummary {
  total: number
  processed: number
  imported: number
  cardIds: string[]
  failedPaths: string[]
  duplicates: number
  failed: number
  imageWarnings: number
  issues: ImportIssue[]
  stopped?: string
}

const FILE_BATCH_SIZE = 8
const IMAGE_BATCH_SIZE = 100
const MAX_REPORTED_ISSUES = 100
let activeImport = false

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function getFingerprint(relativePath: string, content: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${relativePath}\0${content}`))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function importMarkdownFiles(
  api: MarkdownImportAPI,
  selection: MarkdownImportSelection,
  workspacePath: string,
  onProgress: (summary: MarkdownImportSummary) => void,
  signal?: AbortSignal,
): Promise<MarkdownImportSummary> {
  if (activeImport) throw new Error('已有 Markdown 导入任务正在运行')
  activeImport = true
  const engine = getActiveSyncEngine()
  const ensureWorkspace = () => {
    if (signal?.aborted) throw new Error('已取消导入')
    if (!isWorkspaceActive(workspacePath) || getActiveSyncEngine() !== engine) {
      throw new Error('工作区已切换，导入已停止')
    }
  }
  const summary: MarkdownImportSummary = {
    total: selection.files.length,
    processed: 0,
    imported: 0,
    cardIds: [],
    failedPaths: [],
    duplicates: 0,
    failed: 0,
    imageWarnings: 0,
    issues: [],
  }
  const fingerprints = new Set(
    Object.values(useCardStore.getState().cards).flatMap(card =>
      card.markdownSource ? [card.markdownSource.fingerprint] : [],
    ),
  )
  const report = () => onProgress({
    ...summary, cardIds: [...summary.cardIds], failedPaths: [...summary.failedPaths], issues: [...summary.issues],
  })
  const recordIssue = (kind: 'failed' | 'imageWarnings', path: string, message: string) => {
    summary[kind]++
    if (kind === 'failed') summary.failedPaths.push(path)
    if (summary.issues.length < MAX_REPORTED_ISSUES) summary.issues.push({ path, message })
  }

  try {
    ensureWorkspace()
    report()
    const { parseMarkdownImport } = await import('./parse')
    for (let offset = 0; offset < selection.files.length; offset += FILE_BATCH_SIZE) {
      ensureWorkspace()
      const batch = selection.files.slice(offset, offset + FILE_BATCH_SIZE)
      const files = await api.read(selection.sessionId, batch.map(file => file.id))
      ensureWorkspace()
      const results = new Map(files.map(file => [file.id, file]))
      const cards: Record<string, GlobalCard> = {}
      const pendingFingerprints = new Set<string>()

      for (const file of batch) {
        ensureWorkspace()
        const result = results.get(file.id)
        if (result?.content === undefined) {
          recordIssue('failed', file.relativePath, result?.error || '未能读取 Markdown 文件')
          continue
        }
        try {
          const fingerprint = await getFingerprint(file.relativePath, result.content)
          ensureWorkspace()
          if (fingerprints.has(fingerprint) || pendingFingerprints.has(fingerprint)) {
            summary.duplicates++
            continue
          }
          const parsed = await parseMarkdownImport(result.content, file.relativePath, async references => {
            const urls: Record<string, string> = Object.create(null)
            for (let index = 0; index < references.length; index += IMAGE_BATCH_SIZE) {
              ensureWorkspace()
              const referencesBatch = references.slice(index, index + IMAGE_BATCH_SIZE)
              try {
                const images = await api.storeImages(selection.sessionId, workspacePath, file.id, referencesBatch)
                for (const image of images) {
                  if (image.url) urls[image.reference] = image.url
                  else recordIssue('imageWarnings', file.relativePath, `图片 ${image.reference}：${image.error || '未能导入'}`)
                }
              } catch (error) {
                for (const reference of referencesBatch) {
                  recordIssue('imageWarnings', file.relativePath, `图片 ${reference}：${describeError(error)}`)
                }
              }
            }
            return urls
          })
          ensureWorkspace()
          const id = crypto.randomUUID()
          const archivePath = await api.archive(selection.sessionId, workspacePath, file.id)
          ensureWorkspace()
          const createdAt = parsed.createdAt ?? Date.now()
          cards[id] = {
            ...parsed,
            id,
            color: 'white',
            createdAt,
            updatedAt: parsed.updatedAt ?? createdAt,
            contentKind: parsed.sourceUrl ? 'article' : undefined,
            markdownSource: { relativePath: file.relativePath, archivePath, fingerprint },
          }
          pendingFingerprints.add(fingerprint)
        } catch (error) {
          ensureWorkspace()
          recordIssue('failed', file.relativePath, describeError(error))
        }
      }

      ensureWorkspace()
      if (Object.keys(cards).length > 0) {
        const { failed } = await useCardStore.getState().persistImportedCards(cards, workspacePath)
        for (const card of Object.values(cards)) {
          const source = card.markdownSource!
          if (failed[card.id]) {
            recordIssue('failed', source.relativePath, failed[card.id])
          } else {
            fingerprints.add(source.fingerprint)
            summary.imported++
            summary.cardIds.push(card.id)
          }
        }
      }
      summary.processed = summary.imported + summary.duplicates + summary.failed
      report()
      // Yield between batches so the settings panel can render progress.
      if (offset + FILE_BATCH_SIZE < selection.files.length) await new Promise(resolve => setTimeout(resolve, 0))
    }
  } catch (error) {
    summary.stopped = describeError(error)
    summary.processed = summary.imported + summary.duplicates + summary.failed
    report()
  } finally {
    activeImport = false
  }
  return summary
}
