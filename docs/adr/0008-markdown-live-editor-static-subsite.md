# ADR 0008: Markdown 工具改为挂载 MarkdownLive 静态子站

- Status: Accepted
- Date: 2026-11-17
- Related: [0004](0004-host-standalone-static-sites.md), [docs/static-site-integration.md](../static-site-integration.md)

## Context

`src/features/markdown/` 原本是「左侧 Monaco 源码 + 右侧 `marked`/DOMPurify 预览」的双栏实现
（`mode: 'inspect'`，路由 `zh-CN/text/markdown-preview/`）。需求是把它换成
**当前项目 `markdown-live/` 的 Markdown 即时渲染编辑器**：同一份 `contenteditable` DOM，
光标进入块内显示源码标记、离开只显示渲染结果，并复用真实的表格/公式/流程图/代码高亮。

MarkdownLive 依赖 上游 原始 `frame.js`（1.57MB，压缩单行，SystemJS 自启动），它在运行时会：

- 覆盖 `window.$` / `window.editor` / `window.File` / `window.CodeMirror` 等全局；
- 往 `document.body` 注入 20+ 个菜单/对话框/源码容器节点；
- 给 `html`、`body` 与 `#write` 施加全局 CSS（含 `position:fixed` 铺满视口的源码容器）；
- 启动全局单例的 `Brush` 200ms 定时器与大量 `document`/`window` 事件监听。

这些全局副作用与 Next.js App Router / React 的同一页面直接共存会互相污染，
且 `frame.js` 是单实例设计。

## Decision

- 采用项目既有的**独立静态子站**模式（ADR 0004、`docs/static-site-integration.md`）：
  把 `markdown-live/` 的运行时资源（`src/`、`css/`、`lib/`、`vendor/`、`locales/`、
  `appsrc/`、`assets/`）原样复制到 `public/markdown-editor/`，入口为
  `public/markdown-editor/index.html`，全部资源用 `./` 相对路径引用。
  静态导出会原样复制到 `dist/markdown-editor/`，`/markdown-editor/` 由 Nginx 直接服务。
- `MarkdownWorkspace` 改为渲染一个 `<iframe src="/markdown-editor/">`，不再使用
  `CodeEditor` / `marked` / `DOMPurify` 双栏。iframe 提供全局 JS/CSS 隔离，
  避免 `frame.js` 污染主站。
- 主站与子站通过 `window.postMessage` 通信，消息带 `source` 判别字段：
  - 子站 → 主站：`ready`、`markdown-change`、`markdown`（应答 `getMarkdown`）、`error`；
  - 主站 → 子站：`setMarkdown`、`getMarkdown`、`setTheme`、`setSourceMode`、`clear`。
  - 子站以首条 `devtoys-markdown` 消息的 `ev.origin` 锁定来源，之后拒绝其它来源；
    主站只接受来自 iframe `contentWindow` 且 `source === 'markdown-live'` 的消息。
- 主题联动：主站用 `next-themes` 的 `resolvedTheme` 向子站发 `setTheme`，
  子站调用 MarkdownLive 的 `setTheme('light'|'dark')`（切 `#theme_css` href）。
- 保留 `WorkspaceShell` 的外框、`onClear`、复制按钮等既有 UI 约定；状态与消息桥接
  放在 `src/features/markdown/hooks/use-markdown-editor-bridge.ts`，组件保持声明式。
- 更新 `catalog.ts` 中该工具的三语言标题/描述（`title` 的 ja/en 与
  `chineseToolTitles` / `chineseToolDescriptions` 的 `markdown` 项），
  `pathSlug`、`slug`、`category`、`workspace` 保持不变，避免破坏既有 URL 与 sitemap。
- 在 `docs/static-site-integration.md` 增补该子站条目；删除已不再使用的
  `use-markdown-preview.ts`（其 `marked`/`DOMPurify` 依赖仅此处使用，不移除依赖本身）。

## Consequences

- `frame.js` 的全局副作用被限制在 iframe 内；主站其它路由不受影响。
- 子站与主站同源，`frame.js` 本身是可信的本地字节；子站不注册 service worker，
  不发起第三方网络请求。所有 Markdown 处理仍在浏览器本地完成，不新增后端 API。
- iframe 内编辑器与外站之间的文本同步是异步的（postMessage），
  复制按钮使用主站 hook 里缓存的最近一次 `markdown-change` 文本。
- 静态导出体积增加约 9.4MB（MathJax3、CodeMirror modes、mermaid 引擎等），
  这些资源只在访问该工具页时按需由 iframe 加载，不进入主站首屏 bundle。
- `pnpm verify` 会校验类型、Biome、测试与静态导出；子站为纯静态文件，
  不参与 Next.js 编译，但需要人工/浏览器验证 iframe 实际挂载与交互。
  仓库内提供 `scripts/verify-markdown-editor.cjs`（真实 Chromium，9 项断言）、
  `scripts/verify-markdown-theme.cjs` 与 `scripts/diagnose-markdown-iframe.cjs`。

### 实施中发现的两个必需初始化（子站 `index.html`）

浏览器里没有 Electron preload，上游原始 `window.html` 提供的隐含全局缺失。子站入口必须：

1. 在执行任何 `src/*.js` 之前设置
   `window._options = { currentThemeFolder: '' }` 与 `window._documentState`。
   `frame.js` 模块 45 的 `File.readOption()` 与 `File.setTheme()` 里有裸 `_options`
   引用，缺失会直接抛 `ReferenceError: _options is not defined`，导致 Editor 构造失败。
   `currentThemeFolder` 为空前缀可避免拼出 `file://undefined/...` 的 user css 路径。
2. **按 原始顺序预先加载全部 CSS**（bootstrap → mermaid → 图标字体 →
   `base.css` → `base-control.css` → `codemirror.css` → `window.css` →
   `megamenu.css` → `theme.css`），且每个 `<link>` 带
   `data-markdown-live="<文件名>"` 让宿主的 `installStyles()` 幂等跳过。
   `#theme_css`、`#base_user_css`、`#theme_user_css`、`#bg_css` 四个 id 节点也必须存在，
   否则 `File.setTheme()` 里 `getAttribute/setAttribute` 会因 null 抛错。
   若让 `base.css` 晚于 `theme.css` 加载，其 `:root{--bg-color:#ffffff}` 会覆盖深色主题，
   表现为「源码模式正常、即时渲染区仍是亮色」——实测确认并已修正。
3. 补 `locales/{Base.lproj,en-US.lproj}/{Front,Menu,Panel}.json = {}` 占位，
   避免 localize 的 404 被 jQuery 当脚本求值。

## Alternatives considered

- 在 React 组件里用 `useEffect` 动态 `<script>` 加载 `frame.js`：**拒绝**，
  全局单例与 body 注入会污染主站、与 React 生命周期冲突，且主题/路由切换难以清理。
- 把 MarkdownLive 改写成 React 组件 / 用 `marked` 模拟即时渲染：**拒绝**，
  违背「直接复用当前项目编辑器、不重写逻辑」的需求。
- 用普通 `<a>` 跳转到独立子站页面：**拒绝**，需求是「把工具页里的预览改成挂载编辑器」，
  应保持在 `zh-CN/text/markdown-preview/` 工具页内。
