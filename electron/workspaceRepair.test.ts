import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAutomaticBackup, restoreBackup, validateBackupFolder } from './backupService'
import { repairWorkspace } from './workspaceRepair'

let root: string
const card = (id: string, content: string) => JSON.stringify({ id, content })
const read = (file: string) => readFile(join(root, file), 'utf8')
const write = (file: string, content: string) => writeFile(join(root, file), content)

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'abase-repair-'))
  for (const dir of ['cards', 'boards', 'trash', 'projects', 'media']) await mkdir(join(root, dir))
  await write('cards/a.json', card('a', 'old'))
  await write('cards/b.json', card('b', 'original'))
  await write('boards/_manifest.json', '{"boards":[{"id":"x"}]}')
  await write('boards/x.json', '{"version":2,"nodes":[],"edges":[]}')
  await write('projects/x.json', '{"version":1,"boardId":"x","questions":[],"outcomes":[]}')
  await write('media/photo.png', 'binary')
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

it('rebuilds a broken manifest from surviving boards without a snapshot', async () => {
  await write('boards/_manifest.json', '{broken')
  await write('_metadata.json', '{bad')
  const result = await repairWorkspace(root)
  expect(result.unresolved).toEqual([])
  expect(JSON.parse(await read('boards/_manifest.json')).boards[0].id).toBe('x')
  expect(await readFile(join(result.originals!, 'boards/_manifest.json'), 'utf8')).toBe('{broken')
  expect(await readFile(join(result.originals!, '_metadata.json'), 'utf8')).toBe('{bad')
})

it('repairs missing data and quarantines malformed originals without rewinding good edits', async () => {
  const backup = await createAutomaticBackup(root)
  expect(backup.success).toBe(true)
  await write('cards/a.json', card('a', 'new'))
  await write('cards/b.json', '{broken')
  await rm(join(root, 'projects/x.json'))
  await rm(join(root, 'media/photo.png'))
  await write('boards/_manifest.json', '{"boards":[]}')
  const result = await repairWorkspace(root)
  expect(result.unresolved).toEqual([])
  expect(await read('cards/a.json')).toBe(card('a', 'new'))
  expect(await read('cards/b.json')).toBe(card('b', 'original'))
  expect(await readFile(join(result.originals!, 'cards/b.json'), 'utf8')).toBe('{broken')
  expect(await read('projects/x.json')).toContain('boardId')
  expect(await read('media/photo.png')).toBe('binary')
  // 清单有效时不再把磁盘上的孤立画板塞回清单：删除画板留下的残留文件不能复活。
  expect(JSON.parse(await read('boards/_manifest.json')).boards).toEqual([])
  expect((await repairWorkspace(root)).restored).toBe(0)
})

it('keeps a deleted board deleted when the manifest is valid', async () => {
  const backup = await createAutomaticBackup(root)
  expect(backup.success).toBe(true)
  // 删除画板：清单不再引用它，但旧版本可能把快照文件留在磁盘上。
  await write('boards/_manifest.json', '{"boards":[]}')
  const result = await repairWorkspace(root)
  expect(result.unresolved).toEqual([])
  expect(JSON.parse(await read('boards/_manifest.json')).boards).toEqual([])
  // 残留文件保持原地不动，不会再被当成“找回的画板”或者从备份补回。
  expect(await read('boards/x.json')).toContain('"version":2')
})

it('drops boards that are in the trash from a restored manifest', async () => {
  const backup = await createAutomaticBackup(root)
  expect(backup.success).toBe(true)
  await write('trash/x.trash.json', JSON.stringify({
    id: 'trash-x', cardId: 'x', title: '画板 x', kind: 'board',
    deletedAt: 1, expiresAt: Date.now() + 86_400_000, content: '', color: 'white', createdAt: 1,
  }))
  // 清单丢失后修复会从备份恢复旧清单，其中仍引用着已进回收站的画板。
  await rm(join(root, 'boards/_manifest.json'))
  const result = await repairWorkspace(root)
  expect(result.unresolved).toEqual([])
  expect(JSON.parse(await read('boards/_manifest.json')).boards).toEqual([])
  // 快照与回收站条目保留，仍可从回收站恢复。
  expect(await read('boards/x.json')).toContain('"version":2')
  expect(await read('trash/x.trash.json')).toContain('"kind":"board"')
})

it('prefers a valid pending write and leaves unreadable files alone when no copy exists', async () => {
  await write('cards/a.json', '{')
  await write('cards/a.json.tmp', card('a', 'last'))
  await write('cards/b.json', 'invalid')
  expect((await repairWorkspace(root)).unresolved).toEqual(['cards/b.json'])
  expect(await read('cards/a.json')).toBe(card('a', 'last'))
  expect(await read('cards/b.json')).toBe('invalid')
})

it('can recover a directory from an interrupted replacement without consuming rollback files', async () => {
  const saved = '.backup-restore-rollback-1700000000000-abc'
  await mkdir(join(root, saved))
  await rename(join(root, 'cards'), join(root, saved, 'cards'))
  await repairWorkspace(root)
  expect(await read('cards/a.json')).toBe(await read(saved + '/cards/a.json'))
})

it('includes projects, detects lost project files and preserves areas absent from legacy backups', async () => {
  const { path } = await createAutomaticBackup(root)
  await rm(join(path!, 'projects'), { recursive: true })
  await expect(validateBackupFolder(path!)).rejects.toThrow('projectCount')
  await rm(join(path!, 'backup-manifest.json'))
  await rm(join(path!, 'media'), { recursive: true })
  expect((await restoreBackup(root, path!)).success).toBe(true)
  expect(await read('media/photo.png')).toBe('binary')
  expect(await read('projects/x.json')).toContain('boardId')
})
