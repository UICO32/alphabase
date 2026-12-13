import type { Page } from '@playwright/test'

export const MOCK_WORKSPACE = 'D:\\flaky-ws'

export interface MockFsOptions {
  files: Record<string, string>
  failExists?: boolean
}

/**
 * 轻量内存 FS：挂在 window.electronAPI.fs 上，路径统一用正斜杠。
 * 写入/重命名/删除会同步更新内存文件表，便于验证删除与恢复结果。
 */
export async function installMockFs(page: Page, options: MockFsOptions) {
  await page.addInitScript(({ initialFiles, failExists, workspace }) => {
    const storageKey = '__mockWorkspaceFiles'
    const persisted = localStorage.getItem(storageKey)
    const files: Record<string, string> = persisted
      ? JSON.parse(persisted) as Record<string, string>
      : { ...initialFiles }
    const persist = () => localStorage.setItem(storageKey, JSON.stringify(files))
    const writes: string[] = []
    ;(window as unknown as { __writes: string[] }).__writes = writes

    const normalize = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '')
    const workspaceKey = normalize(workspace)
    const dirs = ['cards', 'boards', 'trash', 'projects']

    const exists = async (path: string) => {
      if (failExists) throw new Error('EACCES: permission denied')
      const key = normalize(path)
      if (files[key] !== undefined) return true
      if (key === workspaceKey) return true
      return dirs.some(dir => key === `${workspaceKey}/${dir}`)
    }

    const listDir = (dirPath: string) => {
      const dir = normalize(dirPath)
      return Object.keys(files)
        .filter(key => key.startsWith(`${dir}/`))
        .map(key => key.slice(dir.length + 1))
        .filter(name => name.length > 0)
    }

    ;(window as unknown as { electronAPI: unknown }).electronAPI = {
      dialog: { openDirectory: async () => null },
      fs: {
        readFile: async (path: string) => {
          const key = normalize(path)
          const value = files[key]
          if (value === undefined) throw new Error(`ENOENT: ${path}`)
          return new TextEncoder().encode(value)
        },
        writeFile: async (path: string, data?: string | Uint8Array) => {
          writes.push(`write:${normalize(path)}`)
          if (typeof data === 'string') {
            files[normalize(path)] = data
            persist()
          }
        },
        deleteFile: async (path: string) => {
          writes.push(`delete:${normalize(path)}`)
          delete files[normalize(path)]
          persist()
        },
        readdir: async (path: string) => listDir(path),
        readDirFiles: async (dirPath: string) => {
          const dir = normalize(dirPath)
          const result: Record<string, string> = {}
          for (const [key, value] of Object.entries(files)) {
            if (!key.startsWith(`${dir}/`)) continue
            const name = key.slice(dir.length + 1)
            if (name.includes('/')) continue
            result[name] = value
          }
          return result
        },
        mkdir: async (path: string) => { writes.push(`mkdir:${normalize(path)}`) },
        stat: async () => ({ isDirectory: true, size: 0, mtimeMs: 1000 }),
        exists,
        rename: async (from: string, to: string) => {
          const fromKey = normalize(from)
          const toKey = normalize(to)
          writes.push(`rename:${fromKey}->${toKey}`)
          const value = files[fromKey]
          if (value !== undefined) {
            files[toKey] = value
            delete files[fromKey]
            persist()
          }
        },
        rmdir: async () => {},
      },
    }

    localStorage.setItem('hepta-last-workspace-path', workspace)
  }, { initialFiles: options.files, failExists: options.failExists, workspace: MOCK_WORKSPACE })
}

/** 读取 mock 工作区里的文件内容；不存在时返回 null。 */
export async function readMockFile(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async filePath => {
    try {
      const bytes = await (window as unknown as {
        electronAPI: { fs: { readFile: (path: string) => Promise<Uint8Array> } }
      }).electronAPI.fs.readFile(filePath)
      return new TextDecoder().decode(new Uint8Array(bytes))
    } catch {
      return null
    }
  }, path)
}

/** 列出 mock 工作区目录；目录不存在时返回空数组。 */
export async function listMockFiles(page: Page, path: string): Promise<string[]> {
  return page.evaluate(async dir => {
    const api = (window as unknown as { electronAPI: { fs: { readdir: (path: string) => Promise<string[]> } } }).electronAPI
    return api.fs.readdir(dir).catch(() => [])
  }, path)
}
