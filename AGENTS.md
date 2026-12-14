# AGENTS.md — 接手须知

> 给任何接手这个项目的智能体（人也可以读）。**先读完这份，再读 `docs/`。**
> 目标：让你在 10 分钟内能跑起来、能改对地方、不破坏已经验证过的设计。

---

## 0. 30 秒速览

**这是什么**：一个最小 Agent Harness（毕业设计）。它的 `bash` 工具不是「spawn 子进程」，而是
**写入一个由人与 Agent 共同持有的 PTY 会话**——人可以实时看见、随时接管。

**当前进度**：共享终端、工具、记忆与评估已接通。交互式 REPL 支持任务中接管、旧计划失效和同一任务内恢复。历史验收见 [30](docs/testing/30-acceptance-history.md)，当前行为见 [08](docs/architecture/08-terminal-model.md)。

**立刻验证环境（四条命令；更省事的一条 `npm run check` 见 §4，但不含真实模型；怎么读见 `docs/16`）**：

```bash
npm run typecheck                 # 无输出 = 通过
npm test                          # 测试规模见 docs/testing/16
npm run term                      # 真实 PTY，应看到 detectedBy=osc
npm run agent -- "看看项目结构"    # 真实模型，应看到 ▸ bash 调用与结果
```

---

## 1. 项目定位

```
        ┌──────────┐        ┌──────────┐
        │  Agent   │        │  Human   │
        └────┬─────┘        └────┬─────┘
             │                   │
             └────────┬──────────┘
                      ▼
              ┌───────────────┐
              │ Shared PTY    │
              └───────┬───────┘
                      ▼
                真实 Shell / OS
```

一句话：**把终端从「Agent 独占的 I/O 管道」变成「人和 Agent 共同持有的工作空间」。**

**不要做的事**：不要把它做成「又一个 Claude Code 复刻」。工具面、UI、功能都刻意做小，
见 §5 与 §13。评审看重的是「共享终端 + 控制权协商」这条主线能不能跑通、能不能讲清楚。

---

## 2. 当前状态（接手时先核对）

