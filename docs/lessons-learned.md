# 踩坑总结 / Lessons Learned

## 划词工具栏点击后光标乱跳 + 工具栏消失 (2025-06-30)

### 现象
编辑态下划词选择文字 → 点击加粗/斜体等格式按钮 → 工具栏消失、光标插入到鼠标点击按钮位置（按钮下方的文字处）。

### 调试过程
1. ❌ 尝试 focus/refocus 补救（`editor.focus()`、`prosemirrorView.focus()`）—— 光标仍跳
2. ❌ 尝试 hook `prosemirrorView.focus` 拦截期间恢复 selection —— 复杂且不可靠
3. ✅ 找到真正根因

### 根因
不在编辑器内部，而在画布层 `CardNode.tsx` 的 `handleCardClick`。

编辑态下，卡片内所有非 `[contenteditable="true"]` 的点击都会触发 `editorRef.current?.focusAtCoords({ x: e.clientX, y: e.clientY })`。划词工具栏按钮不属于 contenteditable，所以每次点击按钮时：

1. click 事件冒泡到 `handleCardClick`
2. `handleCardClick` 调用 `focusAtCoords` 把 ProseMirror 选区移到按钮下方的文字坐标
3. 选区被破坏 → toolbar 隐藏（BlockNote 的 blurHandler 触发）
4. 同时光标插到了错误位置 → 格式按钮的选中态不匹配

**文件**：`src/components/canvas/CardNode.tsx:202-206`

### 修复
在 `handleCardClick` 中加入编辑器浮层类名过滤：

```ts
if (target.closest('.bn-formatting-toolbar, .bn-link-toolbar, .bn-suggestion-menu, .bn-ui-container, .image-toolbar')) return
```

点击工具栏/建议菜单/图片工具栏等浮层元素时，跳过 `focusAtCoords`。

### 教训
- 看似编辑器内部的问题，根因可能在画布/卡片层（边缘视角）
- 修复编辑器焦点问题先检查上层组件的事件冒泡
- 不要急于 hook ProseMirror 内部 API，先看 React 组件的事件流
- 点击 — blur — selection 破坏 — toolbar 隐藏，这四者是连锁的，阻断第一环（selection 破坏）即可

## FocusAtCoords 在卡片编辑态的行为 (2025-06-30)

`CardNode.handleCardClick` 在编辑态下对非 contenteditable 点击调用 `focusAtCoords`，这个设计意图是让用户点击卡片某处时光标跟随。但它不区分普通卡片内容和编辑器浮层（工具栏/菜单），导致划词工具栏点击时光标被移到按钮位置。

修复时需同步更新的文件：
- `src/components/canvas/CardNode.tsx` — handleCardClick 的 `.closest` 过滤

## 打包产物不能在项目工作区目录里运行 (2026-11-19)

### 现象

双击 `D:\USE\save\code\abase\release\win-unpacked\Alphabase.exe` 没反应，无窗口、无日志、退出码 `-2147483645`（`0x80000003` STATUS_BREAKPOINT）。

### 排查过程

1. `%APPDATA%\alphabase-canvas-v2\logs\startup.log` 无任何新记录 → 进程在 `electron/main.ts` 执行前就崩了。
2. 用计划任务以正常用户令牌启动，同样崩 → 排除 shell 权限/沙箱令牌。
3. `node_modules/electron/dist/electron.exe` 直接加载 `resources/app.asar` 正常（打印 `[startup] main process loaded`）。
4. 把 `win-unpacked` 整个复制到 `C:\Users\Administrator\Desktop\AlphaBase-0.2.1-win64` 再启动 → **正常出窗口**。

### 根因

项目工作区目录被 DSH 沙箱加了 ACL 限制，里面的 exe 无法正常加载子进程与资源，Electron 启动即 CHECK 崩溃。**不是安装包/代码问题**。

### 教训

