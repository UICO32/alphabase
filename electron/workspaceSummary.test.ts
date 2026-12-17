import { afterEach, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectWorkspaceSummary } from './workspaceSummary'

let root: string

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})

it('counts boards from the manifest and ignores leftover board files', async () => {
  root = await mkdtemp(join(tmpdir(), 'abase-summary-'))
  await mkdir(join(root, 'cards'))
  await mkdir(join(root, 'boards'))
  await writeFile(join(root, 'cards/a.json'), JSON.stringify({ id: 'a', content: '[]' }))
  await writeFile(join(root, 'boards/_manifest.json'), JSON.stringify({ boards: [{ id: 'b1' }, { id: 'missing' }] }))
  await writeFile(join(root, 'boards/b1.json'), JSON.stringify({ version: 2, nodes: [], edges: [] }))
  await writeFile(join(root, 'boards/deleted.json'), JSON.stringify({ version: 2, nodes: [], edges: [] }))

  const summary = await inspectWorkspaceSummary(root)
  expect(summary.cardCount).toBe(1)
  expect(summary.boardCount).toBe(1)
  expect(summary.metadata).toBeNull()
})
