# 32 · 仓库改进清单（代码 / 测试 / 文档）

> 性质：**实验仓库的工程改进**，不是生产化清单，也不是论文正文。
> 来源：2026-11-28 与 ChatGPT 的讨论（原始交接见 [`31-codex-handoff.txt`](31-codex-handoff.txt)）+ 对当前源码的复核。
> 原则：只修「破坏现有语义」的缺陷；不引入沙箱、权限治理、跨平台大改、事件语义总结器。保持 Harness 薄、Terminal 边界清晰、实验可复现。
>
> 当前基线（2026-11-28 复核）：`npm test` **261 passed / 25 files**；`npm run check` → **ALL CHECKS PASSED**（含 `detectedBy=osc`、`demo:check` 5/5）；M1–M4 已验收，tag `m1-accepted`…`m4-accepted`；M5 只完成 T23 论文大纲。

---

## 0. 一页结论

| 优先级 | 事项 | 性质 | 估时 |
|---|---|---|---|
| **P0** | `submit()` 在 `beforeSubmit` 等待期间丢失 floor 仍会提交 | **真缺陷**（不变量破坏） | 1–2h |
| **P0** | `keys()` 把 `src` 硬编码成 `human`，agent 的 `terminal keys` 被记成人工 | **真缺陷**（事件归因） | 1h |
| **P0** | `interrupt()` / `/abort` / chat `Ctrl+C` 不产 `EventLog` 事件 | **真缺陷**（事件完整性） | 1h |
| **P1** | MCP `list_changed` 只更新 client 缓存，不重建 registry 工具面 | 行为缺口 | 2h |
| **P1** | `terminal read` 不返回 `cwd`，G2 观察环境时缺关键状态 | 小缺口 | 15min |
| **P1** | 文档口径：propose 剧本、`cd` 规则、260/21 等 | 文档漂移 | 本轮已清理（`30` / `17` / `12` / `16`） |
| **P2** | G2 最小版：per-terminal 介入标记 + 一次性通知 + 模型自读终端 | 设计/实验 | 0.5–1d |

**建议顺序**：P0（三个都小，先修）→ P1（MCP/cwd）→ 文档 → 再决定 G2。

---

## 1. 已确认的代码问题

### 1.1 `submit()` 的异步抢占竞态（P0）

**代码路径**（[`src/terminal/session.ts`](../../src/terminal/session.ts)）：

```
floor.request()            // 拿到 agent 租约
  → await beforeSubmit()   // 钩子可能等待（share 的 askHuman、未来的异步策略）
  → writeAndSubmit()       // 没有再检查 floor
```

`await` 期间人可能 `preempt()`；钩子返回 `allow` 后，agent 仍把命令写进 PTY。

**确定性复现**（钩子里主动 preempt）：

```
duringOwner=human  result=submitted  ownerAfter=human  screenHasRACE=true
```

**影响**：破坏“agent 写终端前必须持有 floor”的核心不变量。当前单一 CLI 下触发窗口很窄（share 的 `askHuman` 按 Ctrl+T 会走 takeover 分支并 block），但任何异步钩子、第二个客户端、程序化调用都会中招。

**最小修复**（不引锁）：

```ts
const granted = this.floor.request({ ... });
const leaseId = granted.lease?.id;

// ... await beforeSubmit(...) ...

const stillOwns =
  this.floor.owner === 'agent' &&
  this.floor.lease !== null &&
  this.floor.lease.id === leaseId;
if (!stillOwns) {
  this.emit('guard', {
    action: 'block',
    reason: 'floor:lost-during-hook',
    src, text,
  });
  return { status: 'blocked', reason: 'floor:lost-during-hook' };
}
```

**测试**（`test/terminal/submit.test.ts`）：

1. 钩子内 `preempt` → `blocked`、屏幕没有命令、owner=human、有 `guard` 事件；
2. 钩子内 `release` → `blocked`；
3. 钩子等待期间租约过期 → `blocked`；
4. 正常 `allow` / `rewrite` 不受影响。

**不要**为此引入锁框架或重试；只需在提交前重新确认租约。

---

### 1.2 `keys()` 的事件归因（P0）

`TerminalSession.keys()` 固定发 `{ src: 'human', key }`：

- CLI `/key` 由人触发，记 human 是对的；
- agent 的 `terminal({ action: 'keys' })` 也走同一个方法，却被记成 human。

