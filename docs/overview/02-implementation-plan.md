# 02 · 实现计划（v1.0）

> ⚠️ **本文是 v1.0 的排期基线，不是当前任务清单。**
> - 当前剩余任务：见 [10-roadmap.md](../handoff/10-roadmap.md)；**M1–M3 已验收、M4 交付层进行中（T18/T19/T20 完成、T21 砍、T22 收口）**，以 [AGENTS.md §2/§12](../../AGENTS.md) 与 [29-m4-handoff](../handoff/29-m4-handoff.md) 为准。
> - 目录与路径：以 [05-project-structure.md](../architecture/05-project-structure.md) 为准（`src/terminal` / `src/harness` / `src/cli`）
> - 工具面：以 [06-tool-surface.md](../harness/06-tool-surface.md) 为准（**5 个固定 + `task` 可选第 6 个**）
> - 技术栈与依赖：以 [07-api-and-stack.md](../harness/07-api-and-stack.md) 与 `AGENTS §5/§13` 为准（**运行时只有 `node-pty` + `@xterm/headless`**；`zod`、官方 MCP SDK **刻意不引入**）
> - 当前质量基线：**260 单测 / 25 测试文件**；`npm run check` 全绿（数字以 `AGENTS §2` 为准）
> - 文中 `src/broker`、`src/agent`、`src/ui`、TUI 分栏、`openai`/`zod`/MCP SDK 依赖、`--fake-provider` 等描述**已过时**（历史路径与依赖），仅作历史参考；已与实现不符的段落就地标注「实际」。

> 前提：不追求首创，目标是**自己写出来的、能跑、能演示、结构清楚的工程项目**。
> 本文只回答四个问题：用什么语言、用什么架构、做多少、按什么顺序做。

---

## 0. 三个决定（结论先行）

| # | 决定 | 结论 |
|---|---|---|
| **D1** | 语言与运行时 | **TypeScript + Node.js**（单包，无 monorepo） |
| **D2** | 架构形态 | **单进程**；`cli` / `terminal` / `harness` 三层（原 v1.0 的「Broker + Action/Event」设想已简化为 `TerminalSession` + `TerminalManager`，见 [05 §2](../architecture/05-project-structure.md)） |
| **D3** | 范围红线 | **~6,500 行产品代码 + ~1,500 行测试**；W8 必须能演示「人机共享终端」。**实际（2026-11-03）**：`src/` 约 6,800 行、260 单测 / 25 文件；W8 的 M1 已按计划验收 |

一句话架构（v1.1 起的实际边界）：

> **Agent 与 UI 都不许直接碰 PTY。所有终端读写必须经过 `TerminalSession` / `TerminalManager`（`terminal` 层），
> Harness 只经 `src/terminal/index.ts` 使用它。**

---

## 1. 技术选型

### 1.1 为什么是 TypeScript

| 因素 | TS | Python（Textual + pywinpty） |
|---|---|---|
| PTY 在你这台 Win 上 | **已实测：`node-pty@1.1.0` 自带 `win32-x64` 预编译，17 秒装好，ConPTY 正常** | Python 3.14 太新，`pywinpty` 轮子齐不齐不确定 |
| 终端屏幕解析 | `@xterm/headless`（**VS Code 自己用的就是这个**） | `pyte`，功能弱于 xterm |
| MCP | 官方 TS SDK 最完整（**实际未用**：MCP client 手写，见 06 §6） | Python SDK 也行 |
| TUI | Ink（React），Claude Code 同款路线（**实际未用**：只有 CLI，见 04） | Textual 更漂亮，但生态偏小 |
| 生态与参考实现 | pi / opencode / ccb 全是 TS，**读源码直接抄思路** | 参考实现少 |
| 你的机器 | Node 26.5 / npm 11.17 就绪 | 已有 3.14 |

**决定：TS。** 理由不是「TS 更好」，而是**唯一一个我已经在你机器上验证过关键路径的技术栈**。

### 1.2 依赖清单（v1.0 计划；**实际以 07 §3.3 与 `AGENTS §5` 为准**）

