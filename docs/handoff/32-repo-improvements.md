# 32 · 仓库改进清单（代码 / 测试 / 文档）

> 性质：**实验仓库的工程改进**，不是生产化清单，也不是论文正文。
> 来源：2026-11-28 与 ChatGPT 的讨论（原始交接见 [`31-codex-handoff.txt`](../31-codex-handoff.txt)）+ 对当前源码的复核。
> 原则：只修「破坏现有语义」的缺陷；不引入沙箱、权限治理、跨平台大改、事件语义总结器。保持 Harness 薄、Terminal 边界清晰、实验可复现。
>
> 当前基线（2026-11-28 复核）：`npm test` **280 passed / 27 files**；`npm run check` → **ALL CHECKS PASSED**（含 `detectedBy=osc`、`demo:check` 5/5）；M1–M4 已验收，tag `m1-accepted`…`m4-accepted`；M5 只完成 T23 论文大纲。

---

## 0. 一页结论

| 优先级 | 事项 | 性质 | 估时 |
|---|---|---|---|
| **P0** | `submit()` 在 `beforeSubmit` 等待期间丢失 floor 仍会提交 | **真缺陷**（不变量破坏） | 1–2h |
| **P0** | `keys()` 把 `src` 硬编码成 `human`，agent 的 `terminal keys` 被记成人工 | **真缺陷**（事件归因） | 1h |
| **P0** | `interrupt()` / `/abort` / chat `Ctrl+C` 不产 `EventLog` 事件 | **真缺陷**（事件完整性；建议**独立 `interrupt` 事件**，不复用 `keys`） | 1h |
| **P1** | `terminal read` 不返回 `cwd`，G2 观察环境时缺关键状态 | 小缺口 | 15min |
| **P1** | 事件类型、指标、测试、文档同步 | 与 P0 配套 | 1–2h |
| **P2（可选）** | MCP `list_changed` 只更新 client 缓存，不重建 registry 工具面 | 外围行为缺口，**不阻塞当前实验** | 2h |
| **实验阶段** | G2 最小版：per-terminal 介入版本 + 一次性通知 + 模型自读终端 | 独立实验，**不与 P0 混合** | 0.5–1d |

**建议顺序**：P0（三个都小，先修）→ P1（cwd + 同步）→ 文档 → （可选）MCP → 再独立做 G2。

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

> 实施前先确认 `FloorControl.request()` 的**续租是否保持同一 lease id**（当前实现保持 id，`grantedAt` 不变、只延长 `expiresAt`）。
> 如果未来改成“续租产生新 id”，这里要改用独立的 generation，而不是 lease id。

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

**建议新增独立事件类型，不复用 `keys`**：

```ts
// events.ts：TermEventType 增加 'interrupt'
// payload：{ src: Origin; signal: 'SIGINT' }
session.interrupt('human'); // → emit('interrupt', { src: 'human', signal: 'SIGINT' })
```

理由：`keys('\x03')` 是把控制字符写进 PTY；`interrupt()` 是向进程发 SIGINT。两者效果可能相似，但**机制不同**，记成同一事件会让 EventLog 失真。

- 保留 `keys` 事件表示“写入了按键字节”；
- 新增 `interrupt` 事件表示“发送了信号”；
- `/abort`、chat `Ctrl+C`、程序化中断都走 `interrupt(src)`；
- 测试：`interrupt('human')` 产生 `interrupt` 事件；`keys('\x03')` 仍产生 `keys` 事件。

---

### 1.4 MCP `list_changed` 不重建 registry（P2，可选，暂缓）

> 这一项不影响“共享终端 + 控制权”的实验主线；除非要让 MCP 工具在运行期动态增减，否则不要动 registry 的组装逻辑。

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

**修复**：在 `terminal read` 的首行加 `cwd=...`；OSC 尚未上报时用 manager 记录的创建目录回退（`snap.cwd ?? manager.list() 里的 cwd ?? '?'`）。不加新 action、不加新工具。

---

### 1.6 文档口径（P1，已在本轮清理）

- `propose` 下危险命令**会预填**（`policy.ts` 先判模式），旧文档说“guard 先拦、不预填”是反的；
- guard **有** `danger.cd-outside`（`cd ..` → ask），只是 `Set-Location` / `cd..` 可绕过，不能说“没有 cd 规则”；
- 单测基线统一 **280/27**，guard 统一 **21 条（6/12/3）**；
- `M4` 已验收、`m4-accepted` 已打；T22 已完成。

> 具体处置见本轮整理后的 [`docs/INDEX.md`](../INDEX.md) 与 [`30-acceptance-history.md`](../testing/30-acceptance-history.md)。

---

## 2. G2 最小设计（v1 已实现）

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

建议使用**中性**表述，不替模型安排下一步：

```
[Human Intervention]

There has been human intervention on terminal <id>.
The terminal state may have changed.
```

