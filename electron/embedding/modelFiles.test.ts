import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MODEL_FILES, protectModel } from './modelFiles'

let root: string
let workspace: string
const model = () => join(root, 'embedding', MODEL_FILES[0])
const mirror = () => join(workspace, '.backups', 'embedding-model', MODEL_FILES[0])
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'abase-model-'))
  workspace = join(root, 'workspace')
  await mkdir(join(root, 'embedding'))
  await mkdir(workspace)
  for (const file of MODEL_FILES) await writeFile(join(root, 'embedding', file), file.endsWith('.json') ? '{}' : 'valid')
  await protectModel(root, workspace)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

it('imports only pinned files and never writes to the external snapshot', async () => {
  const exported = join(root, 'export')
  await protectModel(root, exported, true)
  await rm(model())
  const copy = join(exported, '.backups', 'embedding-model', MODEL_FILES[1])
  await rm(copy)
  expect(await protectModel(root, exported, 'import')).toEqual({ restored: 1, missing: 0 })
  expect(await readFile(model(), 'utf8')).toBe('valid')
  await expect(readFile(copy)).rejects.toMatchObject({ code: 'ENOENT' })
  await rm(join(root, 'embedding-checksums.json'))
  await rm(model())
  expect((await protectModel(root, exported, 'import')).restored).toBe(0)
  await expect(readFile(model())).rejects.toMatchObject({ code: 'ENOENT' })
})

it('recovers missing or truncated files from a verified independent copy', async () => {
  await rm(model())
  await writeFile(join(root, 'embedding', MODEL_FILES[1]), '')
  expect(await protectModel(root, workspace)).toEqual({ restored: 2, missing: 0 })
  expect(await readFile(model(), 'utf8')).toBe('valid')
  await writeFile(model(), 'xxxxx')
  expect((await protectModel(root, workspace, true)).restored).toBe(1)
  expect(await readFile(model(), 'utf8')).toBe('valid')
})

it('never installs a substituted mirror or trusts a workspace without a local fingerprint', async () => {
  await rm(model())
  await writeFile(mirror(), 'xxxxx')
  expect((await protectModel(root, workspace)).missing).toBe(1)
  await rm(join(root, 'embedding-checksums.json'))
  await writeFile(mirror(), 'valid')
  expect((await protectModel(root, workspace)).missing).toBe(1)
  await expect(readFile(model())).rejects.toMatchObject({ code: 'ENOENT' })
})