| 包 | v1.0 计划用途 | 实际 |
|---|---|---|
| `node-pty` | 真实 PTY / ConPTY | ✅ 已装（唯一成熟选择；自带 Windows 预编译） |
| `@xterm/headless` | ANSI 解析 → 屏幕模型 / 快照 | ✅ 已装（不自己写 VT 解析器；不需要 `addon-serialize`） |
| `openai` | LLM 传输（只当 HTTP 客户端） | ❌ **不用**：手写 fetch + SSE，只用 Anthropic Messages（见 07 §3.4） |
| `@modelcontextprotocol/sdk` | MCP client | ❌ **不用**：手写 stdio JSON-RPC（见 06 §6） |
| `zod` | 工具参数 schema + 校验 | ❌ **不用**：schema 直接写成 JSON Schema 对象，工具层按需断言 |
| `vitest` | 测试 | ✅ 已装 |
| `tsx` | 开发期直接跑 TS | ✅ 已装（另有 `typescript` / `@types/node`） |

**实际：2 个运行时依赖（`node-pty` / `@xterm/headless`）+ 4 个开发依赖（`vitest` / `tsx` / `typescript` / `@types/node`）。**
> **UI 只用 CLI（见 [04-cli-ux-spec.md](../usage/04-cli-ux-spec.md)），因此不需要 `ink` / `react`。** 这本身就是「最小 harness」的证明——答辩时把 `package.json` 投出来比说一百句都强。

### 1.3 明确不引入

`ink` / `react` / 任何 TUI 框架（**只用 CLI**）、`express` / `fastify`（不做事先的服务化）、`ai` SDK（会把 loop 藏起来）、`commander`（手写 100 行参数解析）、`zustand`/`redux`、任何 ORM、任何 DI 容器、`chalk`（自己写 20 行 ANSI 配色）。

### 1.4 已知平台坑（现在就写进 README，别等到踩到）

1. **npm 11 默认拦截 install scripts**：新克隆必须 `npm approve-scripts node-pty`，否则原生绑定缺失。写进 `postinstall` 提示 + README 第一段。
2. **`pty.kill()` 时 `conpty_console_list_agent` 抛 `AttachConsole failed`**（node-pty 在 Windows 的已知问题）：退出路径必须 try/catch，否则日志被污染，演示时很难看。
3. **Windows 上 `cmd.exe` 没有 shell integration**：VS Code 官方也承认这种情况只能靠「idle + 观察」判断命令是否结束。**这正是我们要自己实现 prompt 检测的原因**，写进论文正好。**实际**：pwsh 走「OSC 633 + 启发式」两级，`cmd.exe` 自动降级为启发式（`detectedBy=heuristic`，见 [03 §4.3](../architecture/03-terminal-layering.md)）。

---

## 2. 架构

### 2.1 分层与依赖方向（单向，不许反向）

> **v1.0 原图列为 `ui / broker / agent / capability / infra` 五层；实际落地为三层**
> （见 [05 §1](../architecture/05-project-structure.md)、`AGENTS §6`），下图按实际画。

```
cli/          REPL / 接管 / 渲染（唯一读 stdin）
  ├──► harness/   loop / provider / tools / capability(registry, skill, mcp) / store / context / subagent / policy
  └──► terminal/  pty / screen / osc / state / session / manager / floor / events / env / types
harness/ ──► terminal/（只经 src/terminal/index.ts）
```

**依赖方向铁律：`cli → {terminal, harness}`；`harness → terminal`（只经 `terminal/index.ts`）；`terminal` 永远不 import `harness`，也不出现 LLM / message / token 概念。**
（原「ui 只依赖 broker 的 Action/Event」设想已简化为：CLI 直接调 `TerminalManager` 与控制权 API。）

这条铁律带来三个直接好处：终端层可脱机单测、Harness 层可换假 Provider、CLI 层可换假终端。

### 2.2 模块与代码量预算

