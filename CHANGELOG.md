# Changelog

All notable changes to this project will be documented in this file.

## [0.3.1] - 2026-12-13

### 修复
- 安装包启动崩溃：`linkedom` 的 CJS 依赖 `dom-serializer` 未被 electron-builder 打入包内，主进程改为把 `linkedom` 打包进 `main.cjs`
- Ctrl/Cmd+点击只做多选，不再进入卡片编辑；避免编辑聚焦清掉其他卡片选中，对齐与多选恢复可用
- 修正随实现变化的 E2E：对齐选中断言、空工作区回收站用例的弹窗遮挡、卡片编辑弹窗动画时长、卡片工具条按钮数

## [0.3.0] - 2026-12-13

### 工作区容错与恢复
- 加载失败直接进入「修复工作区」弹窗，不再先显示错误页；可在弹窗内切换工作区
- 修复弹窗按「元数据记录 / 当前磁盘文件 / 最近备份」列出文件数与时间，去掉推荐标签
- 修复成功后按当前文件重建记录，不再重复提示同一冲突，也不再弹出「修复 0 项」系统提示
- 冲突判断以画板清单为准，磁盘上的残留/回收站画板文件不再触发修复
- 修复不会把已删除或回收站中的画板从备份复活；恢复旧备份清单时自动剔除这些画板
- 删除画板进入回收站，可恢复到画板列表；删除回收站条目或清空回收站才移除快照与项目元数据（30 天到期清理）
- 切换工作区时取消延迟任务并校验归属；画板清单丢失可从 `boards/*.json` 重建
- 删除画板、切换工作区等破坏性操作会先排空挂起写入

### 画布缩放与性能
- 卡片描边按缩放反算，静止时屏幕恒为 1px；缩略图态隐藏描边，避免位图缩放拉粗发虚
- 滚轮手势启用视口合成层缓存，停手后重栅格化；100 卡全量正文缩放由 42–45 提升到约 50 FPS
- 按钮缩放改为固定档位（10/25/50/100/200/400%），围绕画布中心过渡
- 卡片容器加 `contain: layout style`，输入与局部更新只重算当前卡片
- 长文本卡片缩放：视口变量只写到消费元素、预览态不排版正文、密度淡出改容器 opacity；
  120 张重叠长文本卡滚轮缩放帧 p95 233/183ms → 33ms
- 排空挂起写入按最终路径归并；跨画板移动即时落盘，不会用更早的旧快照覆盖新快照

### 测试与工程
- 新增工作区修复、画板回收站、缩放档位、修复弹窗、跨重载文件系统 mock 等单元与 E2E 回归
- 新增发布工作流：推送 `v*` 标签后在 Windows / macOS 原生环境构建 NSIS 与 DMG，并上传到 GitHub Release
- 修复 CI 的 jsdom 测试环境与 bundle budget 基线

## [0.2.1] - 2026-08-16

### 品牌与发布
- 统一项目、桌面应用、API、文档和测试中的产品名称为 Alphabase
- 生成 Alphabase Windows x64 NSIS 安装包
- 修正 release notes 的 Markdown 换行

## [0.2.0] - 2026-08-16

### 主题研究画布（Project）
- 画布可升级为「主题研究」模式（`projects/<boardId>.json` 元数据独立存储，不污染画板清单）
- 问题列表（Question）与成果（Outcome）管理：成果锚定画布卡片/Frame，可跨问题迁移
- 顶部主题栏（TopicBar）：创建主题、添加/重命名/删除问题、查看成果并一键聚焦画布节点
- 拖拽卡片/Frame 至主题栏可直接置入成果；悬停时高亮相关卡片提示

### 媒体管道
- 新增 `media:storeFile`：媒体按文件路径流式导入（大文件不再整读进内存）
- 导入时按内容 SHA-256 去重（同一文件重复拖入只存一份），原子化复制与变体生成
- 图片自动生成多档 webp 变体（依赖已存储原文件，保证与内容哈希一致）
- CSP 增加 `media-src` 以支持视频类媒体