| 模块 | 文件 | 状态 |
|---|---|---|
| PTY 封装 | `src/terminal/pty.ts` | ✅ 含 shell integration 自动注入 |
| 屏幕模型 | `src/terminal/screen.ts` | ✅ `@xterm/headless` + `drain()` 语义 |
| OSC 解析 | `src/terminal/osc.ts` | ✅ 633 / 133 / 1337，含跨 chunk 切断 |
| 状态机 | `src/terminal/state.ts` | ✅ 两级「是否在等输入」 |
| 本轮重构 | `src/terminal` · `src/harness` · `src/cli` | ✅ 并发默认会话去重、关闭等待、Agent 原始输入仲裁、模型 setup 走策略、跨终端提案、MCP 动态刷新、按会话与终端归属指标 |
| 会话门面 | `src/terminal/session.ts` | ✅ **T3 已接线**：submit 自动申请 floor、`BeforeSubmit` 钩子（allow/block/rewrite）、人写入自动抢占 |
| 终端管理 | `src/terminal/manager.ts` | ✅ `TerminalManager`：create / list / get / kill / killAll、命名、default 懒创建、优雅关闭 |
| Env 模型 | `src/terminal/env.ts` + `manager.ts` | ✅ **T13**：L0 快照（默认剔除名字像密钥的变量）← L1 `.harness/env.json` profile ← L2 显式覆盖；`setup` 重放；`env_fingerprint`；**cwd 默认继承默认终端** |
| 配置 | `src/config.ts` | ✅ `.env` 解析 + key 脱敏 |
| Provider | `src/harness/provider/anthropic.ts` | ✅ 手写 fetch + SSE，流式 tool_use |
| AgentLoop | `src/harness/loop.ts` | ✅ 多轮工具调用 + 系统提示 |
| 工具 | `src/harness/tools.ts` | ✅ **五个**：read / write / edit / bash（带 `terminal` 参数）/ terminal |
| 事件流 | `src/terminal/events.ts` | ✅ `EventLog`：seq / JSONL / `since` / `watch` 合流 / `dirSink` 落盘 |
| 控制权 | `src/terminal/floor.ts` | ✅ `FloorControl`：agent 租约 / 人可强占 / 自动过期 / 事件进流（已接线 T3） |
| 策略/拦截 | `src/harness/policy.ts` / `guard.ts` | ✅ 四档模式（delegate/share/propose/observe）+ 21 条命令规则 + ask/block/rewrite |
| 接管和恢复 | `src/harness/control.ts`、`intervention.ts` | 任务级信号失效，终端级事实回流，交还后重新决策 |
| CLI | `src/cli/` | ✅ REPL：`/run /take /screen /term /mode /send /key /abort /skill /mcp /tools`、`Ctrl+T` 接管、提案预填 |
| Skill | `src/harness/capability/skill.ts` | ✅ **T10**：扫描 `<workspace>/.harness/skills/`（`SKILL.md` 优先、单 `.md` 回退）→ 系统提示只列「名字+描述+路径」；正文/代码/资源由模型用 `read` / `bash` 自己用；`/skill` 可列可看 |
| MCP | `src/harness/capability/mcp.ts` | ✅ **T11**：手写 stdio JSON-RPC client（initialize → tools/list → tools/call、分页、超时、崩溃摘除、大结果落盘）；工具名 `mcp__<server>__<tool>` 动态并入工具面；`/mcp` 可看状态 / 重连 / 看 stderr；fixture server 兼作演示与测试 |
| 能力注册表 | `src/harness/capability/registry.ts` | ✅ **T12**：工具面的**唯一组装点**（内置 + MCP）与**唯一裁决点**（`ask` 名单走 `policy.confirmTool`，fail-closed）；权限靠包装 `ToolDef` 实现，**权限逻辑不进 `loop`**；`/tools` 可看来源 |
| 会话记忆 | `src/harness/store.ts` | ✅ **T14**：`<workspace>/.harness/sessions/<id>.jsonl`（meta + 每轮完整 messages，append-only）；`--resume` 恢复对话；`sandbox:reset` 不删 |
| 压缩 | `src/harness/context.ts` | ✅ **T15**：超 60 条截断到最近 40 条（对齐「纯文本 user」边界，不拆 tool 对）；只压「喂模型」的那份，落盘仍完整 |
| 子代理 | `src/harness/subagent.ts` | ✅ **T16**：`task` 工具，**默认不注册**（`--subagents` 才开）；独立 messages + 独立 TerminalManager；工具面 `read/write/edit/bash`（不可递归）；复用同一个 Policy |
| 录制回放 | `src/harness/provider/recorder.ts` | ✅ **T17**：录 `ProviderEvent` 到 `.harness/records/<name>.jsonl`；`--replay` 不联网不需要 key，**工具仍真执行**（详解见 `docs/harness/23`） |
| 交付层（M4） | `src/harness/metrics.ts` + `scripts/check-all.ts` / `demo-check.ts` / `metrics.ts` / `eval-run.ts` | ✅ **T18–T20**：`npm run check` 一键全检 / `demo:check` 5 marker（无模型）/ `metrics` 离线 CSV / `eval` 12 组走查；**T21 attach 已砍** |

当前验证见 [16](docs/testing/16-verification.md)。

## 3. 环境与首次运行

```bash
npm install

# ⚠️ 必须先做，否则原生绑定与构建工具都起不来（npm 11 默认拦截 install scripts）
npm approve-scripts node-pty
npm approve-scripts esbuild
npm rebuild

cp .env.example .env     # 然后填入真实 key
```

前置条件：

