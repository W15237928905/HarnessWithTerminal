# 02 · 实现计划（v1.0）

> ⚠️ **本文是 v1.0 的排期基线，不是当前任务清单。**
> - 当前剩余任务：见 [10-roadmap.md](../handoff/10-roadmap.md)
> - 目录与路径：以 [05-project-structure.md](../architecture/05-project-structure.md) 为准（`src/terminal` / `src/harness` / `src/cli`）
> - 工具面：以 [06-tool-surface.md](../harness/06-tool-surface.md) 为准（5 个工具）
> - 文中 `src/broker`、`src/agent`、`src/ui`、TUI 分栏等描述**已过时**，仅作历史参考。

> 前提：不追求首创，目标是**自己写出来的、能跑、能演示、结构清楚的工程项目**。
> 本文只回答四个问题：用什么语言、用什么架构、做多少、按什么顺序做。

---

## 0. 三个决定（结论先行）

| # | 决定 | 结论 |
|---|---|---|
| **D1** | 语言与运行时 | **TypeScript + Node.js**（单包，无 monorepo） |
| **D2** | 架构形态 | **单进程**，内核与 UI 之间用「Broker + Action/Event」硬隔离（保留将来接 Web 客户端的可能，但现在不付 IPC 成本） |
| **D3** | 范围红线 | **~6,500 行产品代码 + ~1,500 行测试**；W8 必须能演示「人机共享终端」，之后才允许做 MCP / Skill / Subagent |

一句话架构：

> **Agent 与 UI 都不许直接碰 PTY。所有终端读写必须经过 `TerminalBroker`，所有 UI 操作必须经过 `dispatch(action)`。**

---

## 1. 技术选型

### 1.1 为什么是 TypeScript

| 因素 | TS | Python（Textual + pywinpty） |
|---|---|---|
| PTY 在你这台 Win 上 | **已实测：`node-pty@1.1.0` 自带 `win32-x64` 预编译，17 秒装好，ConPTY 正常** | Python 3.14 太新，`pywinpty` 轮子齐不齐不确定 |
| 终端屏幕解析 | `@xterm/headless`（**VS Code 自己用的就是这个**） | `pyte`，功能弱于 xterm |
| MCP | 官方 TS SDK 最完整 | Python SDK 也行 |
| TUI | Ink（React），Claude Code 同款路线 | Textual 更漂亮，但生态偏小 |
| 生态与参考实现 | pi / opencode / ccb 全是 TS，**读源码直接抄思路** | 参考实现少 |
| 你的机器 | Node 26.5 / npm 11.17 就绪 | 已有 3.14 |

**决定：TS。** 理由不是「TS 更好」，而是**唯一一个我已经在你机器上验证过关键路径的技术栈**。

### 1.2 依赖清单（全部就这些，不许多）

| 包 | 用途 | 为什么不用替代 |
|---|---|---|
| `node-pty` | 真实 PTY / ConPTY | 唯一成熟选择；自带 Windows 预编译 |
| `@xterm/headless` | ANSI 解析 → 屏幕模型 / 快照 | 不自己写 VT 解析器；VS Code 同款。**不需要 `addon-serialize`**，CLI 只输出文本 |
| `openai` | LLM 传输（**只当 HTTP 客户端用**） | 支持 `baseURL`，一份代码覆盖 DeepSeek/Kimi/GLM/Qwen/Ollama；不用自己写 SSE 解析 |
| `@modelcontextprotocol/sdk` | MCP client | 官方 SDK，别自己实现 JSON-RPC 握手 |
| `zod` | 工具参数 schema + 校验 | 工具 schema 直接从 zod 生成 JSON Schema，省一半代码 |
| `vitest` | 测试 | 快，TS 原生 |
| `tsx` | 开发期直接跑 TS | 免编译等待 |

**总依赖数：5 个运行时依赖 + 2 个开发依赖。**
> **UI 只用 CLI（见 [04-cli-ux-spec.md](../usage/04-cli-ux-spec.md)），因此不需要 `ink` / `react`。** 这本身就是「最小 harness」的证明——答辩时把 `package.json` 投出来比说一百句都强。

