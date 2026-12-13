import { describe, expect, it } from 'vitest'
import { Fragment, Schema, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import {
  assignFreshBlockIds,
  collectBlockIdTypes,
  countPastedBlockIdsNeedingBackfill,
  LARGE_PASTE_ID_NODE_THRESHOLD,
  planLargePasteSlice,
} from './pasteBlockIds'

/**
 * 最小 schema：只保留 UniqueID 关心的块级 id 形态（blockContainer / columnList / column），
 * 用来验证切片改写的结构行为，不依赖 BlockNote 运行时。
 */
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    blockContainer: {
      group: 'block',
      content: 'blockContent',
      attrs: { id: { default: null } },
      toDOM: () => ['div', 0],
    },
    blockGroup: { group: 'block', content: 'block+', toDOM: () => ['div', 0] },
    columnList: {
      group: 'block',
      content: 'column+',
      attrs: { id: { default: null } },
      toDOM: () => ['div', 0],
    },
    column: {
      group: 'column',
      content: 'block+',
      attrs: { id: { default: null } },
      toDOM: () => ['div', 0],
    },
    paragraph: { group: 'blockContent', content: 'inline*', toDOM: () => ['p', 0] },
    text: { group: 'inline' },
  },
})

function paragraph(text: string) {
  return schema.nodes.paragraph.create(null, text ? schema.text(text) : undefined)
}

function blockContainer(text: string, id: string | null = null, children: ProseMirrorNode[] = []) {
  const content: ProseMirrorNode[] = [paragraph(text)]
  if (children.length > 0) {
    content.push(schema.nodes.blockGroup.create(null, children))
  }
  return schema.nodes.blockContainer.create({ id }, content)
}

function makeSlice(nodes: ProseMirrorNode[]) {
  return new Slice(Fragment.from(nodes), 0, 0)
}

function createSequentialIds() {
  let index = 0
  return () => `gen-${++index}`
}

describe('collectBlockIdTypes', () => {
  it('只收集 schema 里实际存在的 id 节点类型', () => {
    expect([...collectBlockIdTypes(schema)].sort()).toEqual(['blockContainer', 'column', 'columnList'])
    expect(collectBlockIdTypes({ nodes: { paragraph: {} } }).size).toBe(0)
  })
})

describe('countPastedBlockIdsNeedingBackfill', () => {
  it('统计嵌套结构中缺 id 的块数', () => {
    const fragment = Fragment.from([
      blockContainer('a'),
      blockContainer('b', 'keep-1'),
      schema.nodes.columnList.create({ id: null }, [
        schema.nodes.column.create({ id: null }, [blockContainer('c')]),
      ]),
    ])
    const idTypes = collectBlockIdTypes(schema)
    // 缺 id：blockContainer('a')、columnList、column、嵌套的 blockContainer('c')；
    // 已带 id 的 blockContainer('b') 不重复补
    expect(countPastedBlockIdsNeedingBackfill(fragment, idTypes)).toBe(4)
  })

  it('没有 id 类型时返回 0', () => {
    expect(countPastedBlockIdsNeedingBackfill(Fragment.from([paragraph('a')]), new Set())).toBe(0)
  })
})

describe('assignFreshBlockIds', () => {
  it('给所有 id 节点分配唯一新 id，正文不受影响', () => {
    const fragment = Fragment.from([
      blockContainer('第一段'),
      blockContainer('第二段', 'old-id'),
      schema.nodes.columnList.create({ id: 'old-column-list' }, [
        schema.nodes.column.create({ id: null }, [blockContainer('嵌套段')]),
      ]),
    ])
    const idTypes = collectBlockIdTypes(schema)
    const rewritten = assignFreshBlockIds(fragment, idTypes, createSequentialIds())

    const ids: string[] = []
    rewritten.descendants((node) => {
      if (idTypes.has(node.type.name)) ids.push(node.attrs.id as string)
      return true
    })
    expect(ids).toHaveLength(5)
    expect(new Set(ids).size).toBe(5)
    expect(ids.every(id => typeof id === 'string' && id.startsWith('gen-'))).toBe(true)

    const texts: string[] = []
    rewritten.descendants((node) => {
      if (node.isText && node.text) texts.push(node.text)
      return true
    })
    expect(texts).toEqual(['第一段', '第二段', '嵌套段'])
  })

  it('无需改写的片段原样复用，不重建文本片段', () => {
    const fragment = Fragment.from([paragraph('纯文本')])
    expect(assignFreshBlockIds(fragment, collectBlockIdTypes(schema), createSequentialIds())).toBe(fragment)
  })
})

describe('planLargePasteSlice', () => {
  it('小粘贴返回 null，保持原生粘贴路径', () => {
    const slice = makeSlice(Array.from({ length: 10 }, (_, i) => blockContainer(`p${i}`)))
    expect(planLargePasteSlice(slice, schema, createSequentialIds())).toBeNull()
  })

  it('达到阈值的大粘贴返回全部带 id 的切片', () => {
    const total = LARGE_PASTE_ID_NODE_THRESHOLD + 5
    const slice = makeSlice(Array.from({ length: total }, (_, i) => blockContainer(`p${i}`)))
    const rewritten = planLargePasteSlice(slice, schema, createSequentialIds())

    expect(rewritten).not.toBeNull()
    expect(rewritten!.openStart).toBe(slice.openStart)
    expect(rewritten!.openEnd).toBe(slice.openEnd)

    const ids: string[] = []
    rewritten!.content.descendants((node) => {
      if (collectBlockIdTypes(schema).has(node.type.name)) ids.push(node.attrs.id as string)
      return true
    })
    expect(ids).toHaveLength(total)
    expect(new Set(ids).size).toBe(total)
    expect(ids.includes(null as unknown as string)).toBe(false)
    // 阈值之上 UniqueID 应该无事可做
    expect(countPastedBlockIdsNeedingBackfill(rewritten!.content, collectBlockIdTypes(schema))).toBe(0)
  })

  it('空切片返回 null', () => {
    expect(planLargePasteSlice(new Slice(Fragment.empty, 0, 0), schema, createSequentialIds())).toBeNull()
  })
})
