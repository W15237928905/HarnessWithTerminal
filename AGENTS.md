# AGENTS.md — 接手须知

> 给任何接手这个项目的智能体（人也可以读）。**先读完这份，再读 `docs/`。**
> 目标：让你在 10 分钟内能跑起来、能改对地方、不破坏已经验证过的设计。

---

## 0. 30 秒速览

**这是什么**：一个最小 Agent Harness（毕业设计）。它的 `bash` 工具不是「spawn 子进程」，而是
**写入一个由人与 Agent 共同持有的 PTY 会话**——人可以实时看见、随时接管。

**现在到哪**：终端层（events / floor / manager 就绪）与 Harness 层打通，端到端能跑。
**M1 验收完成**：26 个端到端用例全过（见 `docs/13`、`docs/14`），10 个缺陷已修。
**M2 验收完成**：14 个手工用例全过（见 `docs/testing/20-m2-test-plan.md`），产品缺陷 0。
**M3 验收完成**：9 个手工用例全过（见 `docs/testing/24-m3-test-plan.md`），修 2 个集成缺陷（D1 压缩泄漏、D2 reset 删录像）；当时 256 单测。
**M4（交付层）已完成 T18/T19/T20**：`npm run check` / `demo:check` / `metrics` / `eval`，**当前 261 单测 / 25 个测试文件**；
**T21 attach 已砍**；**M4 验收完成（tag `m4-accepted`；D1 五剧本×3 跳过）**（交接见 `docs/handoff/29-m4-handoff.md`）。

**立刻验证环境（四条命令；更省事的一条 `npm run check` 见 §4，但不含真实模型；怎么读见 `docs/16`）**：