- Node ≥ 22（实测 26.5）；npm 11。
- **Windows 首选 PowerShell 7（`pwsh`）**：它是 Windows 上唯一支持 VS Code shell integration 的 shell。
- 想用 shell integration 需要 `code` 在 PATH（脚本靠 `code --locate-shell-integration-path pwsh` 定位）。
  没有也能跑，会自动降级为启发式；也可用 `HARNESS_SI=0` 强制关闭。

---

## 4. 常用命令

| 命令 | 用途 | 要模型吗 |
|---|---|---|
| `npm test` | 全部单测（含 4 条密钥安全回归） | ❌ |
| `npx tsc -p tsconfig.json --noEmit` | 类型检查（必须干净） | ❌ |
| `npm run term` | 终端层 6 个场景演示 | ❌ |
| `npm run term -- --no-si` | 同上，强制启发式，用于对比两条路径 | ❌ |
| `npm run agent -- "<任务>"` | 一次性任务：真实模型 + 共享 PTY | ✅ |
| `npm run dev` | **交互式 REPL**（`Ctrl+T` 接管、斜杠命令） | ✅ |
| `npm run dev -- --resume[=<id>]` / `--record=x` / `--replay=x` / `--subagents` | M3：续对话（省略 id=最近一次，id 支持前缀）/ 录制 / 回放 / 子代理（工具面 +task）；工作区统一 `--dir=<path>` | 部分 ❌ |
| `npm run sandbox:reset` | 把 `sandbox/` 恢复到初始状态（保留 `sessions/`、`records/`） | ❌ |
| `npm run check` | **一键全检**：typecheck + 单测 + 终端演示 + 演示路径自检 | ❌ |
| `npm run demo:check` / `metrics` / `eval` | 演示自检（5 marker）/ 离线指标 CSV / 12 组案例走查 | 部分 ✅ |

---

## 5. 架构不变量（硬规则，违反即 bug）

1. **PTY 只能在 `src/terminal/pty.ts` 里创建。** 其他文件出现 `pty.spawn` 一律视为错误。
2. **依赖方向单向**：`cli → {terminal, harness}`，`harness → terminal`（只经 `terminal/index.ts`），
   **`terminal` 永远不 import `harness`**。terminal 层不许出现 LLM / message / token 概念。
3. **`write()` 与 `submit()` 必须分开**：write 只键入不回车，submit 才回车。这是「提案模式 /
   提交前编辑」的唯一落点，合并了两者就丢掉了核心能力。
4. **一切状态变化必须产出带 `seq` 的事件**（已实现：`terminal/events.ts` 的 `EventLog`）。不产事件的变更不可测、不可回放。
5. **工具面固定 5 个**：`read` / `write` / `edit` / `bash` / `terminal`。其中 `bash` 只管**执行**，
   `terminal` 只管**生命周期**（create/list/read/keys/kill），两者不许合并。想加第 6 个，先在
   `docs/harness/06-tool-surface.md` 里论证现有 5 个表达不了。`task`（子代理）是唯一预留的可选工具，默认不注册。
6. **`ProviderEvent` 是唯一的归一化层**：`loop` 及以上不许出现任何 Anthropic 格式。换 API 格式只改
   `provider/*.ts`，且**不能让已录制的回放数据失效**。
7. **依赖清单固定**：运行时 `node-pty` / `@xterm/headless`（当前已装）；`zod` 与官方 MCP SDK **刻意不引入**（MCP 手写）。开发 `vitest` / `tsx` / `typescript` / `@types/node`。
   **不要引入 SDK、Web 框架、TUI 框架、state 库、DI 容器**（理由见 §13）。
8. **不拆 monorepo**。单包 + 目录边界，`src/terminal` 可以整体搬走。

---

## 6. 目录地图

