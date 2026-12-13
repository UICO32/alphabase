import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const MODEL_FILES = ['model_q4f16.onnx', 'model_q4f16.onnx_data', 'tokenizer.json'] as const

export function present(path: string) {
  const file = statSync(path, { throwIfNoEntry: false })
  return !!file?.isFile() && file.size > 0
}

async function digest(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function entry(path: string) {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (info?.isSymbolicLink()) throw new Error('模型文件或目录不能为符号链接')
  return info
}

let queue = Promise.resolve()

// 指纹只信任客户端自己的记录。工作区中的模型不能仅凭同目录附带的校验文件被加载。
export function protectModel(userData: string, workspace: string, verify: boolean | 'import' = false) {
  const run = queue.then(() => syncModel(userData, workspace, verify))
  queue = run.then(() => undefined, () => undefined)
  return run
}

async function syncModel(userData: string, workspace: string, verify: boolean | 'import') {
  const dir = join(userData, 'embedding')
  const backupBase = join(workspace, '.backups')
  const mirror = join(backupBase, 'embedding-model')
  const record = join(userData, 'embedding-checksums.json')
  await entry(backupBase)
  await entry(mirror)
  await entry(dir)
  const trusted: Record<string, { size: number; hash: string }> = await entry(record)
    ? JSON.parse(await readFile(record, 'utf8')) : {}
  let restored = 0
  let missing = 0
  let changed = false
  for (const file of MODEL_FILES) {
    const local = join(dir, file)
    const copy = join(mirror, file)
    const current = await entry(local)
    const saved = await entry(copy)
    const known = trusted[file]
    if (verify === 'import' && !known) { missing++; continue }
    if (!known && !current?.size) { missing++; continue }
    if (!known) {
      if (file === 'tokenizer.json') JSON.parse(await readFile(local, 'utf8'))
      trusted[file] = { size: current!.size, hash: await digest(local) }
      changed = true
    }
    const { size, hash } = trusted[file]
    const localOk = current?.size === size && (!verify || !known || await digest(local) === hash)
    // 外部备份只读。绝不向选中的导入目录回填本机文件。
    if (verify === 'import' && localOk) continue
    const mirrorOk = saved?.size === size && ((localOk && !verify && !!known) || await digest(copy) === hash)
    if (localOk && mirrorOk) continue
    if (!localOk && !mirrorOk) { missing++; continue }

    const dest = localOk ? copy : local
    await mkdir(localOk ? mirror : dir, { recursive: true })
    const tmp = dest + '.part-' + randomUUID()
    await copyFile(localOk ? local : copy, tmp)
    if (await digest(tmp) !== hash) throw new Error(`模型副本校验失败：${file}`)
    if (await entry(dest)) await rename(dest, dest + '.previous-' + randomUUID())
    await rename(tmp, dest)
    if (!localOk) restored++
  }
  if (changed) {
    const tmp = record + '.tmp-' + randomUUID()
    await writeFile(tmp, JSON.stringify(trusted), { flag: 'wx' })
    await rename(tmp, record)
  }
  return { restored, missing }
}
