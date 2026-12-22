import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export async function runSystemOcr(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  try {
    const { stdout } = await exec(command, args, {
      encoding: 'utf8',
      env: { ...process.env, ...env },
      maxBuffer: 4 * 1024 * 1024,
      timeout: 30_000,
      windowsHide: true,
    })
    return stdout
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: string; killed?: boolean }
    if (failure.killed) throw Object.assign(new Error('Local OCR timed out'), { cause: error })
    const detail = failure.stderr?.trim().split(/\r?\n/)[0] || failure.code
    throw Object.assign(new Error(detail ? `Local OCR failed: ${detail}` : 'Local OCR failed'), { cause: error })
  }
}