```
src/
├── config.ts              .env 加载、端点拼接、redact()
├── terminal/              交互终端工具（不依赖 LLM）
│   ├── index.ts           ← 唯一对外出口，harness 只能从这里 import
│   ├── pty.ts             node-pty 封装 + shell integration 定位
│   ├── screen.ts          @xterm/headless 屏幕模型（write 异步，须 drain）
│   ├── osc.ts             OSC 633/133/1337 增量扫描
│   ├── state.ts           prompt/running/done + 两级输入检测
│   ├── session.ts         TerminalSession 门面（单个会话）
│   ├── manager.ts         TerminalManager（多终端生命周期，见 docs/08）
│   ├── events.ts          EventLog：带 seq 的事件流 + JSONL 落盘/回放
│   ├── floor.ts           FloorControl：agent 租约 / 人可强占 / 自动过期
│   ├── env.ts             L0–L2 环境模型（profile / setup / fingerprint）
│   └── types.ts           公共类型
├── harness/
│   ├── capability/       skill / mcp / registry / types（M2）
│   ├── provider/types.ts  Message / ProviderEvent / ToolSpec
│   ├── provider/anthropic.ts
│   ├── provider/recorder.ts  录制回放（M3/T17：RecordingProvider / ReplayProvider）
│   ├── control.ts         单次任务的暂停与计划失效
│   ├── intervention.ts    人工介入版本与恢复事实
│   ├── loop.ts            AgentLoop + buildSystemPrompt
│   ├── store.ts           会话记忆（M3/T14：SessionStore，工作区级 JSONL）
│   ├── context.ts         上下文压缩（M3/T15：compactMessages / mergeTurnDelta）
│   ├── subagent.ts        task 子代理（M3/T16：默认不注册，独立 messages + 独立 PTY）
│   ├── metrics.ts         指标（M4/T19：离线解析 events + sessions，纯函数）
│   ├── guard.ts           危险命令规则（deny / danger / warn + 改写建议）
│   ├── policy.ts          四档模式 + BeforeSubmit 钩子装配
│   └── tools.ts           read / write / edit / bash / terminal
└── cli/                   交互层（唯一读 stdin 的地方）
    ├── repl.ts            主循环 + 斜杠命令
    ├── input-router.ts    chat ⇄ passthrough 字节转发
    ├── prompt.ts          TTY 用 readline / 非 TTY 用行切分器
    ├── raw.ts             raw mode 进出
    └── print.ts           三类输出块 + 状态行

sandbox/                  **agent 的测试工作区**（默认工作目录，可随手改坏再 reset；MCP fixture 在 sandbox/mcp-demo-server.mjs）
scripts/                   term-demo.ts / agent-demo.ts / check-all.ts / demo-check.ts / metrics.ts / eval-run.ts（演示、检查、指标、走查；允许 console）
test/                      terminal/ · harness/ · capability/ · e2e/ · config.test.ts · tools.test.ts · security/
docs/                      按功能分文件夹（overview/architecture/harness/usage/testing/demo/handoff），见 §14
probe/api-probe.mjs        零依赖 API 探针（连通性/流式/工具调用/回填）
```

---

## 7. 代码约定

- **ESM + NodeNext**：相对导入**必须带 `.js` 后缀**（`import { x } from './foo.js'`）。
- **strict TS**，`noUncheckedIndexedAccess` 已开（数组取值要 `!` 或判空）。
- 注释与提交信息用中文；技术术语保留英文。
- 产品代码里不要 `console.log`（`scripts/` 例外）。要在 CLI 里输出，走 `cli/print.ts`。
- 错误处理：底层 `throw new Error(可读消息)`；工具层捕获后转成 `{ text, isError: true }` 回给模型，
  **不要让异常冒泡把 loop 打断**。
- 尽量不用 `any`。现有例外：`anthropic.ts` 里 SSE 事件体的 `any`（厂商事件无稳定类型）。

---

## 8. 测试要求

