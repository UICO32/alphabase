import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { BertTokenizer } from './tokenizer'

const tokenizer = new BertTokenizer(join(process.cwd(), 'resources/models/tiny-embed-27m/vocab.txt'), 512)

describe('BertTokenizer', () => {
  it('matches the Hugging Face tokenizer output', () => {
    expect(tokenizer.encode('今天天气不错，适合出去散步').ids).toEqual([
      101, 791, 1921, 1921, 3698, 679, 7231, 8024, 6844, 1394, 1139, 1343, 3141, 3635, 102,
    ])
    expect(tokenizer.encode('Locking 的基本动作有哪些？').ids).toEqual([
      101, 100, 4638, 1825, 3315, 1220, 868, 3300, 1525, 763, 8043, 102,
    ])
    expect(tokenizer.encode('检索与聚类测试 Retrieval test').ids).toEqual([
      101, 3466, 5164, 680, 5471, 5102, 3844, 6407, 100, 10060, 102,
    ])
  })

  it('truncates to 512 tokens including special tokens', () => {
    const { ids, attentionMask } = tokenizer.encode('测'.repeat(600))
    expect(ids).toHaveLength(512)
    expect(ids[0]).toBe(101)
    expect(ids[511]).toBe(102)
    expect(attentionMask).toEqual(new Array(512).fill(1))
  })
})
