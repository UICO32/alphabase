import { readFileSync } from 'fs'

const MAX_INPUT_CHARS_PER_WORD = 100

function isWhitespace(char: string): boolean {
  if (char === ' ' || char === '\t' || char === '\n' || char === '\r') return true
  return /^\p{Zs}$/u.test(char)
}

function isControl(char: string): boolean {
  if (char === '\t' || char === '\n' || char === '\r') return false
  return /^\p{Cc}$|^\p{Cf}$/u.test(char)
}

function isPunctuation(char: string): boolean {
  const cp = char.codePointAt(0)!
  if ((cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126)) {
    return true
  }
  return /^\p{P}$/u.test(char)
}

function isChineseChar(char: string): boolean {
  const cp = char.codePointAt(0)!
  return (cp >= 0x4e00 && cp <= 0x9fff)
    || (cp >= 0x3400 && cp <= 0x4dbf)
    || (cp >= 0x20000 && cp <= 0x2a6df)
    || (cp >= 0x2a700 && cp <= 0x2b73f)
    || (cp >= 0x2b740 && cp <= 0x2b81f)
    || (cp >= 0x2b820 && cp <= 0x2ceaf)
    || (cp >= 0xf900 && cp <= 0xfaff)
    || (cp >= 0x2f800 && cp <= 0x2fa1f)
}

/**
 * BERT WordPiece tokenizer matching the Chinese BERT vocabulary used by
 * tiny-embed-27m. 只实现编码所需的 basic tokenizer + greedy WordPiece，
 * 行为对齐 Hugging Face BertTokenizer（do_lower_case=false）。
 */
export class BertTokenizer {
  private vocab: Map<string, number>
  private clsId: number
  private sepId: number
  private unkId: number

  constructor(vocabPath: string, private maxLength: number) {
    const lines = readFileSync(vocabPath, 'utf-8').split(/\r?\n/)
    this.vocab = new Map()
    for (let i = 0; i < lines.length; i++) {
      const token = lines[i]
      if (token) this.vocab.set(token, i)
    }
    this.clsId = this.vocab.get('[CLS]') ?? 101
    this.sepId = this.vocab.get('[SEP]') ?? 102
    this.unkId = this.vocab.get('[UNK]') ?? 100
  }

  encode(text: string): { ids: number[]; attentionMask: number[] } {
    const contentIds: number[] = []
    const limit = Math.max(0, this.maxLength - 2)
    for (const word of this.basicTokenize(text)) {
      for (const piece of this.wordPieceTokenize(word)) {
        if (contentIds.length >= limit) break
        contentIds.push(piece)
      }
      if (contentIds.length >= limit) break
    }
    const ids = [this.clsId, ...contentIds, this.sepId]
    return { ids, attentionMask: ids.map(() => 1) }
  }

  private basicTokenize(text: string): string[] {
    const chars: string[] = []
    for (const char of text) {
      if (char === '\u0000' || char === '\ufffd') continue
      if (isControl(char)) continue
      if (isChineseChar(char)) {
        chars.push(' ', char, ' ')
      } else if (isWhitespace(char)) {
        chars.push(' ')
      } else if (isPunctuation(char)) {
        chars.push(' ', char, ' ')
      } else {
        chars.push(char)
      }
    }
    return chars.join('').split(' ').filter(token => token.length > 0)
  }

  private wordPieceTokenize(word: string): number[] {
    const chars = Array.from(word)
    if (chars.length > MAX_INPUT_CHARS_PER_WORD) return [this.unkId]
    const ids: number[] = []
    let start = 0
    while (start < chars.length) {
      let end = chars.length
      let matched: number | undefined
      while (start < end) {
        let sub = chars.slice(start, end).join('')
        if (start > 0) sub = '##' + sub
        const id = this.vocab.get(sub)
        if (id !== undefined) {
          matched = id
          break
        }
        end--
      }
      if (matched === undefined) {
        ids.push(this.unkId)
        break
      }
      ids.push(matched)
      start = end
    }
    return ids
  }
}
