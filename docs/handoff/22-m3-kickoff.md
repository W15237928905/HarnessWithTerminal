# 22 · M3 开工文档（持久化 / 压缩 / 子代理 / 录制回放 · 最小版）

> **历史快照（M3 开工契约，2026-11-03）**：本文保留当时的契约与决策，不随代码更新。
> M3 已完成并冻结为 `m3-accepted`；当前状态见 [`29-m4-handoff.md`](29-m4-handoff.md) 与
> [`AGENTS.md §2`](../../AGENTS.md)。
>
> M3 的**开工契约**。定位与前两个里程碑不同：
> **M1 是课题本体（协作内核），M2 是能力扩展（skill / MCP / 权限 / env），M3 是「让 demo 像一个产品」的工程收口。**
> 因此全部走**最小版**：能跑、能测、能讲清楚，不追求功能完整。
>
> 排期原表见 `docs/handoff/10-roadmap.md §4`（原估 6 天）；本文按「最小版」砍到 **≈3 天**。

---

## 0. 一句话

让 agent 能**记得住**（T14）、**聊得久**（T15）、**派得出去**（T16）、**演示不怕断网**（T17）——
四项都只碰 1–2 个新文件，不改已有契约。

---

## 1. 主线判据与偏离信号

**成功 = 四句话都能一句话说清、现场能演示**

| # | 主张 | 演示 |
|---|---|---|
| 1 | 对话可以**跨进程续上** | 聊两句 → `/quit` → `npm run dev -- --resume` → 它记得刚才说过什么 |
| 2 | 上下文不会无限膨胀 | 连续 60+ 轮后仍能正常对话；被裁掉的部分有一行说明 |
| 3 | 子代理有**独立上下文与独立终端** | `--subagents` 启动 → 让它用 `task` 干活 → 主会话上下文没被污染 |
| 4 | **断网也能演** | `--record` 录一段 → 断网 `--replay` 完整重演（工具照常真执行） |

**偏离信号（见到就停）**

- 想让 T14 恢复**终端进程状态**（PTY 跨进程不可恢复，做不到也不该做）
- 想给压缩加**LLM 摘要**（M3 明确不做，成本/不确定性都不划算）
- 想给子代理加**递归 / 并行 / 流式**（最小版：单层、串行、一次性返回）
- 想让回放**连工具结果也回放**（最小版：只回放模型事件，工具真跑）
- 想引入任何新依赖（全程 0 新依赖）

---

## 2. 已定决策（不要再论证）

| # | 决策 | 结论 |
|---|---|---|
| D1 | **记忆存在哪** | `<workspace>/.harness/sessions/<id>.jsonl`——**工作区级**：不同工作区就是不同会话，与代码仓库解耦（用户定的，`95099d3`） |
| D2 | 与 `sandbox:reset` 的关系 | reset **不删**记忆（`git clean` 已加 `-e sandbox/.harness/sessions`） |
| D3 | 文件格式 | 第一行 meta，之后每轮一行**完整 messages**（append-only、坏了只坏最后一行） |
| D4 | 会话保留数 | 保留最近 **10** 个会话文件，写新文件时顺手删更旧的 |
| D5 | 恢复粒度 | 只恢复 **messages**；终端是新开的（明确写进文档 & 论文局限） |
| D6 | 压缩策略 | **确定性截断**，不调模型：超过 60 条时保留最近 40 条（**对齐到「纯文本 user」这个安全边界**），前面插一行省略说明；找不到安全边界就不压 |
| D7 | 子代理形态 | `task({description, prompt})`；**默认不注册**，`--subagents` 才进工具面；独立 `messages` + 独立 `TerminalManager`；工具面裁剪为 `read/write/edit/bash`（**不含 `task`，不可递归**） |
| D8 | 子代理权限 | 复用**同一个 `Policy` 实例**（给子代理的每个终端装 `BeforeSubmit` 钩子）——delegate 下照样拦 |
| D9 | 检查点 | 压缩**只作用于喂给模型的 messages**；落盘保存的始终是完整历史 |
| D10 | 录制什么 | 只录 `ProviderEvent`（text / tool_use / usage / stop），两个 turn 之间写一行 `{"__request":true}` 分隔 |
| D11 | 回放什么 | 回放**模型侧**；`bash` / MCP 等工具照常真执行（所以断网时终端与 skill 都能演，只有模型不联网） |
| D12 | 录制文件位置 | `<workspace>/.harness/records/<name>.jsonl`（gitignored） |
| D13 | CLI 开关 | `--resume[=<id>]`、`--record=<name>`、`--replay=<name>`、`--subagents`；全部走 `--` 转发 |
| D14 | 无 key 时 | `--replay` 不要求 `.env` 里有 key（replay 不联网） |