### 画布与交互
- 缩放与拖拽性能优化（减少 per-frame 重渲染、非阻塞光标定位）
- 多选缩放器（MultiSelectionScaler）、弧形角柄、卡片等比缩放、媒体节点吸附
- 画板视口（viewport）持久化与恢复
- 暗色模式卡片描边降亮、圆角裁切修复；多选/编辑态黑边问题消除
- 编辑态焦点行为修正（编辑中取消选中其他节点、卡片切换无残留）

### 卡片库与语义
- 本地向量索引可靠性修复（增量重试、缺失模型降级）
- 相关性排序可脱离当前编辑卡片独立激活（relatedSourceCardId），源卡片删除时自动回退
- 「寻找相似卡片」入口（摘要菜单）；拖拽卡片时画布内相关卡片虚线提示
- 密度总览（Density Overview）改为纯空间全览

### 可靠性与运维
- 文件系统备份/恢复服务（backupStore）、备份摘要与冲突恢复改进
- workspace 数据丢失审计日志（auditWorkspaceHealth）
- 新设置「关于」页（应用版本）；打包产物清理 source map 与 TS 源码
- 移除失效的手工 e2e 脚本（引用已废弃 API），补充 unit/CSP 测试

## [0.1.0] - 2026-06-09

首个打包版本。从 tldraw 迁移到 React Flow 的画布知识管理桌面应用。

### 画布核心
- React Flow 画布替代 tldraw，解决编辑器冲突
- 卡片节点（CardNode）内嵌 BlockNote 编辑器
- Frame 节点替代 Section，支持跨 Frame 拖拽
- 连接线系统：拖拽连线、自动吸附、移动时实时更新
- 卡片对齐工具栏（AlignmentToolbar）
- Ctrl+C/V 复制粘贴卡片，支持跨画板
- 双击画布空白区域创建卡片
- 图片行块（ImageRowBlock），锁定宽高比缩放
- 50+ 卡片性能优化：视口裁剪、精确通知、memoization

### 卡片库与面板
- 卡片库视图（CardLibraryView）
- 画板库视图（BoardLibraryView）
- 右侧面板：编辑器/网页预览切换
- WebviewPanel：卡片内链接点击打开网页预览
- Clip 视图切换：卡片操作栏内嵌 clip toggle
- 设置面板：高斯模糊、固定高度、跟随系统主题

### 数据持久化
- 文件系统持久化替代 localStorage
- 原子写入 + 备份轮转
- 回收站（trash）支持
- 同步引擎（syncEngine）自动保存
- 工作区切换与冲突检测

### 嵌入与语义搜索
- EmbeddingService：ONNX Runtime 本地嵌入
- 文本提取：BlockNote JSON → Markdown
- 嵌入向量存储与检索

### 内容剪辑
- URL 剪辑器：小红书/微信公众号/通用网页
- Sharp 图片压缩下载
- IPC 主进程剪辑流程

### 3D 地形视图
- TopographyView：Three.js 3D 地形
- 聚类缓存 + LLM 命名

### Electron
- Splash Window：深色主题、进度动画、IPC 通信
- 启动性能优化：temp file 即时加载
- ready-to-show fallback 防止卡死
- 预加载脚本暴露 electronAPI
- ELECTRON_RUN_AS_NODE 防护（dev 模式）

### 重构
- 类型化事件总线替代 window.dispatchEvent
- 消除 any 类型，集中 CardNodeData 类型
- 面板系统重构：分段控件、标签子组件
- 同步/转换/存储目录迁移
- domino → linkedom 替换

### 测试
- cardStore / boardStore / trashStore 单元测试
- syncEngine 写入/删除/flush 测试
- geometry / cardStyles / fileUtils 单元测试