- **纯逻辑必须有单测**，且**不依赖网络、不依赖模型、不依赖真实时间**。
- 终端相关：优先用**合成字节流 / fixture**（像 `test/terminal/osc.test.ts` 那样），不要对着活终端调。
  新增 ANSI 场景时，先造 fixture 再改实现。
- 屏幕类断言用 `await feed()`（write + drain），**直接 write 后立刻断言会读到旧内容**。
- 改完终端层必须真机跑 `npm run term`；改完工具/循环必须跑 `npm run agent`。
- **不要删除 `test/security/no-secrets.test.ts`**，它防的是密钥泄露事故。

---

## 9. 安全红线

1. **永远不要把 `.env` 的内容打印出来**，包括调试、日志、报错、测试输出。要打印配置只用
   `describeConfig()`（key 会被脱敏成 `****后4位`）。
2. **永远不要 `git add -f .env`**，也不要把 key 写进代码、文档、测试、示例、commit message。
3. `.env` 已被 `.gitignore` 排除（第 10 行）；`.env.example` 只有占位符。
4. 改完跑 `npm test`——里面有 4 条安全回归，会检查「.env 是否被忽略 / 是否被跟踪 / 已跟踪文件里
   有没有 key 形态的字符串 / 模板是否只有占位符」。

---

## 10. 已知陷阱（都踩过，别再踩）

| # | 陷阱 | 现象 / 处理 |
|---|---|---|
| 1 | `@xterm/headless` 只有 CJS 构建 | Node ESM 里 `import { Terminal }` 抛 "does not provide an export named 'Terminal'"。已用 `createRequire` 解决，别改回具名导入 |
| 2 | xterm 的 `write()` 是异步的 | 写完立刻读屏幕会读到空的。读之前必须 `await screen.drain()` |
| 3 | `read()` 的「安静」判定 | 必须以本次 read 的**开始时间**为基准，否则命令还没输出就因旧 idle 立刻返回。已用 `sawNewOutput()` 处理 |
| 4 | `OSC 633;P` 的值也有 `\xAB` 转义 | Windows 路径会被解析成 `E:\x5cwork`。已在 `osc.ts` 里 `decodeOscEscapes` |
| 5 | PowerShell 的 `633;D` 只报 0/1 | `cmd /c exit 7` 会上报 1。判断成败够用；要精确码需再 `bash("$LASTEXITCODE")`。这是 VS Code 脚本行为，不是 bug |
| 6 | ConPTY 退出噪音 | `pty.kill()` 时 `conpty_console_list_agent` 抛 `AttachConsole failed`，`pty.ts` 已 try/catch |
| 7 | npm 11 拦截 install scripts | 见 §3，不 approve 就没有原生绑定 |
| 8 | Windows 上 `code` 是 `.cmd` | `execFileSync('code', …)` 会失败，必须走 shell（已用 `execSync`） |
| 9 | shell integration 启动慢 ~1s | 定位脚本要 spawn 一次 `code`。已缓存结果；`HARNESS_SI=0` 可关 |
| 10 | 终端是共享的、有状态的 | 测试/演示别在真实 cwd 里做破坏性操作；`bash` 的 cwd 跨调用保持，不要写 `cd x && y` |
| 11 | **人 write 会自动抢占控制权** | 人敲一下键盘 `floor.owner` 就变 `human`，此后 agent 的 `submit` 被拦成 `blocked`，直到调用 `floor.handback()`；交还后未提交的人工草稿仍受保护 |
| 12 | **别在项目根目录直接让 agent 跑** | `npm run dev` 会自动把工作区设成 `./sandbox`（不存在则创建）；要用别的目录就 `--dir=<dir>`。指向项目根（`--dir=.`）会打印警告——agent 可能改到自己的源码 |
| 13 | **`edit` 与 CRLF** | Windows 上工作区文件常是 CRLF（`core.autocrlf=true`），而 `read` 拆行后模型看到的是 LF。`tests/tools.test.ts` 已覆盖「CRLF 文件 + LF old」；`edit` 内部会归一化行尾并保持原文件风格，别改回裸 `indexOf` |
| 14 | **别在测试后 `git add -A`** | sandbox 里可能正躺着 agent 的改动：`a75d9ac` 就是这样把「已修好的 calc.js」提交了，导致 reset 后基线再没有 bug。提交前先看 `git status sandbox/`，只 add 自己要改的文件 |
| 15 | **接管提示不能占屏幕行** | ConPTY 用**绝对行号**重绘；横幅/空行会让宿主光标与 PTY 光标错位，表现为退格跳行、虚影。提示放**窗口标题**，回放后用 `session.cursor()` 对齐（`72843fe`） |
| 16 | **`Ctrl+C` 不等于清行** | 本实现里 `Ctrl+C` = 向终端发 SIGINT（不清 readline 输入行）；清行用 `Ctrl+U`。提案模式下若用 Ctrl+C 再回车，会把预填的 `/run ...` 执行掉 |
| 17 | **npm 11 不转发自定义 flag** | `npm run dev -- --mode=delegate` 里的 `--mode` 会被 npm 当成自己的配置，**不进 `process.argv`**（只写成 `npm_config_mode` 环境变量）。`src/index.ts` / `agent-demo.ts` 已读该环境变量兜底，所以文档里的写法仍可用；新增 flag 时别忘了加这条兜底 |
| 18 | **`--workspace` 已删除** | 统一用 `--dir=<path>`；直接传 `--workspace` 会报错 |
| 19 | **回放时工具有副作用** | `--replay` 只替换模型，`bash` 照常真执行——录像里的 `rm` 会真的删。**回放前先 `npm run sandbox:reset`**，否则模型台词对不上现场（`docs/harness/23`） |
| 20 | **`sandbox:reset` 不删记忆与录像** | `git clean` 带了 `-e sandbox/.harness/sessions -e sandbox/.harness/records`；想清空自己删对应目录。换 `--dir=` 换工作区 = 换一份记忆 |
| 21 | **`cmd.exe` 没有 shell integration** | 自动降级到启发式（`detectedBy=heuristic`），功能不减、只慢；要稳定演 OSC 就统一用 `pwsh` |
| 22 | **`npm run dev` 里 `Ctrl+C` 不退出** | 被 readline 拦截并转发给终端（停当前命令），REPL 存活；退出用 `/quit` 或 `Ctrl+D`。`Ctrl+C` 只在一次性模式（`npm run agent` / `npm run term`）才会结束进程 |