---

## 3. 接口契约

### 3.1 `harness/store.ts`

```ts
export interface SessionMeta { v: 1; id: string; createdAt: number; workspace: string; model: string }
export interface LoadedSession { meta: SessionMeta; messages: Message[]; turns: number }

export class SessionStore {
  constructor(opts: { workspace: string; keep?: number });
  readonly dir: string;                        // <workspace>/.harness/sessions
  newId(): string;                             // 时间戳 + 4 位 hex
  ensure(meta: SessionMeta): void;             // 写 meta 行（已存在则 no-op）
  appendTurn(id: string, messages: Message[]): void;   // 追加一轮（完整快照）
  load(ref?: string): LoadedSession | undefined;       // 'latest' | id 前缀 | undefined=latest
  list(): Array<{ id: string; createdAt: number; bytes: number }>;
  prune(): number;                             // 保留最近 keep 个，返回删除数
}
```

### 3.2 `harness/context.ts`

```ts
export interface CompactOptions { maxMessages?: number; keepRecent?: number }
export function compactMessages(
  messages: Message[],
  opts?: CompactOptions,
): { messages: Message[]; dropped: number };
```

### 3.3 `harness/subagent.ts`

```ts
export function makeTaskTool(deps: {
  provider: Provider;
  workspace: string;
  logDir: string;
  cols: number; rows: number;
  /** 给子代理的终端装策略钩子（CLI 传 policy.attach 的包装） */
  attachPolicy?: (session: TerminalSession) => void;
  maxTurns?: number;
}): ToolDef;   // name: 'task'
```

- `run()`：新建 `TerminalManager` → `runAgent`（tools = `read/write/edit/bash`，system 里说明「你是子代理」）
  → 只返回最后文本 → `killAll()`；异常也要 `killAll`。
- 返回文本 = `{ text: summary }`（不回完整轨迹）。

### 3.4 `harness/provider/recorder.ts`

```ts
export class RecordingProvider implements Provider {
  constructor(inner: Provider, file: string);
  stream(req: StreamRequest): AsyncIterable<ProviderEvent>;
}
export class ReplayProvider implements Provider {
  constructor(file: string);
  stream(req: StreamRequest): AsyncIterable<ProviderEvent>;
}
```

---

## 4. 任务分解与验收

### T14 持久化 + `--resume`（0.5d）

| # | 内容 | 验收 |
|---|---|---|
| T14.1 | `SessionStore` 写/读/列表/prune | 单测 ≥4：roundtrip、latest 选最新、坏行跳过、prune |
| T14.2 | 每轮结束 append | 单测：两轮后文件 3 行（meta + 2 turn） |
| T14.3 | `--resume` 注入 history | 手工：两句对话 → quit → resume → 它记得上一句 |

### T15 压缩（0.25d）

| # | 内容 | 验收 |
|---|---|---|
| T15.1 | `compactMessages` 阈值 + 安全边界 | 单测 ≥4：未超阈值不动、超阈值保留尾部、边界落在纯文本 user、找不到边界不压 |
| T15.2 | 接入 REPL（喂模型前压缩，落盘仍完整） | 单测/手工：`history` 完整、传给 `runAgent` 的是压缩后 |

### T16 子代理（0.5d）