已关闭终端追加一句 `That terminal has been closed since then.`。

不写“人改了什么”、不写“建议下一步（如先 terminal read）”、不调用 LLM 总结。
（“只通知”与“通知 + 明确建议观察”可以做一组对照实验，但默认用中性版。）

### 2.3 工程要点

| 项 | 决定 |
|---|---|
| 跟踪粒度 | 每个 terminal 维护 `{ version, notifiedVersion }`；**不要**用布尔 `dirty`，也**不要**全局 seq |
| 标记时机 | 只按明确的 human handback reason（`handback` / `cli-run` / `cli-send` / `passthrough-exit`）；排除 `setup`、`cli-key` 与未知 reason。人类 `keys`；人类 `interrupt`。`write`/`submit` 由最终 handback 覆盖，不重复标记 |
| 是否需要通知 | `version > notifiedVersion`，或 `closed && !notifiedClosed` |
| 通知后 | 只确认本轮读取时的 version 快照；期间新增介入保留 |
| 注入时机 | G2-0 已确认：当前 CLI 只能在完整任务之间接管，因此在 `runTurn` 开头注入；**不**在 `provider.stream()` 前检查 |
| 持久化 | 前缀进 `prompt` → `runAgent` 的 user message → `mergeTurnDelta` → `appendTurn`；`--resume` 不恢复 tracker |
| 关闭终端 | 有 pending 时保留最小 `{closed:true}` 状态并生成“已关闭”通知；`closedIds` 只记 id，让晚到的 handback 仍能生成 closed 通知；确认持久化后删除状态 |
| 快照 vs 历史 | 第一版只做“当前状态观察”；EventLog 继续存事实，不做模型侧历史查询 |
| 不做 | `HumanActionInterpreter`、事件摘要器、额外 LLM、自动把完整快照塞上下文 |

### 2.4 验收

- 单测：tracker 的版本递增 / `notifiedVersion` 消费 / 新介入不被误清 / 多终端隔离；
- 集成：真 PTY + scripted provider，`preempt → handback` 后下一轮 `req.messages` 含通知且只一次；第二轮不含；
- 手工三场景：环境修复、切分支/改文件、Ctrl+C 中断；
- 指标：从 handback 到 agent 正确恢复的轮数、是否重复劳动、是否覆盖人的修改；
- **关键行为指标**：收到介入信号后，模型是否**主动**调用了 `terminal read`（比“最终成功”更能说明观察行为）。

### 2.5 Floor ownership ≠ Terminal intervention

| 概念 | 含义 |
|---|---|
| **Floor ownership** | 当前谁拥有终端控制权（`none/agent/human`） |
| **Terminal intervention** | 自上次观察以来，终端是否发生过人工干预（版本号） |

人类按 `Ctrl+C` / `/abort` 时，**不改变 floor owner**，但会 `version++`。这样 FloorControl 保持简单，G2 也不必假设所有人工操作都经过抢占流程。`/key`、`/abort` 的语义固定为“信号，不是接管”。

### 2.6 实施状态

- **已在 2026-11-28 实现 v1**（§8）：`src/cli/repl.ts` 的 `InterventionTracker` + `formatInterventionPrompt`；
  `TerminalManager.watch()` 驱动；`runTurn` 注入；`appendTurn` 成功后 `confirm`。
- 范围限制：当前 CLI 无法在一次 `runTurn` 中途接管/交还；`Ctrl+C` 的 SIGINT 也只在**下一次用户任务**通知。
  不在每次 `provider.stream()` 前检查，不加 loop hook、不加 Provider 装饰器、不实现实时中途接管。

---

## 3. 明确不做（范围红线）

- 生产级沙箱 / OS 隔离 / 容器；
- 完整工具权限治理（声明层过滤也不在本次范围）；
- 复杂命令语义分析、完整 shell 解析；
- 全面跨平台兼容（保持现有平台分支即可）；
- 插件系统、事件总线、Web/TUI、远程 agent；
- 为 G2 新增 `HumanActionInterpreter` / EventSummarizer / 额外 LLM 摘要。

### 3.1 实施约束

- 每完成一项：写对应回归测试、跑 `typecheck` 与相关测试、说明改了哪些文件与原因；
- 局部修改，优先复用现有 API；不重构 Harness / Terminal 层；
- 不为“清单完整”牺牲简单性；不影响实验的可选项（如 MCP 刷新）明确记录并暂缓；
- **G2 不与 P0 混在同一提交**；否则出问题时分不清是控制权还是通知逻辑；
- 全部完成后跑 `npm test` + `npm run check`。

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
| 1.3 interrupt 事件 | 同上：`interrupt('human')` 产生 `interrupt` 事件；`keys('\x03')` 仍为 `keys` |
| 1.5 read cwd | `test/tools.test.ts`：输出含 `cwd=` |
| 1.4 MCP 刷新（可选） | `test/capability/mcp.test.ts`：list_changed 后 registry 工具面变化 |
| G2 | 新增 `test/harness/intervention.test.ts`：版本递增/消费/多终端；集成用例断言通知只一次 |