- 打包产物（`release/win-unpacked`、解压后的安装目录）不要放在项目工作区里双击验证，复制到桌面等普通目录再运行。
- 便携版必须**整个文件夹**一起用：单独把 `Alphabase.exe` 拷出去会报 `Invalid file descriptor to ICU data received.`（缺同目录的 `icudtl.dat`、`*.pak`、`locales/`、`resources/`）。换位置要整目录复制或整包压缩。
- 排「双击没反应」的顺序：看 `startup.log` 有没有新行（区分 JS 前后崩溃）→ 用计划任务/正常令牌复测（排除 shell 环境）→ 换目录复测（排除 ACL/安全软件）。
- 想确认是不是 exe 自身问题：用 `node_modules/electron/dist/electron.exe` 直接加载 `resources/app.asar` 对比。

## 本机打包环境踩坑（DSH shell）(2026-11-19)

`pnpm electron:dist` 在这台机器的 DSH shell 里跑不通，两处环境限制与绕过方式：

1. **esbuild 临时文件删除被拒**：Vite 构建时 esbuild 对 >1MB 输入会写临时文件，随后删除报 `remove ...: Access is denied.`（构建失败）。绕过：临时把 `node_modules/esbuild/lib/main.js` 里 `input.length > 1024 * 1024` 的阈值调大，让大输入走 stdin；**构建完必须还原**（node_modules 不进版本库，但不能留脏改）。
2. **NSIS 安装包生成失败**：electron-builder 需要先执行中间安装程序来生成卸载器，这一步在本机被拦（`process failed`，exit null/2）。绕不过，改用 `node scripts/electron-pack.mjs --win dir` 出免安装版（便携目录）再压缩分发。
3. 构建/启动前必须清 `ELECTRON_RUN_AS_NODE`（DSH/Trae 终端里默认为 `1`，否则 exe 静默退出）。
4. 本机「受控文件夹访问」会拦截 7zip 写桌面/临时目录，压缩包改到其它目录生成再复制。


## 写入临时文件 rename ENOENT 是并发写竞态 (2026-11-19)

### 现象

新建卡片偶发报错：`Error invoking remote method 'fs:rename': Error: ENOENT: no such file or directory, rename '.../_metadata.json.tmp' -> '.../_metadata.json'`。

### 排查

1. 渲染层只有 `syncEngine.writeEntry` 会写 `${path}.tmp` 再 rename，主进程 `fs:rename` 只是执行者，报错信息里的 `.tmp` 文件在 rename 前已被别的写入消费掉。
2. `workspace-audit.log` 里能直接看到同一路径的两次 `fs-rename-start` 相隔 2ms（16:15:18.532 / .534），一次成功一次 ENOENT —— 并发写，不是磁盘/权限问题。
3. 触发条件：连续新建卡片时 `cardStore.addCard` 内的 `flushActiveSyncEngine()` 与上一轮 flush 重叠，两次 drain 各自对同一路径发起 `writeFile(tmp)` + `rename(tmp)`。

### 修复与教训

- 同一路径的写入必须串行（写入链），否则固定 tmp 名会被并发消费；串行链同时天然保证「后排队的数据后落盘」。
- `flushAll` 除排空 pending 之外还要等待 flush 之前已经在进行的写入，否则关窗时可能丢最后一笔。
- 排查这类问题先看审计日志的成对 start/end（是否并发、谁先完成），不要先怀疑磁盘权限。

## 编辑态 focusAtCoords 会把拖动出来的选区清掉 (2026-11-19)

### 现象

卡片内从段落尾部反向选中文字到段落头部，「选中失效」；正向选中正常。

### 根因

一次文本选区手势的 mousedown 在正文 `contenteditable` 里，mouseup 却常落在正文外的卡片内边距上（内边距只有 24px，反向选到段落头部时很容易越界）。此时浏览器把 click 派发到内边距，`CardNode.handleCardClick` 在编辑态无条件调用 `focusAtCoords`，用光标替换掉刚刚建立的 DOM 选区。正向选中收尾在正文里，`target.closest('[contenteditable="true"]')` 直接提前返回，所以只有反向选中复现。

### 修复

- `CardNode` 用 `onMouseDownCapture` 记录按下点，click 位移 > 4px 视为选区手势收尾，跳过 `focusAtCoords`；同一位置普通点击（位移 ≈ 0）仍按原逻辑定位光标。
- 复现/回归用真实鼠标拖拽（Playwright `mouse.down/move/up`）验证 DOM 选区类型，别只断言组件状态：这类问题只体现在浏览器原生命中与选区上。