### 1.3 明确不引入

`ink` / `react` / 任何 TUI 框架（**只用 CLI**）、`express` / `fastify`（不做事先的服务化）、`ai` SDK（会把 loop 藏起来）、`commander`（手写 100 行参数解析）、`zustand`/`redux`、任何 ORM、任何 DI 容器、`chalk`（自己写 20 行 ANSI 配色）。

### 1.4 已知平台坑（现在就写进 README，别等到踩到）

1. **npm 11 默认拦截 install scripts**：新克隆必须 `npm approve-scripts node-pty`，否则原生绑定缺失。写进 `postinstall` 提示 + README 第一段。
2. **`pty.kill()` 时 `conpty_console_list_agent` 抛 `AttachConsole failed`**（node-pty 在 Windows 的已知问题）：退出路径必须 try/catch，否则日志被污染，演示时很难看。
3. **Windows 上 `cmd.exe` 没有 shell integration**：VS Code 官方也承认这种情况只能靠「idle + 观察」判断命令是否结束。**这正是我们要自己实现 prompt 检测的原因**，写进论文正好。

---

## 2. 架构

### 2.1 分层与依赖方向（单向，不许反向）

```
┌─────────────────────────────────────────────────────────────┐
│ ui/          Ink 组件 + 键位映射                             │
│              ↓ dispatch(Action)      ↑ Event                │
├─────────────────────────────────────────────────────────────┤
│ broker/      TerminalBroker  ← 唯一允许操作 PTY 的地方        │
│              ├─ PtySession (node-pty)                       │
│              ├─ ScreenModel (@xterm/headless)               │
│              ├─ FloorControl (持有者/租约/抢占)               │
│              ├─ CommandGuard (submit 前拦截)                 │
│              ├─ PromptDetector (是否在等输入)                │
│              └─ EventLog (append-only, 带 seq)               │
├─────────────────────────────────────────────────────────────┤
│ agent/       AgentLoop → Provider → ToolRegistry → Tools     │
│              ContextManager / Policy / SessionStore          │
├─────────────────────────────────────────────────────────────┤
│ capability/  tool | skill | mcp_tool | subagent 统一接口      │
├─────────────────────────────────────────────────────────────┤
│ infra/       provider adapter / mcp client / skill loader    │
└─────────────────────────────────────────────────────────────┘
```

**依赖方向铁律：`ui` 只能依赖 `broker` 的 Action/Event 类型；`agent` 只能通过 Tool 接口碰 broker；`broker` 不知道 LLM 的存在。**

这条铁律带来三个直接好处：终端层可脱机单测、Agent 层可换假 UI、UI 层可换假 broker。

### 2.2 目录与代码量预算

> **v1.1 起目录已按 [05-project-structure.md](../architecture/05-project-structure.md) 重组为 `src/terminal`（交互终端工具）/ `src/harness`（Agent Harness）/ `src/cli`（胶水）。**
> 下表的**模块与行数预算仍然有效**，但**路径以 05 文档为准**；本节仅保留作为工作量清单。

