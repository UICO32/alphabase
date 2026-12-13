import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isWorkspaceRecord } from '../src/utils/workspace/records'
import { inspectRestoreResidue, listAutomaticBackups } from './backupService'
import { isMediaFilenameSafe } from './workspacePaths'

async function info(path: string) {
  const entry = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (entry?.isSymbolicLink()) throw new Error(`修复跳过链接需要人工检查：${path}`)
  return entry
}

async function usable(path: string, directory: string, name: string) {
  const entry = await info(path)
  if (!entry) return false
  if (!entry.isFile()) throw new Error(`预期为普通文件：${path}`)
  if (directory === 'media') return entry.size > 0
  const text = await readFile(path, 'utf8')
  try {
    const data = JSON.parse(text)
    if (directory === 'metadata' && data?.version !== undefined && data.version !== 1) {
      throw new Error('不支持的工作区元数据版本，已保留原件')
    }
    if (directory === 'boards' && name !== '_manifest.json' && data?.version !== undefined && data.version !== 2) {
      // 未知版本不自动降级。须由用户决定是否整库恢复。
      throw new Error(`不支持的画板版本，原件已保留：${path}`)
    }
    return isWorkspaceRecord(directory, name, data)
  } catch (error) {
    if (error instanceof SyntaxError) return false
    throw error
  }
}

// 调用者已暂停工作区写入。只补缺、隔离损坏原件，不清空目录，不恢复过期的删除标记。
export async function repairWorkspace(root: string) {
  await info(join(root, '.backups'))
  const backup = (await listAutomaticBackups(root))[0]
  const rollback = (await inspectRestoreResidue(root)).find(item => item.kind === 'rollback')
  const source = rollback && (rollback.startedAt ?? rollback.modifiedAt) > (backup?.createdAt ?? 0) ? rollback.path : backup?.path
  let originals: string | undefined
  let restored = 0
  const unresolved: string[] = []
  const boards = join(root, 'boards')
  const manifestPath = join(boards, '_manifest.json')
  // 回收站里的画板快照要保留到彻底删除，修复不能把它们补回清单或从备份复活。
  const trashedBoards = new Set<string>()
  for (const file of await readdir(join(root, 'trash')).catch(() => [] as string[])) {
    if (!file.endsWith('.trash.json')) continue
    try {
      const item = JSON.parse(await readFile(join(root, 'trash', file), 'utf8')) as { kind?: string; cardId?: string }
      if (item.kind === 'board' && typeof item.cardId === 'string') trashedBoards.add(item.cardId)
    } catch { /* 坏文件交给后面的回收站逻辑处理 */ }
  }
  // manifest 有效时它就是画板的权威清单：清单外的孤立文件可能只是删除画板留下的
  // 残留，不能从备份补回，更不能当成“找回的画板”重新加回清单。
  const expectedBoards = await info(manifestPath) && await usable(manifestPath, 'boards', '_manifest.json')
    ? new Set<string>((JSON.parse(await readFile(manifestPath, 'utf8')) as { boards: Array<{ id: string }> }).boards.map(board => board.id))
    : null
  const archive = async (path: string, directory: string, name: string) => {
    originals ??= await mkdtemp(join(root, '.repair-originals-'))
    await mkdir(join(originals, directory), { recursive: true })
    let destination = join(originals, directory, name)
    if (await info(destination)) destination += '.intermediate'
    await rename(path, destination)
  }

  for (const directory of ['cards', 'boards', 'projects', 'media', 'trash']) {
    const dir = join(root, directory)
    await info(dir)
    await mkdir(dir, { recursive: true })
    const previous = source && join(source, directory)
    const local = await readdir(dir)
    const old = previous && await info(previous) ? await readdir(previous) : []
    const names = new Set([...local.map(name => name.replace(/\.json\.tmp$/, '.json')), ...old])
    for (const name of names) {
      if (directory === 'media' ? !isMediaFilenameSafe(name) : !name.endsWith('.json')) continue
      if (directory === 'boards' && name !== '_manifest.json') {
        const boardId = name.slice(0, -5)
        if (trashedBoards.has(boardId) || (expectedBoards && !expectedBoards.has(boardId))) continue
      }
      const target = join(dir, name)
      const tmp = target + '.tmp'
      const exists = await info(target)
      const hasTemp = directory !== 'media' && await info(tmp)
      if (exists && await usable(target, directory, name)) {
        if (hasTemp) await archive(tmp, directory, name + '.tmp')
        continue
      }
      if (directory === 'trash' && !exists && !hasTemp) continue
      const candidate = previous && join(previous, name)
      const fromTemp = hasTemp && await usable(tmp, directory, name)
      if (!fromTemp && (!candidate || !await usable(candidate, directory, name))) {
        if (directory === 'boards' && name === '_manifest.json') {
          if (hasTemp) await archive(tmp, directory, name + '.tmp')
          continue
        }
        unresolved.push(`${directory}/${name}`)
        continue
      }
      if (!fromTemp) {
        if (hasTemp) await archive(tmp, directory, name + '.tmp')
        await copyFile(candidate!, tmp, constants.COPYFILE_EXCL)
      }
      if (exists) await archive(target, directory, name)
      await rename(tmp, target)
      restored++
    }
  }

  // 清单丢失或损坏时，才用磁盘上的孤立画板重建；清单有效时保留现有顺序、名称和缺失引用。
  {
    const existing = await info(manifestPath)
    const valid = existing && await usable(manifestPath, 'boards', '_manifest.json')
    const manifest = valid ? JSON.parse(await readFile(manifestPath, 'utf8')) : { boards: [] }
    // 恢复自备份的旧清单可能还引用着已进回收站的画板，先剔除再落盘。
    const before = manifest.boards.length
    manifest.boards = manifest.boards.filter((board: { id: string }) => !trashedBoards.has(board.id))
    const removedTrashed = manifest.boards.length !== before
    const ids = new Set(manifest.boards.map((b: { id: string }) => b.id))
    const files = new Set(await readdir(boards))
    for (const id of ids) if (!files.has(`${id}.json`)) unresolved.push(`boards/${id}.json`)
    if (!valid) {
      for (const file of files) {
        const id = file.slice(0, -5)
        if (file === '_manifest.json' || !file.endsWith('.json') || ids.has(id) || trashedBoards.has(id)) continue
        if (!await usable(join(boards, file), 'boards', file)) continue
        const now = Date.now()
        manifest.boards.push({ id, name: `找回的画板 ${id}`, createdAt: now, updatedAt: now })
      }
    }
    if (manifest.boards.length > ids.size || removedTrashed) {
      await writeFile(manifestPath + '.tmp', JSON.stringify(manifest, null, 2), { flag: 'wx' })
      if (await info(manifestPath)) await archive(manifestPath, 'boards', '_manifest.json')
      await rename(manifestPath + '.tmp', manifestPath)
      restored++
    } else if (existing && !valid) unresolved.push('boards/_manifest.json')
  }
  // 计数由下次成功加载重新生成，不能把历史计数直接套用到修复后的文件集。
  const metadata = join(root, '_metadata.json')
  if (await info(metadata) && !await usable(metadata, 'metadata', '_metadata.json')) {
    await archive(metadata, '.', '_metadata.json')
    restored++
  }
  return { restored, originals, unresolved, source }
}
