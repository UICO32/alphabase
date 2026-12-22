# Alphabase

Alphabase 是一款本地优先的桌面知识画布。把零散的笔记、网页和图片收进卡片库，再拖上画板，连成一张看得见全局的思路图。

**[下载最新版](https://github.com/UICO32/alphabase/releases/latest)** · Windows x64（`.exe`）和 macOS Apple Silicon（`.dmg`）

![Alphabase 画板演示。六张笔记卡片按研究问题、观察、访谈和下一步排列，并通过线条相连。](docs/images/canvas.webp)

## 从收集到整理

1. **收进卡片库。** 写一条笔记，剪藏一个网页，或导入一批 Markdown。用搜索和标签快速找回素材。
2. **摆上画板。** 拖出需要的卡片，用连线、分组和批注梳理关系。可在侧栏编辑卡片，同时保留画板上下文。
3. **发现相关卡片。** 在卡片库选一张卡片，点「寻找相似卡片」，按内容相关度找回可能有用的旧笔记。语义检索在本地运行。

画板和卡片保存在自己选择的本地工作区，可以继续维护或备份。

![从「为什么人们会留在书店？」出发，卡片库按相关度展示阅读位、空间动线和访谈笔记。](docs/images/related-cards.webp)

| 卡片库 | 侧栏编辑 |
| --- | --- |
| ![在卡片库中浏览笔记、标签和相关卡片](docs/images/card-library.webp) | ![在右侧编辑笔记时，画板仍在主区域可见](docs/images/side-editor.webp) |

*截图来自当前开发版本。各版本功能见 [更新记录](CHANGELOG.md)。*

## 本地开发

需要 Node.js 22 或更高版本，以及 pnpm 11。

```sh
pnpm install
pnpm electron:dev
```

[项目文档](PROJECT.md) · [反馈问题](https://github.com/UICO32/alphabase/issues)