```
src/
├── index.ts                     ~120   入口：参数、配置、装配
├── config.ts                    ~120   配置加载（env + json）
├── types.ts                     ~100   全局类型
├── infra/
│   ├── provider/
│   │   ├── types.ts             ~80    Provider 接口（stream / tools）
│   │   ├── openai.ts            ~250   OpenAI 兼容实现（流式 + tool_call 拼装）
│   │   └── recorder.ts          ~150   录制/回放包装（答辩兜底）
│   ├── mcp/
│   │   ├── client.ts            ~350   stdio JSON-RPC：initialize/list/call
│   │   └── adapter.ts           ~120   MCP tool → Capability
│   └── skills/
│       └── loader.ts            ~180   SKILL.md 解析 + 两级加载
├── broker/
│   ├── pty.ts                   ~250   PtySession
│   ├── screen.ts                ~200   ScreenModel + diff + snapshot
│   ├── osc.ts                   ~150   OSC 633/133 扫描器（shell integration）
│   ├── session-state.ts         ~120   prompt / running / done 状态机
│   ├── prompt-detect.ts         ~180   两级输入检测（OSC 优先，启发式兜底）
│   ├── floor.ts                 ~180   FloorControl 状态机
│   ├── guard.ts                 ~150   CommandGuard（submit 前）
│   ├── events.ts                ~120   EventLog + seq
│   ├── broker.ts                ~250   TerminalBroker：dispatch/Action → Event
│   └── types.ts                 ~120   Action / Event / Lease 定义
├── agent/
│   ├── loop.ts                  ~220   AgentLoop（async generator）
│   ├── messages.ts              ~120   消息模型与序列化
│   ├── context.ts               ~250   上下文组装 + 分层压缩
│   ├── prompt.ts                ~150   系统提示装配（分节 + 缓存）
│   ├── policy.ts                ~200   工具级 / 命令级 / 模式级策略
│   ├── session.ts               ~220   append-only JSONL + resume
│   └── subagent.ts              ~250   子代理（独立 context + 独立 PTY）
├── tools/                       （工具面见 06-tool-surface.md：核心 4 个 + 可选 1 个）
│   ├── registry.ts              ~150   注册中心（内置 + MCP 动态注册）
│   ├── read.ts                  ~90    read
│   ├── write.ts                 ~70    write
│   ├── edit.ts                  ~110   edit
│   ├── bash.ts                  ~180   共享 PTY 执行（等待 / 超时 / 落盘 / 状态）
│   └── task.ts                  ~120   （可选）task —— 子代理入口
└── ui/                          （CLI，规格见 04-cli-ux-spec.md）
    ├── repl.ts                  ~150   主循环：读行、分发命令、渲染
    ├── input-router.ts          ~130   chat / passthrough 切换，字节转发
    ├── raw.ts                   ~80    raw mode 进出、SIGINT 处理
    ├── print.ts                 ~180   块渲染、颜色、宽度截断、省略行
    └── prompt.ts                ~90    readline 封装：预填、多行、取消
                          产品代码 ≈ 5,900 行
test/
├── broker/screen.test.ts       ~200   喂字节流断言屏幕
├── broker/prompt-detect.test.ts ~150  真实录制的提示符 fixtures
├── broker/floor.test.ts        ~180   状态机全路径
├── agent/loop.test.ts          ~200   假 Provider 驱动
├── agent/context.test.ts       ~150
└── e2e/scenarios.test.ts       ~250   三个演示剧本
                        测试 + fixtures ≈ 1,500 行
```

### 2.3 五条不可违背的架构约束

1. **PTY 只能被 `pty.ts` 一处创建**。任何其他文件出现 `pty.spawn` 即视为 bug。
2. **写入分两步**：`send(text)`（键入不提交）与 `submit()`（提交）；`submit` 必须过 `CommandGuard`。这是 G3 落点。
3. **一切状态变化产出 Event**（含 `seq` 与 `screenHash`），UI 只渲染 Event；不产出 Event 的状态变化不可测、不可回放。
4. **Agent 只通过 `bash` 一个工具接触终端**，工具面固定为 `read / write / edit / bash`（+ 可选的 `task`）。想加工具，先证明现有工具表达不了。
5. **每层可单独跑起来**：`broker` 有 `--replay` 模式脱机跑；`agent` 有 `--fake-provider`；`ui` 有 `--mock-broker`。

---

## 3. 实现范围

### 3.1 必须做（不做就不算完成）

