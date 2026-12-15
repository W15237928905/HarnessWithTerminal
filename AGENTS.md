# 项目接手指南

先读完本文件，再看[文档索引](docs/INDEX.md)。这是一个最小 Agent Harness 本科毕设。核心问题是人和 Agent 如何在同一个 PTY 上交接控制权、感知变化并继续任务。保持单包、CLI 和小工具面。

## 1. 启动

环境为 Node.js 22+、npm 11。Windows 优先使用 PowerShell 7，确保 `code` 在 PATH 中。按 [README](README.md) 安装。若 npm 阻止脚本，分别运行 `npm approve-scripts node-pty`、`npm approve-scripts esbuild` 和 `npm rebuild`。

- `npm run dev` 启动交互式 REPL。Ctrl+T 接管，Ctrl+] 交还，Ctrl+C 中断，Ctrl+U 清空聊天行，`/quit` 退出。一次性入口为 `npm run agent -- "任务"`。
- 从项目根启动时默认工作区是 `sandbox/`。使用 `--dir=<path>` 指定实验目录，不要让 Agent 在源码目录执行测试任务。`--workspace` 已删除。新增参数兼容 npm 11 的 `npm_config_*` 传递方式。
- 工作区不提供操作系统隔离。`sandbox:reset` 会覆盖样例并清理运行产物，保留会话和录像。回放也会真实执行工具。操作前确认没有要保留的修改。

## 2. 当前状态与入口

| 范围 | 实现与阅读入口 |
|---|---|
| 终端 | `src/terminal/` 管理 PTY、屏幕、命令边界、控制权和事件。动终端前读[终端原理](docs/architecture/terminal.md)与[接管机制](docs/architecture/collaboration.md)。改环境前读[环境模型](docs/architecture/environment.md) |
| Harness | `src/harness/loop.ts` 执行工具批次，`control.ts` 作废旧计划，`intervention.ts` 汇总交还事实。改接口前读[代码链路](docs/architecture/overview.md)，改 Provider 前读[模型接口](docs/harness/provider.md) |
| 交互 | `src/cli/` 负责聊天、审批、提案与接管透传。改 CLI 前读[交互手册](docs/usage/guide.md) |
| 验证 | `test/` 对应源码分层，`scripts/` 包含演示与走查。当前基线见[验证](docs/testing/verification.md)，M1–M4 数据见[历史验收](docs/archive/acceptance.md) |

## 3. 安全与提交

- 禁止打印、跟踪、强制添加 `.env`，也不要把密钥写入源码、日志、文档、测试或提交信息。展示配置仅使用 `describeConfig()`。模板只放占位符。
- 保留 `test/security/no-secrets.test.ts`，改完运行全部安全回归。禁止提交 `dist/`、运行日志、会话、录像、`node_modules/` 或密钥。
- 提交前检查 `git status --short -- sandbox`。按文件暂存，避免 `git add -A` 误提交样例变更。保留演示用的乘法错误。
- 一个提交一件事，保持可构建且测试通过。中文说明使用 `feat:`、`fix:`、`docs:`、`test:`、`refactor:` 前缀。接口或决策变化与文档一并提交。
- [原始需求讨论](docs/archive/conversation_export.txt)只读。历史资料按当时的版本解读。

## 4. 修改终端前

人提出终端实现建议时，先按[八个问题](docs/architecture/terminal.md)评估渲染与会话、宿主配合、数据源、PTY 必要性、平台差异、输入互斥、层次和成本。给出至少两种方案与代价，等确认后实施。未经验证的前提先用 `probe/` 或 `scripts/*-demo.ts` 做最小验证。

## 5. 架构不变量

1. 只有 `src/terminal/pty.ts` 可以创建 PTY。禁止在其它文件使用 `pty.spawn`。
2. 依赖方向为 CLI → Harness / Terminal，Harness 只经 `terminal/index.ts` 使用终端。Terminal 不依赖 Harness、CLI 或模型概念。
3. `write` 只键入，`submit` 才提交。人工输入能抢占，Agent 提交需要租约，异步审批后复核。交还不复活旧审批或旧工具调用，保护未提交的人工草稿。
4. 状态变化必须产生带 `seq` 的事件。一个 TTY 只有一个输入消费者。保持键盘互斥和输入串行，不做独立 attach 客户端。
5. 固定五个内置工具 `read / write / edit / bash / terminal`。bash 执行命令，terminal 管理会话。新增前先在[工具说明](docs/harness/tools.md)论证必要性。可选 task 默认关闭，使用独立上下文和 PTY，共用策略，不递归。
6. `ProviderEvent` 是唯一归一化层。使用 Anthropic Messages、手写 fetch 和 SSE，厂商格式只留在 Provider 中。保持旧录像兼容，见[回放限制](docs/harness/replay.md)。
7. 运行时依赖固定为 `node-pty` 和 `@xterm/headless`，开发使用 TypeScript、tsx、Vitest 和 Node 类型。不加 SDK、框架、状态库或 DI 容器，不拆 monorepo。
8. `CapabilityRegistry` 统一组装内置工具和 MCP，并包装确认流程。四种模式约束 Agent 命令与 setup，权限判断不进 loop。若收窄工具面，在声明与查找共用的列表中过滤。

## 6. 代码约定与易错点

- TypeScript strict、ESM、NodeNext，相对导入带 `.js`。注意 `noUncheckedIndexedAccess`，尽量不用 any。注释使用中文。产品输出经 `cli/print.ts`，脚本允许 console。
- 底层抛出可读错误，工具层转成 `{ text, isError: true }`，维持调用与结果配对。会话按工作区保存，确定性压缩只作用于发给模型的副本。落盘成功后再确认通知。
- xterm 使用 `createRequire` 加载。解析写入是异步的，读屏先 drain。等待安静须看本次读取后的新输出。ConPTY 会绝对定位重绘，接管提示放窗口标题，回显后对齐光标。
- 保留 OSC 路径解码与集成脚本定位缓存。Windows 的 code.cmd 需要经 shell 启动。PowerShell 集成的退出码通常只区分 0/1。无集成或 `HARNESS_SI=0` 时启用推断。
- 终端 cwd 跨调用保留。文件编辑匹配时兼容 LF 和 CRLF，写回保留原行尾。

## 7. 测试与完成标准

- 纯逻辑要有单测，不依赖网络、模型和真实时间。新增 ANSI 场景先造 fixture，用 `await feed()` 断言屏幕。真实 PTY、CLI 或 MCP 进程用例标记 `@integration`。临时目录用 `test/temp-dir.ts`。
- 开发时 `npm run test:fast` 快速检查。交付前运行 `npm run check`，包括类型检查、全部测试、真实终端演示和五项自检。修改终端确认 `detectedBy=osc`，修改工具或循环还需用 `npm run agent` 验证真实模型。
- 更新 README 进度、本文第 2 节与相应主题文档。说明改动、验证结果和遗留问题。
