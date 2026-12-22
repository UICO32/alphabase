import { deleteFile, exists, readJSON, rename, writeJSON } from '../utils/workspace/fs'

interface FlomoSyncProgress {
  lastSyncTime: string | null
  importedCount: number
  importedSlugs: string[]
}

export async function readFlomoSyncProgress(workspace: string): Promise<FlomoSyncProgress> {
  const { lastSyncTime, importedCount, importedSlugs } = await readJSON<Partial<FlomoSyncProgress>>(`${workspace}/flomo-sync.json`)
  return { lastSyncTime: lastSyncTime ?? null, importedCount: importedCount ?? 0, importedSlugs: importedSlugs ?? [] }
}

export async function writeFlomoSyncProgress(workspace: string, { lastSyncTime, importedCount, importedSlugs }: FlomoSyncProgress) {
  const path = `${workspace}/flomo-sync.json`
  const temporaryPath = `${path}.${crypto.randomUUID()}.tmp`
  try {
    await writeJSON(temporaryPath, { lastSyncTime, importedCount, importedSlugs })
    await rename(temporaryPath, path)
  } catch (error) {
    await deleteFile(temporaryPath).catch(() => undefined)
    throw error
  }
}

export async function removeLegacyFlomoCredentials(workspace: string) {
  const path = `${workspace}/flomo-sync.json`
  if (!await exists(path)) return

  const data = await readJSON<Partial<FlomoSyncProgress> & { accessToken?: string; email?: string }>(path)
  if (!data || typeof data !== 'object' || (!('accessToken' in data) && !('email' in data))) return

  await writeFlomoSyncProgress(workspace, {
    lastSyncTime: data.lastSyncTime ?? null,
    importedCount: data.importedCount ?? 0,
    importedSlugs: data.importedSlugs ?? [],
  })
}