| 模块 | 验收标准 |
|---|---|
| AgentLoop | 多轮 tool_call、流式输出、可中断、max turns、错误回填 |
| Provider | OpenAI 兼容，覆盖至少 2 个真实模型 |
| 终端原语 | 真实 PTY + 屏幕模型 + diff + 快照 |
| `term.*` 四工具 | send / submit / read / snapshot |
| PromptDetector | 能识别 `[y/N]`、`Password:`、提示符、编辑器占用、静默结束 |
| FloorControl | 四档模式；抢占与交还；租约超时 |
| CommandGuard | submit 前规则匹配 + 模式判定 + 可编辑放行 |
| EventLog | 全量事件落盘，可按 seq 回放 |
| TUI | 分栏（会话 + 终端视口）+ 焦点切换 + 状态栏 |
| Session | append-only JSONL + `--resume` |

### 3.2 应该做（有余力就做，答辩加分）

MCP client（stdio，`tools/list` + `tools/call`）、Skill（SKILL.md 两级加载）、Subagent（独立 PTY + 摘要回传）、上下文分层压缩、录制回放。

### 3.3 可以做（锦上添花）

会话矩阵视图（同时看多个 subagent 终端）、`--headless` 无 UI 跑批、事件流导出为 HTML 时间线。

### 3.4 明确不做（写进论文「局限」）

插件系统 / 扩展 API、hooks 事件总线、LSP、plan mode、Web 或桌面端、ACP/Zed 集成、云端或远程 agent、OAuth 与订阅登录、企业级 RBAC、macOS 打磨、多 provider 鉴权花活、树级会话 fork（只做 resume 不做 fork）。

### 3.5 功能冻结规则

> **每条新功能，必须先在 `docs/scope.md` 里对上某个演示剧本。** 对不上就不写。

三个剧本（来自 00 文档 §8）：
- S1 委托：agent 跑测试 → 失败 → 人接管改命令 → agent 基于事件继续。
- S2 提案：agent 想删东西 → 命令出现在终端但没执行 → 人改完回车放行。
- S3 并行：派 subagent 查资料 → 它有自己的终端 → 人同时看两个屏。

---

## 4. 编码计划（16 周）

### 4.1 阶段总览

> **排期以 [05-project-structure.md](../architecture/05-project-structure.md) §6 的「双轨计划」为准**（终端轨 W1 就启动）。下表是里程碑视角的汇总。

| 阶段 | 周 | 交付物 | 累计行数 |
|---|---|---|---|
| **P0** | W1–2 | 工程骨架 + 架构测试；`terminal/pty` + `screen` + `osc` + `state` 可单测 | ~1,100 |
| **P1** | W3–4 | **`npm run term` 独立可演示**（不依赖模型）；`harness/loop` + `provider` + `fs` 工具 | ~2,600 |
| **P2** | W5–8 | 合流：`term.*` 四工具 + CLI 接管 + 四档模式 + 提案预填 → **M1 里程碑** | ~4,400 |
| **P3** | W9–10 | MCP client + Skill | ~5,200 |
| **P4** | W11–12 | Subagent + session resume + 压缩 | ~6,100 |
| **P5** | W13–14 | 录制回放、案例走查、指标导出、三个剧本连续三次不翻车 | ~5,950+ |
| **P6** | W15–16 | 论文与答辩 | — |

### 4.2 每阶段的交付物与验收

**P0（W1–2）骨架**

- 任务：`package.json` / `tsconfig` / `vitest` / `.gitignore` / 首次 commit；`Provider` + `AgentLoop` + `ToolRegistry` + `fs` 五工具 + 极简 REPL（readline，不做 TUI）；配置与工作区边界。
- 验收：
  - `npm run dev -- "把 README 里所有 TODO 列出来"` 能跑通并调用 3 个以上工具。
  - `vitest` 里 `agent/loop.test.ts` 用假 Provider 覆盖：单轮、多轮、工具报错、达到 max turns。
- 风险：provider 流式拼接 tool_call（低）。

**P1（W3–5）终端原语 —— 最危险，必须先做**