> **目录树不在本文重复**：实际目录/接口契约以 [05 §1–§2](../architecture/05-project-structure.md) 为准。
> 本节只保留 v1.0 的**工作量口径**（模块分组与行数），用于说明「最小 harness」的规模在当时是怎么算的。

| 分组 | v1.0 预算 | 实际（2026-11-03） |
|---|---|---|
| 入口与配置（index + config） | ~240 | ~190 |
| 终端层（pty / screen / osc / state / floor / events / session / manager / env / types） | ~1,650 | ≈ 2,280 |
| Harness 核心（loop / policy / guard / store / context / subagent / metrics / tools / provider / capability） | ~4,230 | ≈ 3,290 |
| CLI（repl / input-router / raw / print / prompt） | ~600 | ≈ 1,080 |
| **产品代码合计** | **≈ 5,650** | **≈ 6,840** |
| 测试（v1.0 估 ~1,500 行） | — | **260 条 / 25 文件** |

> 实际分布：Part 2 约 33%、Part 1 约 48%、胶水约 16%（另含根文件）——论文可画堆叠柱状图。
> v1.0 的 `src/broker` / `src/agent` / `src/ui` / `infra/` / `tools/` 目录均为**历史估算名**，未采用。

### 2.3 五条不可违背的架构约束

1. **PTY 只能被 `pty.ts` 一处创建**。任何其他文件出现 `pty.spawn` 即视为 bug。
2. **写入分两步**：`write(text)`（键入不提交）与 `submit()`（提交）；`submit` 必须过 `BeforeSubmit` 钩子（策略在 harness）。这是 G3 落点。
3. **一切状态变化产出 Event**（含 `seq` 与 `screenHash`），CLI 只渲染 Event；不产出 Event 的状态变化不可测、不可回放。
4. **Agent 只通过 `bash` 一个工具接触终端执行**，工具面固定为 `read / write / edit / bash / terminal`（+ 可选的 `task`）。想加工具，先证明现有工具表达不了（见 [06](../harness/06-tool-surface.md)）。
5. **每层可单独跑起来（实际）**：终端层 `npm run term`（无模型）；Harness 层可用 `--replay=<name>` 脱机重放模型事件（工具仍真执行）；架构边界由 `test/arch.test.ts` 自动检查。

---

## 3. 实现范围（v1.0 口径；✅/❌ 为实际结果）

### 3.1 必须做（不做就不算完成）

| 模块 | v1.0 验收标准 | 实际（2026-11-03） |
|---|---|---|
| AgentLoop | 多轮 tool_call、流式输出、可中断、max turns、错误回填 | ✅ 已交付 |
| Provider | OpenAI 兼容，覆盖至少 2 个真实模型 | ✅ 但只做 **Anthropic Messages**（1 个网关，手写 fetch+SSE，见 07） |
| 终端原语 | 真实 PTY + 屏幕模型 + diff + 快照 | ✅ 已交付（`src/terminal/`） |
| `term.*` 四工具 | send / submit / read / snapshot | ✅ 改为 **5 个工具**：`bash` 执行 + `terminal` 生命周期（见 06） |
| PromptDetector | 能识别 `[y/N]`、`Password:`、提示符、编辑器占用、静默结束 | ✅ 两级：OSC 633（shell 级）+ 启发式（进程级） |
| FloorControl | 四档模式；抢占与交还；租约超时 | ✅ 已交付（`floor.ts` + `policy.ts`） |
| CommandGuard | submit 前规则匹配 + 模式判定 + 可编辑放行 | ✅ 已交付（`guard.ts` + `BeforeSubmit`） |
| EventLog | 全量事件落盘，可按 seq 回放 | ✅ 已交付（`events.ts`） |
| TUI | 分栏（会话 + 终端视口）+ 焦点切换 + 状态栏 | ❌ **改为纯 CLI REPL**（`Ctrl+T` 接管，见 04） |
| Session | append-only JSONL + `--resume` | ✅ M3/T14 已交付（工作区级） |

### 3.2 应该做（有余力就做，答辩加分）→ **M2/M3 已全部交付**