**影响**：`metrics.humanKeys` 虚高；“人是否介入”这类 G2/指标信号不可信。

**修复**：`keys(src: Origin, seq: string)`；CLI 传 `'human'`，`tools.ts` 的 terminal keys 传 `'agent'`。同步更新测试与 `docs/harness/28` 的事件说明。

---

### 1.3 `interrupt()` 不产事件（P0）

`TerminalSession.interrupt()` 只调 `proc.kill('SIGINT')`，没有 `EventLog` 事件。CLI 的 `/abort` 与 chat `Ctrl+C` 都走它。

这违反 `AGENTS §5`“一切状态变化必须产出带 `seq` 的事件”，也让“人中断过”无法被指标/G2 消费。

**修复**：`interrupt(src: Origin)` 里 `emit('keys', { src, key: 'ctrl+c' })`（或新增 `signal` 事件类型；最小版复用 `keys` 即可）。CLI 传 human，工具/程序调用传 agent。

> 注意：`keys('\x03')` 与 `interrupt()` 是两条路径——前者写 `0x03`，后者发 SIGINT。事件上统一记成 `ctrl+c` 可以接受，但文档要说明“语义是 SIGINT”。

---

### 1.4 MCP `list_changed` 不重建 registry（P1）

`McpClient.handleLine` 收到 `notifications/tools/list_changed` 后只更新自己的 `toolsCache`；`McpManager.cached` 与 `CapabilityRegistry.tools` 都不会自动重建。结果是：

- `/mcp` 状态里的工具数会变（读 client 实时值）；
- 模型实际可用的工具面不会变，直到 `/mcp restart` 或显式 `refresh()`。

**修复（二选一）**：

- 在 `McpClient` 增加 `onToolsChanged` 回调 → `McpManager.rebuild()` → registry 需要能收到通知；
- 或让 `CapabilityRegistry` 定期/每次 `list()` 前对比 `mcp.tools()` 的版本号，变化时重建。

最小版：给 `McpManager` 加 `onChange` 回调，`repl.ts` 里接 `registry.refresh()`；不要在 `loop` 里做。

---

### 1.5 `terminal read` 缺 `cwd`（P1）

当前返回：

```
terminal_id=... state=... waiting_for_input=... exit_code=...
--- screen ---
```

`cwd` 只在 `terminal list` 与 `bash` 的结果头里。G2 让模型“观察环境”时，cwd 是最关键的状态之一。

**修复**：在 `terminal read` 的首行加 `cwd=${snap.cwd ?? '?'}`（`snap` 已经有 `cwd`）。不加新 action、不加新工具。

---

### 1.6 文档口径（P1，已在本轮清理）

- `propose` 下危险命令**会预填**（`policy.ts` 先判模式），旧文档说“guard 先拦、不预填”是反的；
- guard **有** `danger.cd-outside`（`cd ..` → ask），只是 `Set-Location` / `cd..` 可绕过，不能说“没有 cd 规则”；
- 单测基线统一 **261/25**，guard 统一 **21 条（6/12/3）**；
- `M4` 已验收、`m4-accepted` 已打；T22 已完成。

> 具体处置见本轮整理后的 [`docs/INDEX.md`](../INDEX.md) 与 [`30-acceptance-history.md`](../testing/30-acceptance-history.md)。

---

## 2. G2 最小设计（暂不实现，先定方案）

> 目标：人接管并交还后，agent **知道终端可能变了**，并**自己**读终端；Harness 不做语义总结、不额外调模型。

### 2.1 流程

```
Human preempt → Human 操作 → Human handback
  → Harness 标记该终端「有未通知的人工介入」
  → Agent 下一次请求模型前，注入一条最小通知
  → Agent 自己调用 terminal read / terminal list 观察
  → 模型自行决定继续 / 调整 / 再检查
```

### 2.2 通知

```
[Human Intervention]
The human took control of terminal <id> and handed it back.
The terminal state may have changed. Inspect it (e.g. `terminal read`) before continuing.
```

不写“人改了什么”、不写“建议下一步”、不调用 LLM 总结。

### 2.3 工程要点