- 任务：`pty.ts`（spawn / write / resize / kill，含 exit 兜底）；`screen.ts`（xterm-headless → 文本快照 + 增量）；**`osc.ts`（解析 OSC 633/133）+ `session-state.ts`（prompt/running/done 状态机）**；`prompt-detect.ts`（进程级启发式，作为无 shell integration 时的兜底）；`events.ts`；`term.*` 四工具；一个「终端尾部 20 行」的 CLI 视图。详见 [03-terminal-layering.md](../architecture/03-terminal-layering.md)。
- 验收：
  - `vitest` 用**三个真实录制的字节流 fixture** 断言屏幕还原正确（含 ANSI、清屏、换行、中文）。
  - 能识别 `[y/N]`、`Password:`、bash 提示符、`npm test` 结束四种状态。
  - agent 能执行 `npm test` 并读到屏幕尾部；`Ctrl-C` 能中断。
- 风险：**最高**。ConPTY 的 resize、Unicode、alt-screen。对策：fixture 驱动开发（先录字节流，再写解析），不要对着活终端调。

**P2（W6–8）共享与协作 → M1**（交互规格见 [04-cli-ux-spec.md](../usage/04-cli-ux-spec.md)）

- 任务：`repl.ts` 主循环；`input-router.ts`（chat ⇄ passthrough 字节转发，`Ctrl+T` / `Ctrl+]`）；`raw.ts`；`print.ts` 三类输出块 + 模式行；`prompt.ts`（提案模式**预填命令行**）；`floor.ts` 状态机；四档模式参数化；`guard.ts`。
- 验收（**M1 的 Definition of Done**，与 04 文档 §7 一致）：
  1. `/run "npm test"` 在共享 PTY 执行，输出块带 exit code 与耗时；
  2. `Ctrl+T` 接管后能操作 `vim`，`Ctrl+]` 交回；agent 下一轮上下文出现 `human_takeover` 事件并引用当时屏幕尾部；
  3. `propose` 模式下危险命令被**预填进 readline**、可编辑、回车放行，事件含 diff；
  4. `observe` 模式下 agent `submit` 被拦并记 `guard_block`；
  5. 上述 1–4 各有一条 e2e 文本快照测试；`vitest` 覆盖 floor 状态机全部合法/非法转移。
- 实现约 1.5 周，**W8 整周用于稳定与验收**（不加新功能）。
- **硬规则：W8 末 M1 不达标 → 砍掉 P3/P4，只保 P2。**

**P3（W9–10）MCP + Skill**

- 任务：stdio JSON-RPC client（initialize → tools/list → tools/call → list_changed）；`Capability` 适配；SKILL.md 两级加载 + `allowed-tools` 收窄。
- 验收：接一个真实 MCP server（如 filesystem），在 skill 里调用它；工具名带 server 前缀；断连可恢复。

**P4（W11–12）Subagent + 持久化**

- 任务：`subagent.ts`（独立 context、独立 PTY、工具白名单、摘要回传）；session JSONL + `--resume`；上下文分层压缩（截断 → 落盘 → 摘要 + 熔断）。
- 验收：主 agent 派子任务，子 agent 用自己的终端做事，只回摘要；重启后 `--resume` 能续上；长会话（>50 轮）不爆上下文。

**P5（W13–14）打磨**

- 任务：录制回放；三个剧本写成 e2e 测试；指标导出（干预次数/交接延迟/事件数）；README + 架构图。
- 验收：断网状态下用回放跑完 S1–S3；连续三次不翻车。

### 4.3 前 3 天怎么开始

| 天 | 事项 | 完成标志 |
|---|---|---|
| D1 | `git init` 已有；写 `package.json`（8 个依赖）、`tsconfig.json`（strict）、`.gitignore`、`vitest.config.ts`；装依赖并 `npm approve-scripts node-pty` | `npm run build` 通过，`node -e "require('node-pty')"` 不报错 |
| D2 | 写 `src/broker/pty.ts` + `src/broker/screen.ts` 骨架；写 `scripts/record-fixture.ts`（把一段真实 PTY 输出存成 fixture） | 能录出 3 个 fixture，且 `screen.test.ts` 断言通过 |
| D3 | 写 `src/broker/prompt-detect.ts` + 单测；写一个 `scripts/pty-demo.ts` 交互小程序 | 运行 `node scripts/pty-demo.ts` 能进一个 shell，输入 `[y/N]` 类场景能被正确识别并打印判定结果 |