MCP client（手写 stdio JSON-RPC，T11）、Skill（目录即技能，T10）、子代理（独立 PTY + 摘要回传，T16）、
上下文压缩（**实际为确定性截断**，T15）、录制回放（T17）。契约与验收见 [19](../handoff/19-m2-kickoff.md)、[22](../handoff/22-m3-kickoff.md)。
**三项支撑能力均是自实现**（skill / MCP client / subagent，不接官方 SDK）——这是「三机制」的最终口径，见 [00 §0](00-thesis-architecture.md) 与 [06 §5–§7](../harness/06-tool-surface.md)。

### 3.3 可以做（锦上添花）→ **实际未做**

会话矩阵视图（同时看多个 subagent 终端）、`--headless` 无 UI 跑批、事件流导出为 HTML 时间线。
均未实现，写进论文「未来工作」；其中 T21 attach 已决定不做（见 [10-roadmap §5](../handoff/10-roadmap.md)）。

### 3.4 明确不做（写进论文「局限」）

插件系统 / 扩展 API、hooks 事件总线、LSP、plan mode、Web 或桌面端、ACP/Zed 集成、云端或远程 agent、OAuth 与订阅登录、企业级 RBAC、macOS 打磨、多 provider 鉴权花活、树级会话 fork（只做 resume 不做 fork）、**工具级权限（四档模式只管 `bash`；若做应在声明层过滤，见 [28 §7](../harness/28-tool-pipeline.md)）**。

### 3.5 功能冻结规则

> **每条新功能，必须先在演示剧本（[17-runbook.md](../demo/17-runbook.md)）里对上某个场景。** 对不上就不写。
> （原 v1.0 指向的 `docs/scope.md` 从未创建；功能清单的当前权威是 [10-roadmap](../handoff/10-roadmap.md)。）

三个剧本（来自 00 文档 §8；实际演示的五个剧本见 17）：
- S1 委托：agent 跑测试 → 失败 → 人接管改命令 → agent 基于事件继续。
- S2 提案：agent 想删东西 → 命令出现在终端但没执行 → 人改完回车放行。
- S3 并行：派 subagent 查资料 → 它有自己的终端 → 人看主终端 + 收摘要（**会话矩阵未实现**）。

---

## 4. 编码计划（16 周）

### 4.1 阶段总览

> **周排期与阶段验收以本文 §4 / §6 为准**；[05 §6](../architecture/05-project-structure.md) 只保留「终端轨/Harness 轨双轨并进」这条结构原则。
> 下表是里程碑视角的汇总；**「累计行数」是 v1.0 估算，实际 `src/` 约 6,800 行**。

| 阶段 | 周 | 交付物 | 累计行数（估） | 实际 |
|---|---|---|---|---|
| **P0** | W1–2 | 工程骨架 + 架构测试；`terminal/pty` + `screen` + `osc` + `state` 可单测 | ~1,100 | ✅ |
| **P1** | W3–4 | **`npm run term` 独立可演示**（不依赖模型）；`harness/loop` + `provider` + `fs` 工具 | ~2,600 | ✅ |
| **P2** | W5–8 | 合流：`bash` + `terminal` 两工具 + CLI 接管 + 四档模式 + 提案预填 → **M1 里程碑** | ~4,400 | ✅ M1 验收（tag `m1-accepted`） |
| **P3** | W9–10 | MCP client + Skill | ~5,200 | ✅ M2 验收（tag `m2-accepted`） |
| **P4** | W11–12 | Subagent + session resume + 压缩 | ~6,100 | ✅ M3 验收（tag `m3-accepted`，最小版） |
| **P5** | W13–14 | 录制回放、案例走查、指标导出、三个剧本连续三次不翻车 | ~6,800（实际） | ✅ M4 交付层（T18/T19/T20；T21 砍；T22 收口中） |
| **P6** | W15–16 | 论文与答辩 | — | ⬜ M5 未开始 |

### 4.2 每阶段的交付物与验收