---

## 11. 改完之后怎么算完成（DoD）

```bash
npx tsc -p tsconfig.json --noEmit    # 必须无输出
npm test                              # 必须全绿
npm run term                          # 改过终端层就要跑，确认 detectedBy=osc
npm run agent -- "跑一个真实小任务"    # 改过 loop/tools 就要跑
```

更省事：`npm run check` 串起 typecheck + 单测 + term-demo + demo:check（不含真实模型，改完先跑它）。

外加：

- 更新 `README.md` 的「当前进度」表；
- 更新本文 §2 的状态表；
- 若改了接口或决策，同步对应的 `docs/` 文件（见 §14 的「谁拥有什么」）。

---

## 12. 项目进度

M1–M4 已验收，记录见 [30](docs/testing/30-acceptance-history.md)。M5 已有论文大纲。共享终端的接管与恢复见 [08](docs/architecture/08-terminal-model.md)。

## 13. 决策记录（**不要重新论证这些**）

| 决策 | 结论 | 一句话理由 |
|---|---|---|
| 语言 | TypeScript（Node） | 唯一一个已在本机实测打通关键路径的栈：`node-pty` 自带 win32 预编译、`@xterm/headless` 可用、`code --locate-shell-integration-path` 可取脚本 |
| API 格式 | **Anthropic Messages**（`/anthropic/v1/messages`） | Responses 是「服务端管会话」，本项目正是那个会话管理器；Messages 无状态、`tool_use`/`tool_result` 回填即 append |
| 是否用官方 SDK | **不用**，手写 fetch + SSE | 网关路径非标准、录制回放需要原始事件、少一个依赖、出错看得懂。**若 SSE 卡超过 2 天，可改用 SDK** |
| UI | 只有 CLI，无 TUI 框架 | 减少开发量；且「一个 TTY 只有一个 stdin」让控制权成为可验证的系统性质 |
| 工具数量 | 5 个 | 相信模型：shell 能做的就不做成工具；但**执行**（`bash`）与**生命周期**（`terminal`）是两件事，分开更不容易用错（详见 `docs/06`、`docs/08`） |
| VT 解析 | 复用 `@xterm/headless` | 宽字符/备用屏/bracketed paste 是 20 年的坑，自己写必翻车 |
| shell integration | 复用 VS Code 的 MIT 脚本 | 已实测可脱离 VS Code 使用；协议（OSC 633/133）自己解析 |
| 目录结构 | 单包，`terminal` / `harness` / `cli` 三分 | 对应毕设两部分划分，且能各自独立演示 |
| 会话记忆位置 | **工作区级** `<workspace>/.harness/sessions/` | 对话与代码仓库解耦；不同工作区就是不同会话（用户定的） |
| 压缩方式 | **确定性截断，不调模型** | 多一次调用 = 多一份不确定性（费用/延迟/摘要抽风）；最小版可预测、可单测 |
| 子代理形态 | `task` 默认不注册；独立 messages + 独立 PTY；不可递归；复用同一 Policy | 保持「5 个工具」的主线不被稀释；最小版单层串行 |
| 回放范围 | 只替换**模型**，`bash`/MCP 仍真执行 | 断网可演的前提；不把终端与文件系统也「假掉」 |
| T21 attach | **不做** | 成本高，且会破坏「一个 TTY 一个 stdin」的可验证性；第二视角用 `/screen` + `--events` + `--record` 覆盖，论文写「未来工作」 |
| 工具管控 | **M4 不做工具级权限**：四档模式约束 Agent 提交（`bash` 与模型触发的 `setup`）；「模型能看见哪些工具」是另一层面的开关，最初就定最小实现。若将来做，**在声明层过滤工具列表**（模型看不到 = 访问不到），**不在执行层拦** | 范围外的最小实现；设计与现状矩阵见 `docs/harness/06` |