---

## 5. 实施顺序

1. 1.1 竞态 + 回归（先修最破坏不变量的）；
2. 1.2 / 1.3 事件归因与完整性（新增 `interrupt` 事件；G2 与指标的前提）；
3. 1.5 `terminal read` 加 cwd（极小）；
4. 文档同步（`00`/`04`/`12`/`28`/`29`/`30`/`AGENTS`）；
5. 1.4 MCP 刷新（可选；实验不需要就明确暂缓）；
6. **独立**做 G2 最小版，不和第 1–3 步混在同一个提交里。

---

## 6. 已定与待核实

**已定**

1. `/key`、`/abort` **不改变 floor owner**；只作为 G2 的“可能变化”信号。在 `04 §3.3` 写死“信号 ≠ 接管”。
2. G2 通知**持久化**为普通 user message；用 `notifiedVersion` 防重复。
3. MCP 自动刷新**暂缓**，除非实验需要运行期动态工具。
4. G2 覆盖全部 human-origin 动作（handback / submit / write / keys / interrupt），但只发一条“可能变化”通知。

**待核实**

1. `runTurn` 的真实边界：一次用户任务，还是一次模型请求？这决定注入点是“回合开头”还是“每次 `provider.stream()` 前”。**先读代码/加日志确认，不要凭假设加装饰器。**
2. 如果模型在收到通知后**不**调用 `terminal read`，是否需要在系统提示里加一句“收到 [Human Intervention] 时先观察”？第一版先不加，作为对照实验变量。

---

## 8. 实施状态（2026-11-28）

| 项 | 状态 |
|---|---|
| 1.1 `submit()` 竞态 | ✅ 已修：`beforeSubmit` 返回后复核 lease id；新增 3 条回归（preempt/release/expired） |
| 1.2 `keys()` 归因 | ✅ 已修：`keys(src, seq)`；CLI=`human`、terminal 工具=`agent`；事件测试覆盖 |
| 1.3 `interrupt()` 事件 | ✅ 已修：新增独立 `interrupt {src, signal:'SIGINT'}`；`/abort` 与 chat `Ctrl+C` 走它 |
| 1.5 `terminal read` cwd | ✅ 已加；OSC 未上报时回退到 manager 创建目录 |
| 指标/文档同步 | ✅ metrics 新增 `human_interrupts`；`05/00/04/12/16/30` 已同步 |
| 1.4 MCP 刷新 | ⏸ 暂缓（P2 可选） |
| G2 | ✅ **v1 已实现**（2026-11-28）：`InterventionTracker`（repl.ts）+ `TerminalManager.watch()`；per-terminal `version/notifiedVersion`；`runTurn` 开头注入；`appendTurn` 成功后才 confirm；closed 终端保留 pending 并明确关闭；handback 只按明确的 human reason 计入；**不支持中途接管**（当前 CLI 限制，见 `docs/handoff/32 §2`/G2 报告） |
| G2 测试 | ✅ `test/cli/intervention.test.ts`（11）+ `test/e2e/g2-cli.test.ts`（3，真实 CLI + replay provider：注入/不重复、appendTurn 失败重试、terminal closed） |

验证：`typecheck` 干净；`npm test` **280 passed / 27 files**；`npm run term`（`detectedBy=osc`）、
`npm run demo:check`（5/5）、`npm run metrics`（22 列）通过。
`check-all` 已改为直连本地 `node` 入口；本机用 `npm run check *> check.log` 验证 **ALL CHECKS PASSED**
（此前的挂起是本机 stdout 管道 EOF 被 PTY 子进程持有，不是断言失败）。

| 相关文档 | 说明 |
|---|---|
| `README.md`、`AGENTS.md` §2/§12 | 基线 280 / 待办状态 |
| [`docs/INDEX.md`](../INDEX.md) | 文档地图与漂移表 |
| [`30-acceptance-history.md`](../testing/30-acceptance-history.md) | M1–M4 历史数据（261）与当前 280 的区分 |

- 当前状态与验收：`README.md`、`AGENTS.md §2`、[`29-m4-handoff.md`](29-m4-handoff.md)、[`30-acceptance-history.md`](../testing/30-acceptance-history.md)
- 工具与权限边界：[`28-tool-pipeline.md`](../harness/28-tool-pipeline.md)
- 终端模型：[`08-terminal-model.md`](../architecture/08-terminal-model.md)
- 录制回放：[`23-record-replay.md`](../harness/23-record-replay.md)
- 原始讨论：[`31-codex-handoff.txt`](../31-codex-handoff.txt)