> **以下保留 v1.0 逐阶段计划与验收（历史契约）。** 实际交付见 §4.1 与 [10-roadmap](../handoff/10-roadmap.md)；
> 主要偏差：终端工具是 **5 个**（`bash` 执行 / `terminal` 生命周期）、Provider 是 **Anthropic Messages**、
> UI 是 **CLI 非 TUI**、`prompt-detect.ts` 并入了 `state.ts`（两级检测）、P5 的 attach/会话矩阵未做。

**P0（W1–2）骨架** ✅ 已完成

- 任务：`package.json` / `tsconfig` / `vitest` / `.gitignore` / 首次 commit；`Provider` + `AgentLoop` + `ToolRegistry` + `fs` 五工具 + 极简 REPL（readline，不做 TUI）；配置与工作区边界。
- 验收：
  - ~~`npm run dev -- "把 README 里所有 TODO 列出来"`~~ **实际入口是 `npm run agent -- "..."`（一次性）与 `npm run dev`（REPL）**，能跑通并调用 3 个以上工具。
  - `vitest` 里 `agent/loop.test.ts` 用假 Provider 覆盖：单轮、多轮、工具报错、达到 max turns。
- 风险：provider 流式拼接 tool_call（低）。

**P1（W3–5）终端原语 —— 最危险，必须先做** ✅ 已完成

- 任务：`pty.ts`（spawn / write / resize / kill，含 exit 兜底）；`screen.ts`（xterm-headless → 文本快照 + 增量）；**`osc.ts`（解析 OSC 633/133）+ `state.ts`（prompt/running/done 状态机 + 进程级启发式）**；`events.ts`；**`bash` + `terminal` 两工具**；一个「终端尾部 N 行」的 CLI 视图。详见 [03-terminal-layering.md](../architecture/03-terminal-layering.md)。
  （原计划单列 `prompt-detect.ts`；实际并入 `state.ts`，没有独立文件。）
- 验收：
  - `vitest` 用**真实字节流 fixture** 断言屏幕还原正确（含 ANSI、清屏、换行、中文）。
  - 能识别 `[y/N]`、`Password:`、bash 提示符、`npm test` 结束四种状态。
  - agent 能执行 `npm test` 并读到屏幕尾部；`Ctrl-C` 能中断。
- 风险：**最高**。ConPTY 的 resize、Unicode、alt-screen。对策：fixture 驱动开发（先录字节流，再写解析），不要对着活终端调。

**P2（W6–8）共享与协作 → M1** ✅ 已验收（tag `m1-accepted`，26 条手工用例见 [13](../testing/13-test-plan.md)）

- 任务：`repl.ts` 主循环；`input-router.ts`（chat ⇄ passthrough 字节转发，`Ctrl+T` / `Ctrl+]`）；`raw.ts`；`print.ts` 三类输出块 + 模式行；`prompt.ts`（提案模式**预填命令行**）；`floor.ts` 状态机；四档模式参数化；`guard.ts`。
- 验收（**M1 的 Definition of Done**，与 04 文档 §7 一致）：
  1. `/run "npm test"` 在共享 PTY 执行，输出块带 exit code 与耗时；
  2. `Ctrl+T` 接管后能操作 `vim`，`Ctrl+]` 交回；`floor` 的 `preempted`/`handback` 与 `src=human` 的 `write` 事件落盘（**实际**：agent 通过 `blocked` 原因或 `terminal read` 感知，**没有**自动注入下一轮上下文的 `human_takeover` 消息，见 [00 §4.3(b)](00-thesis-architecture.md)）；
  3. `propose` 模式下危险命令被**预填进 readline**、可编辑、回车放行，事件含 diff；
  4. `observe` 模式下 agent `submit` 被拦并记 `guard` 事件；
  5. 上述 1–4 各有一条 e2e 文本快照测试；`vitest` 覆盖 floor 状态机全部合法/非法转移。
- 实现约 1.5 周，**W8 整周用于稳定与验收**（不加新功能）。
- **硬规则：W8 末 M1 不达标 → 砍掉 P3/P4，只保 P2。**（实际 M1 达标，P3/P4 按计划继续。）

