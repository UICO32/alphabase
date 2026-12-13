# Performance Notes

画布内编辑的实测、问题复现与改造优先级见 [画布富文本编辑走查](canvas-rich-text-audit.md)（2026-12-12）。

## Goals

- Canvas opens quickly enough that board rendering wins over background work.
- Drag, zoom, selection, and editing remain responsive with hundreds of cards.
- Image-heavy cards do not block the main thread during paste or save.

## Current Hot Paths

- `src/components/canvas/ReactFlowCanvas.tsx`: ReactFlow orchestration, selection, connection, board sync bridge.
- `src/components/canvas/CardNode.tsx`: per-card render, editor activation, resize, frame behavior.
- `src/hooks/useCanvasDrag.ts`: drag snapping, frame entry/exit, kanban layout updates.
- `src/hooks/useBoardSync.ts`: board snapshot persistence bridge.
- `src/utils/fileUtils.ts`: image compression and data URL generation.

## Rules

- Continuous pointer and zoom updates should prefer refs, CSS variables, or external stores with coarse selectors.
- Do not subscribe every card to continuously changing values unless the value changes only at thresholds.
- Board persistence should be operation-driven where possible, not a full snapshot on every transient change.
- Expensive card preview, embedding, backup, and metadata work must run after board readiness.
- Image processing should move toward media files and worker/main-process compression rather than base64 in card JSON.

## Next Architecture Split

- Extract `CanvasPersistenceBridge` from `ReactFlowCanvas`.
- Extract `CanvasSelectionLayer` and `CanvasConnectionLayer`.
- Introduce a board model module with `nodesById`, `edgesById`, and explicit patch operations.
- Introduce a media pipeline that stores image files under workspace media storage.

## Round Two Changes

- Canvas interactions now have a pure spatial index for local candidate lookup.
- Connection proximity and lasso selection should avoid scanning every node on every pointer move.
- Drag snapping should query nearby candidates before running precise snap math.
- Board sync has a dirty boundary that can evolve into patch-based persistence without changing disk snapshots.

## Remaining Work

- Move from conservative dirty checks to explicit board patches per operation.
- Keep a long-lived spatial index updated by node changes instead of rebuilding from all nodes.
- Move image compression and storage out of card JSON into a workspace media pipeline.
- Split `ReactFlowCanvas` into focused layers after hot-path behavior is stable.

## Round Three Media Pipeline

- Large pasted images should be stored under workspace media storage instead of embedded as base64 in card JSON.
- Card content should reference media with `hepta-media://<mediaId>/<fileName>`.
- Existing inline `data:` images remain readable and are migrated during idle time.
- Board readiness must not wait for image migration, embedding, backup, or preview generation.

## Media Rules

- Keep small images inline only as a fallback.
- Do not call `canvas.toDataURL()` in interaction-critical paths when a worker or main-process path is available.
- Prefer object URLs or workspace media URLs for display.
- Keep media writes workspace-scoped through Electron's registered workspace path.

## Round Four Card Editor Input Path

Large paste / undo was quadratic. Measured on the browser build (`tests/e2e/editor-large-paste.spec.ts` probe, 4000 paragraphs ≈ 240KB):

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 粘贴 4000 段（同步 dispatch） | 2740ms | 350ms |
| 撤销刚粘贴的内容 | ~2000ms | 40ms |
| 退出编辑再进入后的卡片级撤销（3000 段） | 916ms（单任务 904ms） | 35ms，无 >50ms 长任务 |
| 连续撤销 12 次累计耗时 | 16.9s（单任务 12.3s） | 428ms，无 >50ms 长任务 |
| 提交一次（改 1 个字）长任务 | 84 / 215 / 191ms | 113ms |

根因在 BlockNote 的粘贴/替换链路，不在业务代码：

