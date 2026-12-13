# AlphaBase · Codex 与 Claude 共用

简体中文，结论先行。只改与目标相关的代码，沿用现有风格。进度只报新发现，交付说明结果、验证和未验证项。

## 查询与输出

- 复用已有复现、基线和调用链。已读文件只看变化。结构查询优先 CodeGraph，按任务选 `context` 或 `trace`，再用 `explore` 取必要函数。字面量用 `rg`，优先限定在相关目录。
- 每次工具回传最多 1,000 tokens，文本先筛到 3,000 字符以内。禁止直接回传整份长文件、完整 diff、测试日志或工具清单。需要更多证据时按符号、行号或错误分段取，禁止重放相同输出。
- 长命令将完整日志保存在忽略目录 `.tmp/`，保留原退出码。成功只报结果和关键指标，失败先取首个相关错误与栈。复测复用同一脚本和样本。

## Codex 子代理

- 可独立交付的实现、修复和测试任务优先交给 `gpt-6.2-sol`（推理强度 `medium`）。代码结构和调用链由主代理直接查 CodeGraph。
- 主代理把隐含预期写进任务，交代当前问题、目标行为、可改范围、必须保留的行为和验收方法。容易误解的交互给出具体操作和预期结果，附上已有复现或代码入口。
- 子代理回报改动、验证结果和未验证项。主代理对照原始需求检查关键改动和实际效果。

## 改动与验证

- 用补丁精确修改。独立取证和验证可并行，性能计时避免并发干扰。交互问题优先用 Playwright 复现。
- 迭代跑受影响用例。代码改动收尾跑 `pnpm typecheck`、`pnpm lint` 和相关单测，画布或交互改动加对应 E2E。相同条件复用有效结果，全量 E2E 需要时只在收尾跑一次。仅改文档或配置时验证链接和配置生效。
- 仅用户要求时执行 `pnpm build`、打包或推送。提交只纳入本次改动，格式 `type(scope): subject`。分支按任务用 `feature/`、`fix/`、`refactor/` 或 `experiment/`。

## 项目约束

- 保持工作区兼容。卡片 `cards/<uuid>.json`，画板 `boards/_manifest.json` 和 `boards/<uuid>.json`（v2），研究 `projects/<boardId>.json`，回收站 `trash/<uuid>.trash.json`，`media/` 按内容哈希去重。
- 100 张卡片目标 60 fps。预览使用 `previewHTML`，保留 `CardNode` 的 memo 和 ResizeObserver 小于 5 px 的变化过滤。
- 按需查阅 [项目入口](PROJECT.md)、[工具手册](docs/TOOLS.md) 和 [历史问题](docs/lessons-learned.md)。
