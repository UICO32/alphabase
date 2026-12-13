# 画布卡片的编辑与存储

2026-12-13 · 基于当前工作区，范围为画布内联富文本编辑和本地工作区写入。

**正文、画布和文件队列分别管理自己的状态。** 正文撤销只改变当前卡片的内容。画布撤销只恢复节点和连线，不改写共享正文。写入与删除在同一路径上互相替换，防抖期间以最后一次操作为准。

## 一次输入如何落盘

| 阶段 | 行为 | 此时最新正文在哪里 |
| --- | --- | --- |
| 进入编辑 | [CardNode](../src/components/canvas/CardNode.tsx) 根据点击坐标进入编辑，[CardContent](../src/components/canvas/card/CardContent.tsx) 从静态预览切换到 CardEditorEntry | 编辑器以卡片 content 初始化 |
| 连续输入 | [BlockNoteEditor](../src/components/editor/BlockNoteEditor.tsx) 标记 dirty，每次变更重置 [400 ms 定时器](../src/converters/richTextUtils.ts)。焦点移出容器或清理编辑器订阅时立即执行 flushPending | 定时器触发前，最新输入可能只在编辑器内 |
| 更新内存 | flushPending 将 editor.document 序列化为 JSON 字符串。[useCardNodeEditing](../src/components/canvas/useCardNodeEditing.ts) 调用 [updateCard](../src/stores/cardStore.ts)，更新 updatedAt、清空 previewHTML 并安排向量重建 | cardStore.cards[cardId].content |
| 排队 | [subscribeCardStore](../src/sync/subscribeStores.ts) 跳过仅预览变化的更新，通过 [转换器](../src/converters/cardConverter.ts) 生成 CardFile。[同步引擎](../src/sync/syncEngine.ts) 按路径防抖 500 ms | 待写队列持有序列化后的文件快照 |
| 写文件 | 同一路径串行执行，先写 .json.tmp，再 rename 到目标路径 | 成功替换后的 cards/&lt;uuid&gt;.json |

正常停笔后约 **900 ms** 才开始写文件，另加调度和 I/O 时间。失焦只提前结束第一段等待。新建卡片时 addCard 还会主动请求刷新同步引擎。聚焦、失焦时记录的历史快照用于编辑历史，不能作为保存成功的依据。

正文归卡片 ID 所有。[画板快照](../src/sync/boardSnapshot.ts) 保存节点、位置、尺寸、节点数据和连线，卡片节点通过 cardId 引用正文。因此同一卡片在不同画板上的引用共享内容。排查文字丢失先查卡片文件，排查位置或引用丢失先查对应的 boards/&lt;uuid&gt;.json。previewHTML 是可重建的预览缓存，CardFile 不保存它。

## 撤销和重做

| 当前焦点 | 快捷键的处理方式 |
| --- | --- |
| 画布卡片正文 | [快捷键处理](../src/hooks/useCanvasKeyboard.ts) 在捕获阶段检查 ProseMirror 的历史深度。有原生历史时交给编辑器处理，耗尽后由[卡片历史](../src/stores/editorHistoryStore.ts)按卡片 ID 回放跨编辑会话的快照。回放不加入原生历史，也不会作为新输入延迟写回。 |
| 画布 | [画布历史](../src/hooks/useHistory.ts)在操作开始前记录节点和连线。撤销时把当前现场放进重做栈，重做时执行反向操作。新操作清除重做分支，切换画板或重新初始化工作区时清空画布历史。 |
| 表单、其他编辑器 | 保留输入控件自身的快捷键行为。 |

撤销使用 Ctrl/Cmd + Z，重做支持 Ctrl/Cmd + Shift + Z 和 Ctrl/Cmd + Y。画布移除只解除引用，重做移除不会删除卡片文件。恢复节点时按 cardId 读取当前正文，跳过已删除卡片和无效连线。回收站[恢复卡片](../src/components/ui/TrashBinPanel.tsx)会清除 deletedAt 并移除回收站记录，原有语义不变。

此前移除只记录了操作前的状态，部分其他操作还要等 500 ms 才补记结果，快速撤销可能少一步。现在不再依赖操作后的定时器。菜单点击也不会冒泡到卡片正文，避免刚恢复的节点自动获得编辑焦点并拦截重做。

## 写盘顺序和失败处理

旧队列分别使用文件路径和带 delete: 前缀的键。按“写入 A → 删除 A → 恢复 A → 强制刷新”执行时，更新已有 Map 项不会改变插入顺序，归并后可能只剩删除。现在两种操作共用文件路径作为键。尚未执行的操作互相取消，已经开始的操作按路径串行完成。

写入或删除失败时，引擎在同一写入链上再试一次。如果已有更新的操作排队，旧版本让位。连续失败会发出 write-error，运行中的引擎保留失败项，留给下一次刷新或新操作替换。flushAll 等待写入链结束，持续失败时仍不能把它当作保存成功的证明。

[窗口关闭处理](../src/hooks/useAppEvents.ts)先同步提交编辑器内的待保存正文，再请求[画板同步](../src/hooks/useBoardSync.ts)，最后刷新文件队列。Electron 的关闭握手会等待 flushAll，受主进程超时限制。浏览器 pagehide 和 beforeunload 只触发 flushNow，不能保证进程退出前 I/O 一定完成。

## 回归验证

- [历史单测](../src/hooks/useHistory.test.ts)覆盖连续撤销、重做、分支替换、清空和容量限制。
- [存储单测](../src/sync/syncEngine.test.ts)覆盖写删交替、定时器、两种强制刷新、临时失败和持续失败后的操作替换。
- [浏览器用例](../tests/e2e/editor-selection.spec.ts)覆盖快速新建后反复撤销和重做、跨编辑会话恢复、移出白板后重做，以及 pagehide 时提交最后一次输入。真实 Electron 窗口退出和系统强制终止仍需单独验证。
- 编辑器交互和既有回归记录见[画布富文本走查](./canvas-rich-text-audit.md)。