**P3（W9–10）MCP + Skill** ✅ 已验收（M2，tag `m2-accepted`；14 用例见 [20](../testing/20-m2-test-plan.md)）

- 任务：stdio JSON-RPC client（initialize → tools/list → tools/call → list_changed）；**不引入 `Capability` 抽象，MCP 工具包装为 `ToolDef` 进注册表**；SKILL.md 两级加载（`allowed-tools` **仅展示不强制**）。
- 验收：接一个真实 MCP server（如 filesystem），在 skill 里调用它；工具名带 server 前缀；断连可恢复。
  **实际**：用仓库内 fixture server（`scripts/mcp-demo-server.mjs`）演示与测试，不把验收押在第三方 server 上。

**P4（W11–12）Subagent + 持久化** ✅ 已验收（M3 最小版，tag `m3-accepted`；9 用例见 [24](../testing/24-m3-test-plan.md)）

- 任务：`subagent.ts`（独立 messages、独立 `TerminalManager`、工具白名单、摘要回传）；session JSONL + `--resume`；上下文压缩。
- 验收：主 agent 派子任务，子 agent 用自己的终端做事，只回摘要；重启后 `--resume` 能续上；长会话不爆上下文。
  **实际**：压缩是**确定性截断**（>60 条保留最近 40 条，不调模型；不是「截断 → 落盘 → 摘要」三段式）；
  subagent **单层串行**、无会话矩阵；`--resume` 只恢复 messages，终端是新开的。

**P5（W13–14）打磨** ✅ 已交付（M4，交付层；T18/T19/T20）

- 任务：录制回放；三个剧本写成 e2e 测试；指标导出（干预次数/交接延迟/事件数）；README + 架构图。
- 验收：断网状态下用回放跑完 S1–S3；连续三次不翻车。
  **实际**：录制回放 M3 已交付（T17）；一键检查 `npm run check` + `demo:check`（T18）、离线指标 `npm run metrics`（T19）、
  12 组案例走查 `npm run eval`（T20）已完成；**T21 attach 砍**、T22 文档收口进行中。见 [29](../handoff/29-m4-handoff.md)。

### 4.3 前 3 天怎么开始（v1.0 启动计划，已完成）

> 下面保留原始启动步骤作为历史；**实际路径是 `src/terminal/`，依赖清单见 07 §3.3**。
> 原计划的两个脚本 `scripts/record-fixture.ts` / `scripts/pty-demo.ts` 最终未创建——真机验证入口是 `npm run term`。

| 天 | 事项 | 完成标志 |
|---|---|---|
| D1 | `git init` 已有；写 `package.json`、`tsconfig.json`（strict）、`.gitignore`、`vitest.config.ts`；装依赖并 `npm approve-scripts node-pty` | `npm run build` 通过，`node -e "require('node-pty')"` 不报错 |
| D2 | 写 `src/terminal/pty.ts` + `src/terminal/screen.ts` 骨架； | 能喂真实 PTY 字节流并断言屏幕，`screen.test.ts` 通过 |
| D3 | 写 `src/terminal/state.ts`（两级输入检测）+ 单测；写 `scripts/term-demo.ts` 演示程序 | `npm run term` 能进一个 shell，`[y/N]` 类场景能被正确识别并打印判定结果 |

> D3 结束你手上就有一个「能证明整套方案可行」的小程序。这是整个项目最重要的心理节点。

### 4.4 日常节奏

- **以「可演示」为单位提交**，不是以「文件」为单位；每个 commit 后仓库应能 build。
- 每完成一个模块，同步更新 `AGENTS.md §2` 状态表与 [10-roadmap](../handoff/10-roadmap.md)（做了 / 没做 / 砍了）。
- 每个阶段末打 tag：实际为 `m1-accepted` / `m2-accepted` / `m3-accepted`，答辩时可以直接 `git log` 展示进度。
- 每周留半天只做「让三个剧本更稳」，不写新功能。

---

## 5. 质量与可测性（毕设真正的加分项）

### 5.1 三层测试