| 项 | 决定 |
|---|---|
| 跟踪粒度 | 每个 terminal 一个 dirty/version，**不要**全局 seq |
| 标记时机 | `floor.handback`；人类 `submit`/`write`/`keys`；修好后的 `interrupt` |
| 注入时机 | 当前 CLI 在 `runTurn` 开头注入一次即可（人工介入只能发生在回合之间）；未来要覆盖 loop 内再用 provider 装饰器 |
| 清除 | 注入后清该终端；新介入重新置位；多个终端分别通知 |
| 持久化 | 建议前缀进本轮 user prompt（`--resume` 仍可见）；若担心污染历史，可只进 `forModel`，由 `mergeTurnDelta` 自然丢弃 |
| 快照 vs 历史 | 第一版只做“当前状态观察”；EventLog 继续存事实，不做模型侧历史查询 |
| 不做 | `HumanActionInterpreter`、事件摘要器、额外 LLM、自动把完整快照塞上下文 |

### 2.4 验收

- 单测：tracker 标记/清除/多终端隔离/重复标记；
- 集成：真 PTY + scripted provider，`preempt → handback` 后下一轮 `req.messages` 含通知且只一次；第二轮不含；
- 手工三场景：环境修复、切分支/改文件、Ctrl+C 中断；
- 指标：从 handback 到 agent 正确恢复的轮数、是否重复劳动、是否覆盖人的修改。

### 2.5 何时做

- 若主要精力在论文：**先不做**，把本文件 §2 作为设计留存；
- 若想让仓库多一个可演示能力：按 §2 做最小版，时间盒 1 天，不扩 API。

---

## 3. 明确不做（范围红线）

- 生产级沙箱 / OS 隔离 / 容器；
- 完整工具权限治理（声明层过滤也不在本次范围）；
- 复杂命令语义分析、完整 shell 解析；
- 全面跨平台兼容（保持现有平台分支即可）；
- 插件系统、事件总线、Web/TUI、远程 agent；
- 为 G2 新增 `HumanActionInterpreter` / EventSummarizer / 额外 LLM 摘要。

---

## 4. 测试与验收

改完每个 P0/P1 后至少跑：

```powershell
npx tsc -p tsconfig.json --noEmit
npm test
npm run term        # 改终端层时
npm run check       # 提交前
```

新增测试建议：

| 改动 | 测试 |
|---|---|
| 1.1 竞态 | `test/terminal/submit.test.ts`：钩子内 preempt/release/过期/正常 |
| 1.2 keys 归因 | `test/terminal/events.test.ts`：human/agent 两种 src |
| 1.3 interrupt 事件 | 同上：`interrupt('human')` 产生 `keys` 事件 |
| 1.4 MCP 刷新 | `test/capability/mcp.test.ts`：list_changed 后 registry 工具面变化 |
| 1.5 read cwd | `test/tools.test.ts`：输出含 `cwd=` |
| G2 | 新增 `test/harness/intervention.test.ts` + 集成用例 |

---

## 5. 实施顺序

1. 1.1 竞态 + 回归（先修最破坏不变量的）；
2. 1.2 / 1.3 事件归因与完整性（G2 与指标的前提）；
3. 1.5 `terminal read` 加 cwd（极小）；
4. 1.4 MCP 刷新（可选，演示不依赖）；
5. 文档同步（`00`/`28`/`29`/`30`/`12`/`AGENTS`）；
6. 再决定是否做 G2 最小版。

---

## 6. 开放问题

1. `/key`、`/abort` 是否应视为“接管”？建议**不**改 floor，只把它们作为 G2 的“可能变化”信号；在 `04 §3.3` 写死“信号 ≠ 接管”。
2. G2 通知是否持久化进会话历史？两种都可；需在实现前定，避免 `--resume` 行为不一致。
3. MCP 工具面自动刷新是否值得做？若演示只用固定 fixture，可降级为 `/mcp restart`。
4. G2 第一版是否只覆盖“接管→交还”而不覆盖 `/send`/`/key`？建议覆盖全部 human-origin 动作，但只发一条“可能变化”通知。

---

## 7. 相关文档

- 当前状态与验收：`README.md`、`AGENTS.md §2`、[`29-m4-handoff.md`](29-m4-handoff.md)、[`30-acceptance-history.md`](../testing/30-acceptance-history.md)
- 工具与权限边界：[`28-tool-pipeline.md`](../harness/28-tool-pipeline.md)
- 终端模型：[`08-terminal-model.md`](../architecture/08-terminal-model.md)
- 录制回放：[`23-record-replay.md`](../harness/23-record-replay.md)
- 原始讨论：[`31-codex-handoff.txt`](31-codex-handoff.txt)