| # | 内容 | 验收 |
|---|---|---|
| T16.1 | `makeTaskTool` + `--subagents` 注册 | 单测 ≥3：默认工具面无 `task`；开启后有；跑完返回 summary 且子终端被清理 |
| T16.2 | 权限复用 | 单测：子代理终端装了钩子（`attachPolicy` 被调用） |
| T16.3 | 不可递归 | 单测：子代理工具面里没有 `task` |

### T17 录制回放（0.5d）

| # | 内容 | 验收 |
|---|---|---|
| T17.1 | `RecordingProvider` 落盘 + 分隔行 | 单测：两轮录制 → 文件含 1 个 `__request` |
| T17.2 | `ReplayProvider` 按序回放 | 单测：回放事件序列与录制一致 |
| T17.3 | CLI `--record` / `--replay`（无 key 可跑） | 手工：录一段 → 断网 replay 完整重演 |
| T17.4 | 文档 `docs/harness/23-record-replay.md` 详解代码/功能/目的 | 评审可读 |

### 收口（0.75d）

4 个测试文件（≈20 条）+ 文档同步 + `typecheck` / `npm test` / `npm run term` 全绿 + 手工测试提醒。

---

## 5. 文件布局与行数预算

| 文件 | 动作 | 预算 |
|---|---|---|
| `src/harness/store.ts` | 新增 | ~110 |
| `src/harness/context.ts` | 新增 | ~70 |
| `src/harness/subagent.ts` | 新增 | ~100 |
| `src/harness/provider/recorder.ts` | 新增 | ~110 |
| `src/cli/repl.ts` | 改 | +70（resume / 压缩 / record / replay / subagents） |
| `src/index.ts` | 改 | +20（四个新参数） |
| `test/harness/{store,context,subagent,recorder}.test.ts` | 新增 | ~260 |
| `docs/harness/23-record-replay.md` | 新增 | ~150 行文档 |
| 文档同步 | 改 | 10 / 21 / INDEX / AGENTS / README |

**不新增任何依赖。**

---

## 6. 不可破坏的语义（在 M2 的 7 条之外新增）

8. **落盘的永远是完整历史**；压缩只发生在「喂给模型」的那一份。
9. **会话文件 append-only**：不重写、不删行；坏了只跳过坏行。
10. **`task` 默认不在工具面**：不加 `--subagents` 时，`/tools` 必须是 5 + MCP 数。
11. **子代理不可递归**，且用完的终端必须被回收（`killAll` 在 `finally` 里）。
12. **回放不改变工具语义**：`bash`/MCP 照旧真执行；回放只替换模型。

---

## 7. 执行顺序

```
22 文档（本文） → T14 store → T15 context → T16 subagent → T17 recorder（含 23 详解文档）→ 收口
```

T14 → T15 有依赖（压缩作用在恢复出来的历史上才有意义）；T16 / T17 相互独立。

---

## 8. 变更登记

| 日期 | 改了什么 | 谁 |
|---|---|---|
| 2026-11-03 | 立项（最小版）。定 14 条决策、契约、验收；记忆位置=工作区级（用户定） | 讨论后定稿 |
| 2026-11-03 | **T14–T17 全部落地**：store / context / subagent / recorder 四个文件 + CLI 四个开关；**17 条新单测**（237→254）；`npm run term` 仍 `detectedBy=osc`。录制→回放→恢复三条路径已真机冒烟 | 实现 |
| 2026-11-03 | **新增坑**：npm 11 不会把 `npm run dev -- --flag` 里的自定义 flag 转给脚本（只写成 `npm_config_<flag>` 环境变量）。已在 `src/index.ts` / `agent-demo.ts` 读该环境变量兜底，并把文档推荐的工作区参数改成 `--dir`（`--workspace` 是 npm 自己的配置名，会被吞） | 实现 |
| 2026-11-03 | **手工验收 9/9 通过**（`docs/testing/24`），过程中发现并修复 **2 个集成缺陷**：D1 压缩结果泄漏进落盘历史（新增 `mergeTurnDelta` + 2 条回归）、D2 `sandbox:reset` 删掉录像（`git clean` 加第二个 `-e`）。单测 254→256 | 验收+修复 |