| 层 | 测什么 | 怎么测 | 实际 |
|---|---|---|---|
| 单元 | 屏幕解析、prompt 检测、floor 状态机、guard 规则 | 纯函数 + 合成字节流，无需网络、无需 UI | ✅ `npm test`：260 条 / 25 文件 |
| 集成 | AgentLoop + 假 Provider + 真终端 | 脚本化 Provider 跑既定轨迹 | ✅ 见 `test/harness/loop.test.ts`、`test/e2e/scenarios.test.ts` |
| 端到端 | 三个演示剧本 | 真模型 + 真 PTY / 录制回放 | ✅ e2e 4 条 + 手工验收（13/20/24/27） |

### 5.2 fixture 录制法（v1.0 设想）

```
scripts/record-fixture.ts --cmd "npm test" --out test/fixtures/npm-test.bin
```

> **实际未采用录字节流入库**：终端单测以**合成字节流**为主（如 `test/terminal/osc.test.ts`），
> 真机字节流由 `npm run term` 每次验证。没有 `scripts/record-fixture.ts` 与 `test/fixtures/`。
> 「先造 fixture 再改实现」这条原则保留在 `AGENTS §8`。

### 5.3 录制回放（本次讨论中风险最高的演示问题）→ 已交付（T17）

`src/harness/provider/recorder.ts` 包一层：正常跑时把「请求 → 流式响应事件」存 JSONL；`--replay=<name>` 时直接回放。
**实际注意**：回放只替换模型，`bash`/MCP 仍真执行；回放前先 `npm run sandbox:reset`（见 [23](../harness/23-record-replay.md)）。
**答辩现场断网、模型限流、额度用尽都能演。**

---

## 6. 里程碑验收清单（截至 2026-11-03）

- [x] **M0（W2）**：`npm run agent -- "<任务>"` 能完成一次真实的多工具任务
- [x] **M1（W8）**：CLI 可接管（`Ctrl+T`/`Ctrl+]`）；四档模式生效；提案模式预填可编辑；抢占事件落盘（tag `m1-accepted`，26 用例）
  - 注：原验收措辞「抢占事件进入 Agent 上下文」**未实现语义回流**，实际是事件流记录 + `blocked` 原因（见 00 §4.3(b)）
- [x] **M2（W10）**：MCP server 接入并在 skill 中被调用（tag `m2-accepted`，14 用例）
- [x] **M3（W12）**：subagent 独立终端；`--resume` 可用；长会话不爆（tag `m3-accepted`，9 用例；压缩=确定性截断、subagent=单层）
- [x] **M4（W14）**：交付层——T18 一键检查 / T19 离线指标 / T20 12 组案例走查 **已完成**；**T21 attach 已砍**；**T22 文档收口进行中**（`m4-accepted` 尚未打）
- [ ] **M5（W16）**：论文 + 视频 + 现场 demo 三次彩排通过（未开始，见 [10-roadmap §6](../handoff/10-roadmap.md)）

---

## 7. v1.0 待确认的 4 件事（**均已拍板，保留为决策溯源**）

| # | v1.0 问题 | 拍板结果 | 出处 |
|---|---|---|---|
| 1 | 技术栈：TS + Ink？ | **TS，但不用 Ink**；UI 只有 CLI，无 TUI 框架 | [AGENTS §13](../../AGENTS.md)、[04](../usage/04-cli-ux-spec.md) |
| 2 | 时间：16 周够不够？ | 按 16 周排；实际 M1–M3 已验收，M4 交付层收口，M5 论文未开始 | [10-roadmap](../handoff/10-roadmap.md) |
| 3 | 模型来源 | **Anthropic Messages 网关**，由 `.env` 配置（`ANTHROPIC_MODEL` / `HARNESS_MODEL` 等）；文档不记录 key | [07](../harness/07-api-and-stack.md) |
| 4 | UI 形态：分栏 TUI 还是上下分栏 | **都不是**：纯 CLI REPL + `Ctrl+T` 接管（模态互斥） | [04](../usage/04-cli-ux-spec.md)、[08](../architecture/08-terminal-model.md) |