> D3 结束你手上就有一个「能证明整套方案可行」的小程序。这是整个项目最重要的心理节点。

### 4.4 日常节奏

- **以「可演示」为单位提交**，不是以「文件」为单位；每个 commit 后仓库应能 build。
- 每完成一个模块，同步更新 `docs/scope.md` 的状态表（做了 / 没做 / 砍了）。
- 每个阶段末打 tag：`m1-terminal-core`、`m2-m1-demo` …，答辩时可以直接 `git log` 展示进度。
- 每周留半天只做「让三个剧本更稳」，不写新功能。

---

## 5. 质量与可测性（毕设真正的加分项）

### 5.1 三层测试

| 层 | 测什么 | 怎么测 |
|---|---|---|
| 单元 | 屏幕解析、prompt 检测、floor 状态机、guard 规则 | 纯函数 + fixture，无需网络、无需 UI |
| 集成 | AgentLoop + 假 Provider + 真 broker | `--fake-provider` 跑既定脚本 |
| 端到端 | 三个演示剧本 | 真模型 + 真 PTY，`vitest` 里跑 |

### 5.2 fixture 录制法（这块是亮点，答辩可以专门讲一分钟）

```
scripts/record-fixture.ts --cmd "npm test" --out test/fixtures/npm-test.bin
```

录下真实 PTY 字节流 → 测试里回放 → 断言屏幕文本、光标位置、`isWaitingForInput`。

**好处：终端相关测试第一次变得可离线、可重复。** 大多数同类型项目根本不测这一层。

### 5.3 录制回放（本次讨论中风险最高的演示问题）

`infra/provider/recorder.ts` 包一层：正常跑时把「请求 → 流式响应事件」存 JSONL；`--replay <file>` 时直接回放。

**答辩现场断网、模型限流、额度用尽都能演。** 这一条建议 W13 之前完成，不要留到最后。

---

## 6. 里程碑验收清单

- [x] **M0（W2）**：`npm run dev -- "<任务>"` 能完成一次真实的多工具任务
- [x] **M1（W8）**：CLI 可接管（`Ctrl+T`/`Ctrl+]`）；四档模式生效；提案模式预填可编辑；抢占事件进入 Agent 上下文（tag `m1-accepted`）
- [x] **M2（W10）**：MCP server 接入并在 skill 中被调用（tag `m2-accepted`，14 用例）
- [x] **M3（W12）**：subagent 独立终端；`--resume` 可用；长会话不爆（tag `m3-accepted`，9 用例；压缩=确定性截断、subagent=单层）
- [ ] **M4（W14）**：断网可完整演示三个剧本；`vitest` 全绿（**待开工**，任务表见 `docs/handoff/10-roadmap.md §5`）
- [ ] **M5（W16）**：论文 + 视频 + 现场 demo 三次彩排通过

---

## 7. 待你确认（只剩 4 个）

1. **技术栈**：TS + Ink，同意？还是你想用 Python / 别的？
2. **时间**：按 16 周排的，你的实际剩余周期是多少？（如果是 10 周，P3/P4 要合并）
3. **模型来源**：用哪个 API？（需要 baseURL + key 才能跑通 P0 的验收）DeepSeek 官方 / 学校额度 / 本地 Ollama？
4. **UI 形态**：分栏 TUI（左会话右终端）还是上下分栏？我倾向**上下**——终端横向更宽，读 `npm test` 输出更舒服，且 16:9 屏幕上会话区不至于太窄。

确认后我直接开 P0：建 `package.json`、`tsconfig`、`vitest`、`.gitignore`，然后按 D2/D3 写 `pty.ts` + `screen.ts` + `prompt-detect.ts` 和单测。
