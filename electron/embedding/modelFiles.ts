import { statSync } from 'node:fs'

export const MODEL_FILES = ['model.onnx', 'vocab.txt'] as const

export function present(path: string) {
  const file = statSync(path, { throwIfNoEntry: false })
  return !!file?.isFile() && file.size > 0
}
