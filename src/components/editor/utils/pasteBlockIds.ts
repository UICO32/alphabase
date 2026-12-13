import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'

/**
 * BlockNote 的 UniqueID 插件给这些 pm 节点维护稳定 id。
 * 与 `node_modules/@blocknote/core` 里 `UniqueID.configure({ types: [...] })` 保持一致；
 * 结构变化时由 `hasBlockIdType` 在运行时兜底（类型不存在就忽略）。
 */
export const BLOCK_ID_NODE_TYPES = ['blockContainer', 'columnList', 'column'] as const

/**
 * 判定「大粘贴」的 id 节点数阈值。
 *
 * 背景：ProseMirror 的 paste 事务只插入 1 步，但 BlockNote 的 UniqueID 插件会在
 * appendTransaction 里为每个缺 id 的块单独 `setNodeMarkup`，产生 N 步事务；
 * 随后 autolink 等插件对该事务再做 `combineTransactionSteps + getChangedRanges`，
 * 复杂度 O(N²)。实测 4000 段文本粘贴耗时 2.7s、撤销再叠加 2s，是本轮卡死的根因。
 *
 * 低于阈值时按 N² 估算的额外开销可以忽略（150 段约几毫秒），保持原生粘贴路径；
 * 超过阈值则改走本模块的「一次事务、id 预置」路径，让 UniqueID 无事可做。
 */
export const LARGE_PASTE_ID_NODE_THRESHOLD = 150

export function collectBlockIdTypes(schema: { nodes: Record<string, unknown> }): Set<string> {
  const result = new Set<string>()
  for (const name of BLOCK_ID_NODE_TYPES) {
    if (schema.nodes[name]) result.add(name)
  }
  return result
}

/** 统计切片中会被 UniqueID 补 id 的节点数，也就是原生路径会产生的 setNodeMarkup 步数。 */
export function countPastedBlockIdsNeedingBackfill(
  fragment: Fragment,
  idTypes: ReadonlySet<string>,
): number {
  if (idTypes.size === 0) return 0
  let count = 0
  fragment.descendants((node) => {
    if (idTypes.has(node.type.name) && node.attrs.id == null) count += 1
    return true
  })
  return count
}

/**
 * 给切片里所有块级节点重新分配 id。
 *
 * 文本节点所在的 fragment 不会命中 idTypes，递归在校验到「无需变更」时直接复用原
 * fragment，因此不会重建文本片段、也就不会把相邻文本节点拼进同一个 Fragment。
 */
export function assignFreshBlockIds(
  fragment: Fragment,
  idTypes: ReadonlySet<string>,
  generateId: () => string,
): Fragment {
  if (idTypes.size === 0) return fragment
  return rebuildFragment(fragment, idTypes, generateId)
}

function rebuildFragment(
  fragment: Fragment,
  idTypes: ReadonlySet<string>,
  generateId: () => string,
): Fragment {
  const nodes: ProseMirrorNode[] = []
  let changed = false

  fragment.forEach((node) => {
    if (node.isText) {
      nodes.push(node)
      return
    }
    const content = rebuildFragment(node.content, idTypes, generateId)
    if (idTypes.has(node.type.name)) {
      nodes.push(node.type.create({ ...node.attrs, id: generateId() }, content, node.marks))
      changed = true
      return
    }
    if (content !== node.content) {
      nodes.push(node.copy(content))
      changed = true
      return
    }
    nodes.push(node)
  })

  return changed ? Fragment.from(nodes) : fragment
}

/**
 * 大粘贴的切片改写：低于阈值返回 null（调用方走原生路径），否则返回已带新 id 的切片。
 * 返回 null 与「无需改写」是两种语义，调用方必须区分。
 */
export function planLargePasteSlice(
  slice: Slice,
  schema: { nodes: Record<string, unknown> },
  generateId: () => string,
): Slice | null {
  if (slice.content.size === 0) return null
  const idTypes = collectBlockIdTypes(schema)
  if (countPastedBlockIdsNeedingBackfill(slice.content, idTypes) < LARGE_PASTE_ID_NODE_THRESHOLD) {
    return null
  }
  const content = assignFreshBlockIds(slice.content, idTypes, generateId)
  if (content === slice.content) return null
  return new Slice(content, slice.openStart, slice.openEnd)
}

export function generateBlockId(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }
  return `block-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`
}