---

## 14. 文档地图

见 [索引](docs/INDEX.md)。改终端前读 03、08、09，改 CLI 前读 12，改接口读 05，改环境读 11，改 Provider 读 07。原始需求讨论只读。

## 15. 提交约定

- 中文 commit message，前缀用 `feat:` / `fix:` / `docs:` / `test:` / `refactor:`。
- **一个 commit 一件事，提交后仓库必须能 build、测试必须绿。**
- 不要提交：`dist/`、`.harness/`（日志）、`.env`、`node_modules/`。
- 改动接口或架构决策时，同一个 commit 里同步文档（§14）。

---

## 17. 与人类协作者的约定

1. **人类对终端实现提建议时，先评估、不要直接改代码。**
   依次回答：属于渲染还是会话？需要宿主终端配合吗？数据源是字节流/屏幕/事件？必须用 PTY 吗？
   平台差异怎么办？会不会破坏模态互斥与输入串行化？归哪一层？代价与替代方案？
   （完整清单见 `docs/architecture/09-terminal-primer.md §8`。）
2. **给出评估后等确认**：至少给两个选项 + 一句话成本，再说「要不要做」。
3. **不要基于未经验证的前提写代码。** 前提不确定就先做最小验证（像 `probe/` 与 `scripts/*-demo.ts`）。
4. 改完代码，同一轮里说明「改了什么 / 验证了什么 / 还剩什么」。
