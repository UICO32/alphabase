// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { BertTokenizer } from './tokenizer'
import * as ort from 'onnxruntime-node'

const modelDir = join(process.cwd(), 'resources/models/tiny-embed-27m')

async function encode(texts: string[]): Promise<number[][]> {
  const tokenizer = new BertTokenizer(join(modelDir, 'vocab.txt'), 512)
  const session = await ort.InferenceSession.create(join(modelDir, 'model.onnx'), {
    executionProviders: ['cpu'],
  })
  const encoded = texts.map(text => tokenizer.encode(text))
  const maxLen = Math.max(...encoded.map(item => item.ids.length))
  const ids = new BigInt64Array(encoded.length * maxLen)
  const mask = new BigInt64Array(encoded.length * maxLen)
  encoded.forEach((item, i) => {
    item.ids.forEach((id, j) => { ids[i * maxLen + j] = BigInt(id) })
    item.attentionMask.forEach((value, j) => { mask[i * maxLen + j] = BigInt(value) })
  })
  const output = await session.run({
    input_ids: new ort.Tensor('int64', ids, [encoded.length, maxLen]),
    attention_mask: new ort.Tensor('int64', mask, [encoded.length, maxLen]),
  })
  const tensor = output.sentence_embedding
  expect(tensor.dims).toEqual([encoded.length, 512])
  const data = tensor.data as Float32Array
  return texts.map((_, i) => Array.from(data.slice(i * 512, (i + 1) * 512)))
}

function dot(a: number[], b: number[]) {
  return a.reduce((sum, value, i) => sum + value * b[i], 0)
}

describe('bundled tiny-embed-27m model', () => {
  it('encodes normalized 512-dim vectors that keep related text closer', async () => {
    const [query, related, unrelated] = await encode([
      '锁舞的基本动作有哪些？',
      'Locking 的基本动作包括 Lock、Point、Wrist Roll 等。',
      '今天的排练改到晚上七点。',
    ])
    expect(query).toHaveLength(512)
    expect(Math.hypot(...query)).toBeCloseTo(1, 4)
    expect(dot(query, related)).toBeGreaterThan(dot(query, unrelated))
  }, 30000)
})
