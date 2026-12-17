# 2026-12-16 回收站长标题与操作按钮

## 排查

在 Chromium 的模拟工作区中删除一块名称长 315 个字符的画板和一张标题长 320 个字符的卡片。两者均为没有空格的英文字符串，用于模拟长文件名或连续标识符。打开回收站，在点击前检查列表滚动宽度和四个按钮的可见比例。Playwright 点击会自动滚动，单靠点击成功无法发现按钮被挤出视野。

| 窗口宽度 | 列表横向溢出 | 画板和卡片的恢复、删除按钮 |
| --- | ---: | --- |
| 1280 px，修复前 | 2445 px | 4 个按钮的可见比例均为 0% |
| 1280 px，修复后 | 0 px | 4 个按钮全部可见 |
| 400 px，修复后 | 0 px | 4 个按钮全部可见 |

[回收站面板](../src/components/ui/TrashBinPanel.tsx) 的两种条目都使用横向弹性布局。原先标题按不可断开的文本宽度占位，左侧内容无法收窄，操作区被推到列表右侧。

## 改动与收益

- 标题可在连续字符间换行，最多显示两行。悬停可看完整名称，恢复后保留原名。
- 图标和操作区保持原宽。空间不足时操作区整体移到下一行，用户无需横向滚动寻找按钮。
- 只调整列表布局和标题提示，保留原有排序、确认流程、恢复及文件清理逻辑。

## 验证

- [画板与长标题用例](../tests/e2e/trash-board.spec.ts) 和 [卡片持久化用例](../tests/e2e/trash-persistence.spec.ts) 共 6 项通过。覆盖标题提示、两个窗口宽度下的布局、两类条目的恢复、永久删除、取消清空、确认清空和画板重载。
- [回收站面板](../src/components/ui/TrashBinPanel.test.tsx) 和 [回收站状态](../src/stores/trashStore.test.ts) 共 11 项单测通过。类型检查和 ESLint 通过。
- 复测命令为 `pnpm exec playwright test tests/e2e/trash-board.spec.ts tests/e2e/trash-persistence.spec.ts --project=chromium --timeout=120000`。窗口高度为 720 px。未在 Electron 安装版或真实用户工作区验证。