```bash
npm run typecheck                 # 无输出 = 通过
npm test                          # 261 个测试 / 25 文件，应全绿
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
| CLI | `src/cli/` | ✅ REPL：`/run /take /screen /term /mode /send /key /abort /skill /mcp /tools`、`Ctrl+T` 接管、提案预填 |
| Skill | `src/harness/capability/skill.ts` | ✅ **T10**：扫描 `<workspace>/.harness/skills/`（`SKILL.md` 优先、单 `.md` 回退）→ 系统提示只列「名字+描述+路径」；正文/代码/资源由模型用 `read` / `bash` 自己用；`/skill` 可列可看 |
| MCP | `src/harness/capability/mcp.ts` | ✅ **T11**：手写 stdio JSON-RPC client（initialize → tools/list → tools/call、分页、超时、崩溃摘除、大结果落盘）；工具名 `mcp__<server>__<tool>` 动态并入工具面；`/mcp` 可看状态 / 重连 / 看 stderr；fixture server 兼作演示与测试 |
| 能力注册表 | `src/harness/capability/registry.ts` | ✅ **T12**：工具面的**唯一组装点**（内置 + MCP）与**唯一裁决点**（`ask` 名单走 `policy.confirmTool`，fail-closed）；权限靠包装 `ToolDef` 实现，**`loop.ts` 一行未改**；`/tools` 可看来源 |
| 会话记忆 | `src/harness/store.ts` | ✅ **T14**：`<workspace>/.harness/sessions/<id>.jsonl`（meta + 每轮完整 messages，append-only）；`--resume` 恢复对话；`sandbox:reset` 不删 |
| 压缩 | `src/harness/context.ts` | ✅ **T15**：超 60 条截断到最近 40 条（对齐「纯文本 user」边界，不拆 tool 对）；只压「喂模型」的那份，落盘仍完整 |
| 子代理 | `src/harness/subagent.ts` | ✅ **T16**：`task` 工具，**默认不注册**（`--subagents` 才开）；独立 messages + 独立 TerminalManager；工具面 `read/write/edit/bash`（不可递归）；复用同一个 Policy |
| 录制回放 | `src/harness/provider/recorder.ts` | ✅ **T17**：录 `ProviderEvent` 到 `.harness/records/<name>.jsonl`；`--replay` 不联网不需要 key，**工具仍真执行**（详解见 `docs/harness/23`） |
| 交付层（M4） | `src/harness/metrics.ts` + `scripts/check-all.ts` / `demo-check.ts` / `metrics.ts` / `eval-run.ts` | ✅ **T18–T20**：`npm run check` 一键全检 / `demo:check` 5 marker（无模型）/ `metrics` 离线 CSV / `eval` 12 组走查；**T21 attach 已砍** |

**最近验证**：`npm test` → 261 passed / 25 files；`npm run check` → ALL CHECKS PASSED；`npm run demo:check` → PASS 5/5；
`npm run eval` → 12/12 组（`docs/handoff/29-m4-handoff.md §4`）；`npm run term` → `detectedBy=osc`；
`M2 手工验收 14/14`、`M3 手工验收 9/9`（`docs/testing/20`、`24`）；`--record` → `reset` → `--replay` → `--resume` 全链路实测通过。

---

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
| `npm test` | 全部单测（261 个 / 25 文件，含 4 条密钥安全回归） | ❌ |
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
| 11 | **人 write 会自动抢占控制权** | 人敲一下键盘 `floor.owner` 就变 `human`，此后 agent 的 `submit` 被拦成 `blocked`，直到调用 `floor.handback()`；写测试时记得交还 |
| 12 | **别在项目根目录直接让 agent 跑** | `npm run dev` 会自动把工作区设成 `./sandbox`；要用别的目录就 `--dir=<dir>`（推荐；`--workspace` 是 npm 自己的配置名，会被吞）。指向项目根（`--dir=.`）会打印警告——agent 可能改到自己的源码 |
| 13 | **`edit` 与 CRLF** | Windows 上工作区文件常是 CRLF（`core.autocrlf=true`），而 `read` 拆行后模型看到的是 LF。`tests/tools.test.ts` 已覆盖「CRLF 文件 + LF old」；`edit` 内部会归一化行尾并保持原文件风格，别改回裸 `indexOf` |
| 14 | **别在测试后 `git add -A`** | sandbox 里可能正躺着 agent 的改动：`a75d9ac` 就是这样把「已修好的 calc.js」提交了，导致 reset 后基线再没有 bug。提交前先看 `git status sandbox/`，只 add 自己要改的文件 |
| 15 | **接管提示不能占屏幕行** | ConPTY 用**绝对行号**重绘；横幅/空行会让宿主光标与 PTY 光标错位，表现为退格跳行、虚影。提示放**窗口标题**，回放后用 `session.cursor()` 对齐（`72843fe`） |
| 16 | **`Ctrl+C` 不等于清行** | 本实现里 `Ctrl+C` = 向终端发 SIGINT（不清 readline 输入行）；清行用 `Ctrl+U`。提案模式下若用 Ctrl+C 再回车，会把预填的 `/run ...` 执行掉 |
| 17 | **npm 11 不转发自定义 flag** | `npm run dev -- --mode=delegate` 里的 `--mode` 会被 npm 当成自己的配置，**不进 `process.argv`**（只写成 `npm_config_mode` 环境变量）。`src/index.ts` / `agent-demo.ts` 已读该环境变量兜底，所以文档里的写法仍可用；新增 flag 时别忘了加这条兜底 |
| 18 | **`--workspace` 是 npm 的配置名** | 通过 `npm run` 传 `--workspace=…` 会报 `No workspaces found`。用 `--dir=<path>`；直接 `npx tsx src/index.ts --workspace=…` 时才安全 |
| 19 | **回放时工具有副作用** | `--replay` 只替换模型，`bash` 照常真执行——录像里的 `rm` 会真的删。**回放前先 `npm run sandbox:reset`**，否则模型台词对不上现场（`docs/harness/23 §7`） |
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

## 12. 已完成里程碑与下一步

**M1（教学主线，已冻结 tag `m1-accepted`）**：终端资源化 / 事件流 / 控制权 / 门面接线 / 策略拦截 / CLI / 集成验证
（T0–T6 + T9 自动化）；26 条手工用例见 `docs/testing/13`、`docs/testing/14`（当时 164 单测）。

**M2（能力扩展，已验收 tag `m2-accepted`）**：Skill（T10）/ MCP client（T11）/ 能力注册表（T12）/ env 模型（T13）；
14 条手工用例见 `docs/testing/20`，契约见 `docs/handoff/19`、`docs/handoff/21`。

**M3（工程收口，已验收 tag `m3-accepted`）**：会话记忆（T14）/ 确定性压缩（T15）/ `task` 子代理（T16）/
录制回放（T17）；9 条手工用例见 `docs/testing/24`，契约见 `docs/handoff/22`、`docs/handoff/25`（当时 256 单测）。

**M4（交付层，2026-11-03）**：**T18/T19/T20 已完成**——T18 一键检查（`npm run check` + `npm run demo:check`）、
T19 离线指标（`npm run metrics`，CSV 口径见 `docs/handoff/26 §4`）、T20 12 组案例走查（`npm run eval`，产出 `docs/eval-cases.md`）；
**T21 attach 已决定不做**；**T22 已完成、M4 验收完成（tag `m4-accepted`；D1 跳过）**。
**已知边界（论文「局限」）**：人类动作语义回流（G2）**未实现**——接管/交还/人输入进事件流但不自动注入下一轮上下文，
agent 靠 `blocked` 原因与 `terminal read` 感知（`00 §4.3(b)`、`29 §5.6`）；四档模式只管 `bash` 提交，工具面不受约束（`28 §6`）。
契约见 `docs/handoff/26-m4-kickoff.md`，交接见 `docs/handoff/29-m4-handoff.md`，任务表见 `docs/handoff/10-roadmap.md §5`。
M5 进行中：T23 大纲与图表清单**已完成**（`docs/thesis-outline.md`），T24–T26 按大纲推进（见 `docs/handoff/10-roadmap.md §6`）。

---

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
| 工具管控 | **M4 不做工具级权限**：四档模式只管 `bash` 执行；「模型能看见哪些工具」是另一层面的开关，最初就定最小实现。若将来做，**在声明层过滤工具列表**（模型看不到 = 访问不到），**不在执行层拦** | 范围外的最小实现；设计与现状矩阵见 `docs/harness/28 §7` |

---

## 14. 文档地图（谁拥有什么）

| 文档 | 拥有什么 | 什么时候读 |
|---|---|---|
| `README.md` | 快速开始、进度表、已知限制 | 第一次 |
| `docs/INDEX.md` | **文档总览与设计一页纸**：结论、地图、漂移登记、变更史 | 读完 AGENTS 后立刻读 |
| `docs/overview/00-thesis-architecture.md` | 选题论证、L0–L4 分级、四档模式、风险 | 写论文 / 答辩 |
| `docs/overview/01-requirement-origin.md` | 需求溯源（来自一次 ChatGPT 讨论） | 写「研究动机」章 |
| `docs/overview/02-implementation-plan.md` | 依赖、模块预算、16 周计划、里程碑 | 排期 |
| `docs/architecture/03-terminal-layering.md` | VS Code 五层拆解、复用清单、OSC 633 详解 | 动终端层之前**必读** |
| `docs/usage/04-cli-ux-spec.md` | 命令表、模式、键位、输出块、M1 验收 | 做 CLI 之前**必读** |
| `docs/architecture/05-project-structure.md` | 两部分边界、接口契约、依赖规则、ARCH 测试 | 动目录/接口之前 |
| `docs/harness/06-tool-surface.md` | 五个工具的设计与取舍（执行 vs 生命周期） | 想加工具之前 |
| `docs/harness/07-api-and-stack.md` | API 选型、Provider 契约、三层归一 | 动 provider 之前 |
| `docs/architecture/08-terminal-model.md` | **终端资源模型**：多终端、进程形态、显示与模态、attach 客户端 | 动 terminal 层或 CLI 之前 |
| `docs/architecture/09-terminal-primer.md` | 终端原理速查（PTY / 行规程 / ConPTY / 为什么不能接管当前 shell）+ 提案自查 8 问 | 听到终端相关建议时先读 |
| `docs/handoff/10-roadmap.md` | **剩余工作总清单**：M1–M5、依赖图、估时、砍功能预案、非代码待办 | 排期 / 交接 / 决定先做什么 |
| `docs/architecture/11-env-model.md` | **环境变量模型**：L0–L3、为什么不继承运行时 env、`setup` 重放、安全 | 动 env / 新建终端前 |
| `docs/usage/12-usage.md` | **使用手册**：启动、四种模式、接管、斜杠命令、多终端、事件、剧本、排错 | 自己用 / 给别人演示 |
| `docs/testing/13-test-plan.md` | **端到端测试计划**：26 个用例（A–G 组）+ 重置协议 + 记录表 + 失败上报 | 验收 / 答辩前自查 |
| `docs/testing/14-fixes-summary.md` | **测试期间缺陷与修复总结**：10 个缺陷的「现象→根因→修复→回归」、教训、复测清单 | 答辩素材 / 交接 |
| `docs/handoff/15-m1-handoff.md` | **M1 压缩交接**：任务清单、不可破坏语义、质量数据、命令、坑、M2 起点 | 换上下文/接手先读 |
| `docs/testing/16-verification.md` | **验证命令说明（一键 + 三条基础）**：`npm run check` 一键首选；typecheck / 单元测试 / sandbox 基线；预期与失败排查 | 验收 / 改完代码 |
| `docs/demo/17-runbook.md` | **演示手册**：准备、三个剧本（干活/接管/模式）、成功判据、常见意外 | 演示 / 答辩 |
| `docs/handoff/18-pre-m1-context.md` | **M1 之前的完整上下文（还原版）**：每个设计决策的原话与出处（L0–L4、四档模式、工具面 4→5、env 四层、§17 约定…） | 写论文「设计依据」/ 疑惑「为什么这样设计」时 |
| `docs/handoff/19-m2-kickoff.md` | **M2 开工契约**：主线判据与偏离信号、14 条决策（skill 不是工具 / MCP 手写 / trust 默认 false / loop 不改…）、接口契约、T10–T13 验收 | **开工 M2 前必读**；判断某个改动算不算跑偏时 |
| `docs/testing/20-m2-test-plan.md` | **M2 手工验收计划**：14 个用例（Skill / MCP / 权限与模式组合 / env）、为什么只测这些、判定口径、失败上报、测试结论 | M2 验收 / 答辩前自查 |
| `docs/handoff/21-m2-handoff.md` | **M2 压缩交接（一页）**：交付 T10–T13、不可破坏语义、质量数据、M2 新增的 7 个坑、M3 起点 | 换上下文 / 开 M3 前先读 |
| `docs/handoff/22-m3-kickoff.md` | **M3 开工契约（最小版）**：14 条决策、T14–T17 契约与验收、12 条不可破坏语义 | 动持久化/压缩/子代理/回放之前 |
| `docs/harness/23-record-replay.md` | **录制回放详解**：目的、数据格式、代码逐段读法、CLI、取舍、限制、答辩 30 秒讲法 | 要改 recorder / 被问「断网怎么办」 |
| `docs/testing/24-m3-test-plan.md` | **M3 手工验收计划**：9 个用例（跨进程记忆 / 跨 reset / 长会话 / 子代理隔离 / 录制回放）、判定口径、失败上报、D1/D2 缺陷与验收结论 | M3 验收 / 答辩前自查 |
| `docs/handoff/25-m3-handoff.md` | **M3 压缩交接（一页）**：交付 T14–T17、6 条不可破坏语义、4 个新坑、质量数据、M4 起点 | 换上下文 / 开 M4 前先读 |
| `docs/handoff/26-m4-kickoff.md` | **M4 交付层契约**：T18 一键检查 / T19 离线指标 / T20 案例走查 / T21 砍 / T22 收口 | 动 M4 之前 |
| `docs/testing/27-demo-checklist.md` | **演示自检清单**：`demo:check` 5 marker + 人工五剧本 ×3 记录表 | 答辩前 |
| `docs/eval-cases.md` | **案例走查（T20）**：3 任务 × 4 模式 12 组、结果表、已知偏差 | 写论文评估章 |
| `docs/harness/28-tool-pipeline.md` | **工具供给与工具管控**：ToolDef→registry→specs→loop→run 全链路（带行号）；模式只管 bash、工具级权限的设计方向（声明层过滤，未实现） | 答辩被问「工具怎么给的 / 为什么 observe 能改文件」 |
| `docs/handoff/29-m4-handoff.md` | **M4 压缩交接（一页）**：T18–T20 交付与命令、M4 新增 8 条决策、质量数据（261 单测 / 25 文件、12/12 走查）、已知边界、M5 起点 | 换上下文 / 开 M5 前先读 |
| `docs/testing/30-m4-test-plan.md` | **M4 验收计划（交付层）**：9 条（一键自检 / 指标 / 12 组复跑 / 五剧本×3 / G2 与工具面边界 / 文档一致性）+ 失败上报与已知限制 | M4 验收 / 答辩前自查 |
| `docs/thesis-outline.md` | **M5-T23 论文大纲与图表清单**：8 章结构 + 17 图 / 16 表 + 主张-证据矩阵 + 写作顺序；每节标素材出处 | 写论文 / 出 PPT / 答辩前 |
| `docs/conversation_export.txt` | 原始需求讨论（只读，勿改） | 需要背景时 |

---

## 15. 提交约定

- 中文 commit message，前缀用 `feat:` / `fix:` / `docs:` / `test:` / `refactor:`。
- **一个 commit 一件事，提交后仓库必须能 build、测试必须绿。**
- 不要提交：`dist/`、`.harness/`（日志）、`.env`、`node_modules/`。
- 改动接口或架构决策时，同一个 commit 里同步文档（§14）。

---

## 16. 如果你只有 10 分钟

1. 跑 `npm test` 和 `npm run term`，确认环境没问题；
2. 读 `docs/architecture/05-project-structure.md` §0–2（边界原则 + 接口契约）；
3. 读 `docs/usage/04-cli-ux-spec.md` §3（命令表）和 §7（M1 验收）；
4. **M4 已验收**（T18–T20 交付、T21 砍、T22 完成；tag `m4-accepted`；D1 跳过）；下一步 M5（论文与答辩），先读 `docs/handoff/29-m4-handoff.md` 与 `docs/handoff/10-roadmap.md §6`。

**最容易被破坏、也最值钱的两个东西**：`write/submit` 的分离，和 `terminal` 层不依赖 LLM。
动任何代码前先想想会不会碰到它们。

---

## 17. 与人类协作者的约定

1. **人类对终端实现提建议时，先评估、不要直接改代码。**
   依次回答：属于渲染还是会话？需要宿主终端配合吗？数据源是字节流/屏幕/事件？必须用 PTY 吗？
   平台差异怎么办？会不会破坏模态互斥与输入串行化？归哪一层？代价与替代方案？
   （完整清单见 `docs/architecture/09-terminal-primer.md §8`。）
2. **给出评估后等确认**：至少给两个选项 + 一句话成本，再说「要不要做」。
3. **不要基于未经验证的前提写代码。** 前提不确定就先做最小验证（像 `probe/` 与 `scripts/*-demo.ts`）。
4. 改完代码，同一轮里说明「改了什么 / 验证了什么 / 还剩什么」。
