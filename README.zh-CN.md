# orca-plugin-genui

[English](./README.md) | [简体中文](./README.zh-CN.md)

![Generative UI for Orca](./assets/cover.webp)

面向 [Orca](https://orca.dev)（`v1.4.291+`）的 **Generative UI（生成式交互界面）** 原生插件，参考并移植自 Paseo 的 [`paseo-plugin-genui`](https://github.com/anh-chu/paseo-plugin-genui)（Apache-2.0 协议）。

让 Orca 中的任意 Agent 将回复渲染为实时可交互的 UI 卡片——包括定价/成本测算器、可调权重的决策矩阵、实施计划、PERT 工时估算、SVG 图表、代码审查 Findings 与结构化表单；同时内置 **88 组件 / 176 示例画廊（Gallery）**、**实时 DSL Playground**、**`.genui` / `.ui` 双栏自定义编辑器** 以及**开箱即用的内嵌本地 MCP Server**（支持与 Orca `::orca-visual` 对话流内联预览双联动）。

---

## 核心特性

### 1. 右侧栏 `Gen-UI Gallery` 面板（`whenHidden: "keep"`）
- **Live（实时卡片）**：实时接收 Agent 通过 `render_ui` 推送的可交互卡片，持久化保存历史记录；内置 `+ pricing`、`+ decision`、`+ plan` 一键演示预设；当卡片触发 `Queue(...)` 或 `Other()` 时，底部自动弹出 **Reply Queue** 回复队列抽屉。
- **Gallery（组件展厅）**：内置 **88 个组件目录** 与 **176 个 `.ui` 活示例**，支持关键词检索与 10 大分组筛选（`Layout`、`Content`、`Media`、`Data`、`Inputs`、`Widgets`、`Project`、`Dev`、`Manage`、`Evidence`），支持现场交互试玩、查看/复制源码及一键导入 Playground。`All` 列出全部组件，`Primary` 优先展示同名主示例（如 `Chart.ui`），`All variants` 同时展示所有变体。
- **Playground（实时演练场）**：内置 GenUI DSL 编辑器，支持流式编译、精确到行列号的实时诊断提示、`$state` 响应式状态联动，并可一键发布到 Live。存在错误时会禁止发布并保留草稿，仅有警告时仍可发布。

### 2. 主区自定义编辑器（`.genui` 与 `.ui`）
- 默认以可视化预览方式打开 `.genui` 文件（`priority: "default"`），并为 `.ui` 文件提供可选预览视图（`priority: "option"`，不抢占 Qt 等项目的默认编辑体验）。
- 基于 `orca.document.session()` 与 Orca 文件系统双向同步，支持 **Split（双栏）/ Preview（纯预览）/ Source（纯源码）** 切换。
- 在标签栏 `+` 新建菜单中注册 **Generative UI Spec（`.genui`）** 模板。

### 3. 零配置内嵌本地 MCP Server（`http://127.0.0.1:41927/mcp`）
- 直接内嵌在插件自身的 Node Worker 内，随 Orca 启停全自动托管，无需用户手动启动任何终端或守护进程。
- 通过 `contributes.mcpServers` 自动注册到 Orca（可在 `Settings → MCP servers → From plugins → genui` 查看）。
- **Agent 主动触发引导**：
  - 在 MCP `initialize.instructions` 中自带主动使用行为规范，`render_ui` / `list_genui_components` 采用主动触发型描述，并内置 `genui` 与 `genui-review` 两个 MCP Prompt（适用于默认注入 MCP instructions 的客户端）；
  - 针对 **Lazy MCP 客户端**（如 Antigravity，会将 MCP `instructions` 和工具 Schema 延迟加载而不自动注入系统提示），仓库内置配套 Skill [`skills/orca-genui/SKILL.md`](./skills/orca-genui/SKILL.md) 以保障稳定触发。
- **提供的 MCP 工具**：
  - `render_ui`：同步编译与校验 DSL（语法错误直接返回 `行:列` 诊断，支持 Agent 同轮自愈），推送交互卡片至右侧栏 `Live`；若传入 `scratchDir`（`ORCA_CHAT_SCRATCH_DIR`），同时生成遵循 Orca 无外框主题规范的 `<512 KB` 自包含可交互 HTML（聊天流内原生支持 `Tabs` 切换、`Decision` 实时权重滑块、`Plan` 勾选统计、`Findings` 严重度筛选与代码复制）并返回 `::orca-visual{file="..." title="..."}`。
  - `list_genui_components`：按分组或关键词查询 DSL 语法、动作与组件签名。
  - `get_genui_example`：按组件名或文件名获取内置 `gallery/*.ui` 示例源码。

### 4. 组件覆盖范围（Phase 1 与 Phase 2 规划）
- **Phase 1（已原生实现交互渲染，约 50 个高频组件）**：
  - **Layout**：`Card`、`Row`、`Stack`、`Grid`、`Tabs`、`Details`、`Divider`、`Carousel`
  - **Content**：`Text`、`Callout`、`Draft`、`Metric`、`Badge`、`Icon`、`KeyValue`、`List`、`Sources`、`File`
  - **Data**：`Table`、`Chart`（SVG `bar` / `line` / `area` / `pie` / `funnel`）、`Sparkline`、`Progress`、`Gauge`、`SegmentedBar`、`Steps`、`Timeline`、`Code`、`Diff`
  - **Inputs**：`Slider`、`Stepper`、`Toggle`、`Choice`、`Radio`、`Select`、`Checklist`、`Input`、`TextArea`、`DateInput`、`Rating`、`Swatches`、`Button`、`Form`、`Other`、`FollowUps`
  - **Dev & Manage**：`Json`、`Findings`、`Plan`、`Decision`（支持实时调节权重滑块重排）、`Status`、`Estimate`（PERT P50/P90 计算）、`Roadmap`
- **Phase 2（规划中，当前以结构化降级卡片展示）**：
  - `Load()` / `Snippet()` / `Image()` 工作区受限文件读取、实时 `Changes()` / `Commits()` / `PullRequest()` / `Threads()` / `Environments()`、`Diagram`（Mermaid）、`Map`、`Hotspots`、`Board`、`Waterfall`、`Treemap`、`Acceptance`、`Compare`、`Transcript`，以及回复队列一键直发当前活跃 Agent。

---

## 安装方式

### 在 Orca 中从 GitHub 直接安装
先在 Orca 开启插件系统（`Settings → Plugins`），然后执行：

```bash
# macOS 外部终端若未将 orca 加入 PATH，请使用 /Applications/Orca.app/Contents/Resources/bin/orca
orca plugin install Chulan-824/orca-plugin-genui --json
```

首次安装会打印所需权限清单与审批指纹，确认后按提示附带 `--approve <fingerprint>` 重跑（或在 Orca 界面中点击同意）即可启用。

### 可选：安装配套 Agent Skill（推荐用于 Antigravity 等 Lazy MCP 客户端）
部分 Agent 客户端（例如 Antigravity）对插件注册的 MCP 采用延迟加载（Lazy）机制，初始上下文不会注入 `initialize.instructions` 和工具描述，因此不会主动调用 `render_ui`。可将本仓库内置的 [`skills/orca-genui/SKILL.md`](./skills/orca-genui/SKILL.md) 安装到你的共享 Skills 目录：

```bash
mkdir -p ~/.agents/skills/orca-genui
cp skills/orca-genui/SKILL.md ~/.agents/skills/orca-genui/SKILL.md
```

若本机已安装大量 Skill 担心被上下文预算裁剪，可在全局规则文件（`~/.gemini/GEMINI.md`、`~/.codex/AGENTS.md` 或 `~/.claude/CLAUDE.md`）中额外添加一行触发指针：

```markdown
- 在 Orca 对话中，视觉呈现遵循分工：定制信息图、雷达图、复杂架构图或高保真 UI 原型优先使用 Orca 原生内联 HTML（`orca-chat-visuals`）；当会话存在 `genui` / `genui_*` MCP 且需要权重决策对比、实施计划/工时估算、`$state` 交互计算器、代码审查 Findings/Diff 或多问题表单时，先读取 `~/.agents/skills/orca-genui/SKILL.md` 并调用 `render_ui`（传入 `ORCA_CHAT_SCRATCH_DIR` 并在回复顶层原样输出返回的 `::orca-visual{...}`）。
```

### 插件请求的权限说明
- **执行级别**：`trusted-worker`（在独立 Node 进程运行插件 Worker 与本机 `127.0.0.1:41927` 回环 MCP 服务）
- **能力（Capabilities）**：
  - `storage:own` — 持久化保存 Live 卡片历史与 Playground 草稿
  - `settings:own` — 读取 `mcpPort` 与 `autoVisualPreview` 插件配置
  - `notifications:show` — 按需展示状态通知
  - `workspace:read` — 读取当前工作区名称用于标记 Live 卡片来源

---

## 本地开发与校验

本仓库零第三方 `node_modules` 依赖，Orca 加载时自动转译 TypeScript，免打包构建。

```bash
# 校验插件清单与 Host API 用法
orca plugin validate . --json

# 静态检查所有面板与自定义编辑器入口
orca plugin check . --json

# TypeScript 类型检查
npx -p typescript tsc --noEmit

# 回归测试需要 Node 24+，浏览器用例另需 Playwright 和 Chromium
node --test tests/gallery.mjs tests/playground.mjs tests/live-publication.mjs

# 热重载加载到本机 Orca
orca plugin dev watch .
```

---

## 开源协议与致谢

本项目采用 **Apache License 2.0** 协议开源，详见 [LICENSE](./LICENSE) 与 [NOTICE](./NOTICE)。

本仓库中的纯 TypeScript UI DSL 编译器与求值器（`src/shared/core/`）、画廊检索排序逻辑（`src/shared/logic/gallery-search.ts`）以及内置示例（`gallery/*.ui`）基于 Apache-2.0 协议改编自 [`anh-chu/paseo-plugin-genui`](https://github.com/anh-chu/paseo-plugin-genui) 与 [`ComicBit/bb-plugin-genui`](https://github.com/ComicBit/bb-plugin-genui)。