1. 粘贴事务本身只有 1 步，但 `UniqueID` 插件的 `appendTransaction` 会为每个缺 id 的块单独 `setNodeMarkup`，产生 N 步事务；
2. `@tiptap/extension-link` 的 autolink 插件随后对 `combineTransactionSteps` 出来的 N 步映射做 `getChangedRanges`，内部每个 range 都 `mapping.slice(i).map` / `mapping.invert()`，复杂度 O(N²)；
3. 这条 N 步事务还会进撤销栈，导致一次粘贴要撤销两次、且第一次撤销同样 O(N²)；
4. 卡片级撤销/外部内容替换走 `editor.replaceBlocks(全部块 id, 新块)`，BlockNote 内部对每个待删块各发一步 `tr.delete`，同样撞上上面的 O(N²)。

修复：

- `src/components/editor/utils/pasteBlockIds.ts` + `BlockNoteEditor.tsx`：通过 `_tiptapOptions.editorProps.handlePaste` 拦截达到阈值的粘贴，给切片里所有块级节点预置新 id，再用与 `prosemirror-view#doPaste` 相同的事务构造一次性插入。UniqueID 无事可做，事务回到 1 步，撤销语义恢复为「一次撤销回退整次粘贴」。小粘贴（<150 块）仍走原生路径，行为不变。
- `BlockNoteEditor.tsx`：整篇内容替换改为直接替换 doc 下唯一 `blockGroup` 的子节点，恒定 1 步事务（`setContent` 与外部 content 变更共用）。

配套削减的提交链路开销（编辑大卡片时每次落盘提交都会触发）：

- `CardNode`：只有折叠态才解析 content / 生成 previewHTML 摘要；
- `renderBlocks.postProcessNativeHTML`：只在命中 `data-tag-name` / `data-card-id` / 非预设颜色时才做 DOM 往返；
- `cardStore.getPreviewHTML`：卡片编辑中复用上一次预览，退出编辑（blur）时补一次刷新。

回归：`src/components/editor/utils/pasteBlockIds.test.ts`、`src/stores/cardStore.test.ts`、`src/converters/renderBlocks.previewFixes.test.ts`、`tests/e2e/editor-large-paste.spec.ts`。

## Round Five Bug List (2026-11-19)

真实工作区（643 张卡）问题清单里三条的根因与修复：

| 问题 | 根因 | 修复 |
| --- | --- | --- |
| 新建卡片报 `fs:rename ENOENT _metadata.json.tmp` | 同一路径的写入没有串行化。连续新建卡片时 `addCard` 里的 `flushAll` 与上一轮 flush 重叠，两次写共用 `${path}.tmp`，先完成的 rename 消费掉临时文件，后到的 rename 报 ENOENT（workspace-audit.log 里 3 次失败都是这个模式） | `syncEngine` 增加按路径的写入链：同一路径的写排队执行，顺带保证后排队的数据后落盘；`flushAll` 额外等待 flush 前已开始的写入 |
| 删除卡片卡死 5~8 秒 | `embeddingStore.removeVector` 与增量索引都会触发全量重新聚类，`EmbeddingService.cluster` 是 O(n³) 贪心凝聚 + 字符串键 `Map` 距离缓存，640 张 256 维实测 8.2s，且跑在 Electron 主进程，期间所有 IPC 停摆 | 同一算法改用平铺 `Float64Array` 距离矩阵 + 缓存范数（输出成员与孤儿卡完全一致），640 张实测 8.2s → 0.29s |
| 卡片内从段落尾部反向选中到段落头部，选区失效 | 反向选中的 mouseup 常落在正文外的卡片内边距上，click 目标变成内边距，`CardNode.handleCardClick` 在编辑态无条件 `focusAtCoords`，把选区清成光标；正向选中收尾在正文里所以不复现 | `CardNode` 记录 mousedown 位置，click 位移 > 4px 视为选区手势收尾，跳过 `focusAtCoords`；同一位置普通点击仍照旧定位光标 |

回归：`src/sync/syncEngine.test.ts`（并发写串行化 / flush 等待在途写）、`electron/embedding/EmbeddingService.test.ts`（640 张聚类预算与分区完整性）、`tests/e2e/editor-selection.spec.ts`（反向选区收尾在内边距 + 普通点击定位光标）。
