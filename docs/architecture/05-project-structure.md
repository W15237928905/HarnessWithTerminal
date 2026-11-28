# 05 · 项目结构：两部分及其契约

> 决策：项目按 **① Agent Harness** 与 **② 交互终端工具** 两部分组织。
> 本文定义：边界原则、目录结构、接口契约、依赖规则、独立演示方式、开发顺序、论文映射。

---

## 0. 一条边界原则（全文最重要的一句）

> **终端部分提供「机制」，Harness 部分提供「策略」。**

| | 终端（Part 2） | Harness（Part 1） |
|---|---|---|
| 回答 | 「终端现在是什么状态、谁能写、写了什么」 | 「该不该写、什么时候写、写完怎么进上下文」 |
| 例子 | 有子进程在跑 / 提示符在等输入 / 当前持有者是谁 / 屏幕第 7 行是什么 | 当前是 propose 模式所以禁止 agent 提交 / 这条命令匹配危险规则所以拦截 / 把接管事件压缩成 3 行放进下一轮 |
| 判据 | 不懂 LLM、不懂 message、不懂 token | 不懂 ANSI、不懂 ConPTY、不懂 VT |

**判据复核**：任何一行代码，如果删掉 LLM 之后还成立 → 属于 Part 2；如果删掉 PTY 之后还成立 → 属于 Part 1。两边都不成立的 → 属于 `cli/`（胶水层）。

---

## 1. 目录结构（单包，`terminal` / `harness` 平级 + `cli` 胶水）

> 下图是**实际结构**（2026-11-03），与 `AGENTS.md §6` 一致；行数为统计值（含注释与空行）。
> 与 v1.0 设想的差异：`tools` 是单文件 `tools.ts`（不是 `tools/` 目录）；`capability/` 含 4 个文件；
> 无 `detect.ts` / `messages.ts` / `prompt.ts` / `provider/openai.ts`；`terminal` 多了 `env.ts` 与 `manager.ts`。

```
src/                                                         ≈ 6,840 行
├── index.ts                 # CLI 入口：参数解析、装配（65 行）
├── config.ts                # .env 加载 / 端点 / redact()（121 行）
│
├── terminal/                       ← Part 2 · 交互终端工具（≈ 2,280 行）
│   ├── index.ts             # 公开 API（唯一的对外出口）
│   ├── session.ts           # TerminalSession 门面（单个会话；write/submit/read/run）
│   ├── manager.ts           # TerminalManager（多终端生命周期，见 08）
│   ├── pty.ts               # node-pty 封装 + shell integration 定位
│   ├── screen.ts            # @xterm/headless：字节流 → 屏幕快照
│   ├── osc.ts               # OSC 633 / 133 / 1337 增量扫描器
│   ├── state.ts             # 状态机 prompt / running / done + 两级输入检测
│   ├── floor.ts             # 控制权：持有者 / 租约 / 抢占 / 交还
│   ├── events.ts            # 事件流（带 seq + screenHash + JSONL 落盘）
│   ├── env.ts               # L0–L2 环境模型（profile / setup / fingerprint）
│   └── types.ts             # 公共类型
│
├── harness/                        ← Part 1 · Agent Harness（≈ 3,290 行）
│   ├── loop.ts              # AgentLoop + buildSystemPrompt
│   ├── tools.ts             # read / write / edit / bash / terminal（单文件）
│   ├── policy.ts            # 四档模式 + BeforeSubmit 钩子装配
│   ├── guard.ts             # 危险命令规则（deny / danger / warn + 改写建议）
│   ├── store.ts             # append-only JSONL + resume（T14）
│   ├── context.ts           # 确定性压缩（T15）
│   ├── subagent.ts          # task 子代理（T16，默认不注册）
│   ├── metrics.ts           # 离线指标（T19）
│   ├── provider/
│   │   ├── types.ts         # Message / ProviderEvent / ToolSpec
│   │   ├── anthropic.ts     # 手写 fetch + SSE
│   │   └── recorder.ts      # 录制 / 回放（T17）
│   └── capability/
│       ├── registry.ts      # 工具面唯一组装点 + 唯一裁决点（T12）
│       ├── mcp.ts           # 手写 stdio JSON-RPC client（T11）
│       ├── skill.ts         # 技能目录扫描 / frontmatter（T10）
│       └── types.ts
│
└── cli/                            ← 胶水层（≈ 1,080 行）
    ├── repl.ts              # 主循环：读行、分发、渲染、斜杠命令
    ├── input-router.ts      # chat ⇄ passthrough，字节转发
    ├── raw.ts               # raw mode 进出、SIGINT
    ├── print.ts             # 输出块、颜色、截断
    └── prompt.ts            # readline 封装（预填命令）
```

**不做 monorepo。** 单包 + 目录边界即可；将来真要拆，把 `src/terminal` 整个搬走就行
（`terminal` 不 import `harness`，由 `test/arch.test.ts` 自动检查）。

---

## 2. 接口契约（先定契约，两边各自开发）

> **v1.1 变更（已落地 T4）**：终端从「单例会话」改为「可创建/销毁的资源集合」——
> 对外契约是 **`TerminalManager`（生命周期）+ `TerminalSession`（单个会话）**。
> 理由与完整模型见 [08-terminal-model.md](08-terminal-model.md)。下面先是单会话的接口，Manager 见 §2.2。

Part 2 只对外暴露一个门面。Harness 只能看到这些（**实际签名以 `src/terminal/index.ts` / `session.ts` 为准**）：

```ts
// src/terminal/session.ts（经 index.ts 导出）

export class TerminalSession {
  readonly id: string;
  readonly shell: ResolvedShell;
  readonly events: EventLog;          // 带 seq 的事件流
  readonly floor: FloorControl;       // 控制权（T2）

  static start(shell?: ShellSpec, meta?: SessionMeta): Promise<TerminalSession>;
  dispose(): void;
  disposeAsync(): Promise<void>;      // 管理器保证顺序用

  /** 写入但**不回车**。src 决定事件归属（'agent' | 'human'）；human 写入会自动抢占 floor。 */
  write(src: Origin, text: string): void;

  /** 写入 + 回车。会先调用 BeforeSubmit 钩子；钩子可 allow / block / rewrite。 */
  submit(src: Origin, text: string): Promise<SubmitResult>;

  /** 读取并等待某个条件成立（默认 until='quiet'）。 */
  read(opts?: ReadOptions): Promise<Snapshot>;

  /** 提交并等待结果：bash 工具的唯一入口（被拦时不执行，直接返回 blocked）。 */
  run(command: string, opts?: ReadOptions): Promise<{ submit: SubmitResult; snapshot: Snapshot }>;
  submitAndRead(src: Origin, text: string, opts?: ReadOptions): Promise<{ submit: SubmitResult; snapshot: Snapshot }>;

  /** 立即取屏幕快照（默认尾部 200 行）。 */
  snapshot(tailLines?: number): Snapshot;

  keys(src: Origin, seq: string): void; // 特殊键序列（事件带来源 human/agent）
  resize(cols: number, rows: number): void;
  interrupt(src: Origin): void;       // 向子进程发 SIGINT，并记 interrupt 事件
  cursor(): { x: number; y: number }; // 接管回放后对齐光标
  status(): SessionStatus;
  on(fn: (e: SessionEvent) => void): () => void;
  onData(fn: (chunk: string) => void): () => void;   // 原始字节（接管用）
}

export interface ReadOptions {
  until?: 'quiet' | 'prompt' | 'exit' | RegExp;
  idleMs?: number;      // 多久没新数据算安静
  maxWaitMs?: number;   // 最长等待
  tailLines?: number;
  since?: number;       // 以这个时间点之后算「新输出」
}

export interface SessionStatus {
  state: 'starting' | 'prompt' | 'running' | 'done' | 'exited';
  cwd?: string;                 // OSC 633;P;Cwd / 1337
  command?: string;             // OSC 633;E 或启发式
  exitCode?: number;            // OSC 633;D
  waitingForInput: boolean;     // 进程级启发式
  detectedBy: 'osc' | 'heuristic';
  stateAgeMs: number;
}

/** 由 Harness 注入：机制在这里，策略在 Harness。 */
export type BeforeSubmit = (req: {
  src: Origin; text: string; terminalId: string; status: SessionStatus;
}) => { action: 'allow' } | { action: 'block'; reason: string } | { action: 'rewrite'; text: string }
   | Promise<{ action: 'allow' } | { action: 'block'; reason: string } | { action: 'rewrite'; text: string }>;
```

> **注意 `BeforeSubmit`**：终端侧只负责「提交前有个钩子」，**是否拦截、按什么规则拦、要不要弹给人编辑，全在 Harness**。
> 这就是「机制 vs 策略」的落地体现，也是答辩时讲分层的最好例子。

### 2.2 资源层：`TerminalManager`

```ts
class TerminalManager {
  readonly events: EventLog;                                   // 管理器事件流（__manager__）
  create(opts?: CreateOptions): Promise<TerminalSession>;      // name/cwd/shell/cols/rows/env/profile/setup
  list(): TerminalInfo[];                                      // id/name/state/command/cwd/createdAt/detectedBy/envFingerprint
  get(id: string): TerminalSession | undefined;
  default(): Promise<TerminalSession>;                         // 懒创建
  peekDefault(): TerminalSession | null;
  kill(id: string): Promise<boolean>;
  killAll(): Promise<void>;
  resizeAll(cols: number, rows: number): boolean;
  on(fn: (e: TermEvent) => void): () => void;                  // 管理器自身事件
  watch(fn: (e: TermEvent) => void): () => void;               // 管理器 + 所有会话事件合流
}
```

Harness 手里只有 Manager，**拿不到 PTY 句柄，也拿不到 pid**。这是「解耦」的可检查判据。

**Harness 侧的 5 个固定工具**（+ 可选第 6 个 `task`，见 [06](../harness/06-tool-surface.md)）是薄适配器：
`bash` 的核心只有一行 `session.run(command)`（其余是格式与错误映射）；`terminal` 的
create/list/read/keys/kill 分别映射到 Manager/Session 的公开方法（`src/harness/tools.ts`）。
**如果某个工具的实现超过 30 行，说明有逻辑漏到了错误的层**（`tools.ts` 里最长的是 `terminal` 的五个 action
与 `bash` 的 blocked 文案翻译——后者是策略文案、不是终端逻辑）。

---

## 3. 依赖规则（可自动检查）

```
cli  ──►  terminal
 │   └──►  harness
 └──►  （只能同时依赖两者，不能反向）
```

**三条铁律**：

1. `src/terminal/**` 不许 import `src/harness/**` 或 `src/cli/**`（也不许出现 LLM / message / token 概念）。
2. `src/harness/**` 不许 import `src/cli/**`；不许直接 import `node-pty` / `@xterm/*`，只经 `../terminal` 的公开 API。
3. `src/terminal/index.ts` 是唯一导出面；跨部分引用不许深入内部文件。

**实际落地**：`test/arch.test.ts` 已把 `AGENTS §5` 的不变量变成 11 条可执行断言，覆盖：
terminal 不 import harness/cli；harness 不 import cli；PTY 只在 `terminal/pty.ts` 创建；只有 `cli` 读 `process.stdin`；
无 `console.log`（`print.ts` 例外）；厂商格式隔离（`anthropic.ts` 只被 provider 目录 import）；
**工具面固定 5 个且顺序稳定**；MCP 工具只由 registry 组装；`mcp__` 前缀单一来源；capability 不碰 cli/PTY 实现。

> 答辩时直接投这条测试，比说「我做了分层」有说服力。

---

## 4. 两部分各自能独立跑（关键）

这是「真的分成两部分」还是「嘴上分成两部分」的唯一判据：**每一半都要能单独启动、单独演示。**

| 命令 | 依赖 API key | 依赖 PTY | 演示什么 |
|---|---|---|---|
| `npm run term` | ❌ | ✅ | **纯终端工具**：无模型的 6 场景演示（状态机、OSC、接管、多终端），对比启发式用 `--no-si` |
| `npm run dev -- --replay=<name>` | ❌（回放录像） | ✅ | **纯 Harness（断网）**：录制的模型事件驱动 loop，`bash`/MCP 仍真执行；先 `sandbox:reset` |
| `npm run dev` | ✅ | ✅ | 合流：真实 agent + 真实终端 |
| `npm run check` / `demo:check` | ❌ | ✅ | 交付层自检：typecheck + 266 单测 + term-demo + 5 个演示 marker |

> v1.0 设想的 `--fake-provider` 与 `npm run replay -- demo1.jsonl` **未实现**；实际断网演示用
> `--record=<name>` 录制后 `--replay=<name>` 回放（见 [23](../harness/23-record-replay.md)）。
> **工作区统一用 `--dir=<path>`**（`--workspace` 是 npm 自己的配置名，经 `npm run` 传会被吞，见 `AGENTS §10` 第 18 条）。

`npm run term` 这条**非常重要**：它在 W4 就能跑，不依赖模型、不依赖选题，可以直接作为「交互终端工具」这个交付物的独立演示，也是最好的调试入口（不用每次等模型）。

---

## 5. 模块归属与工作量（旧预算表已删除；当前基线见 [`16`](../testing/16-verification.md)）

> 行数与测试规模的旧口径（02 §2.2）已随旧计划删除，git history 可查；这里只强调**归属**：哪一块属于 Part 2 / Part 1 / 胶水。

| | 模块 | v1.0 预算 | 实际（2026-11-03） |
|---|---|---|---|
| Part 2 | pty / screen / osc / state / floor / events / session / manager / env / types | ~1,650 | **≈ 2,280 行** |
| Part 1 | loop / policy / guard / store / context / subagent / metrics / tools / provider / capability | ~4,230 | **≈ 3,290 行** |
| CLI | repl / input-router / raw / print / prompt | ~600 | **≈ 1,080 行** |
| 根文件 | `index.ts` + `config.ts` | ~240 | **≈ 190 行** |
| **合计** | | **≈ 5,650** | **≈ 6,840 行** |

> 实际占比：Part 2 约 **33%**、Part 1 约 **48%**、胶水约 **16%**（另含根文件）。
> 论文里可以画成堆叠柱状图——「我做了约 6,800 行，其中约 2,280 行是一个可独立使用的终端库」。
> 注：v1.0 曾把 `terminal` 估到 1,650 行、CLI 估到 600 行；实际因为 `manager` / `env` / `events` 与多终端支持而增加。

---

## 6. 开发顺序（双轨，尽早合流）→ 完整周计划以 02 为准

> 逐周排期、阶段验收与里程碑见 [`10-roadmap`](../handoff/10-roadmap.md)；本文只保留「双轨」这条结构原则与实际落点。

| 轨道 | 起点 | 关键点 |
|---|---|---|
| B 终端 | W1 | **`npm run term` 在 W4 就必须能跑**——它是整个项目的「可行性证明」；W4 跑不通就立刻改方案 |
| A Harness | W3 | 先用假 Provider 驱动 loop；W4 出第一个可演示物 |
| 合流 | W8 | M1 ✅（tag `m1-accepted`）；此后 M2 / M3 / M4 按 02 推进（当前 M1–M4 已验收，M5 论文进行中） |

---

## 7. 这个分法对论文的好处

章节可以直接按两部分切，**这是这个分法最大的实际收益**：

| 章 | 内容 | 对应 |
|---|---|---|
| 1 绪论 | 动机：agent 执行过程是黑箱（见 01 文档） | — |
| 2 相关技术 | harness 概念、PTY/ConPTY、VT 仿真、shell integration、现有工具对比（含 L0–L4） | 00/03 文档 |
| 3 总体设计 | 两部分划分、机制/策略边界、接口契约、依赖规则 | **本文** |
| 4 **Agent Harness 的设计与实现** | loop、provider、工具系统、上下文、会话、能力扩展 | Part 1 |
| 5 **交互终端的设计与实现** | PTY、屏幕模型、OSC 解析、状态机、输入检测、控制权 | Part 2 |
| 6 两者集成 | 四档模式、事件化、拦截、三个剧本 | cli + 集成 |
| 7 评估 | L0–L4 分级、指标、案例走查 | — |
| 8 总结与展望 | 未做的（插件、Web、沙箱） | — |

比「一个大系统硬拆成五章」清楚得多，评审也容易给「结构完整」的分。

---

## 8. 这个分法的风险（要现在防）

| 风险 | 表现 | 对策 |
|---|---|---|
| **假分家**：两边互相 import，最后是一个大泥球 | W8 才发现 `session.ts` 里塞了 prompt 模板 | W1 就写 `test/arch.test.ts`，每次提交都跑 |
| **串行开发**：先做完终端再做 harness，W8 才第一次合流 | 集成问题全堆到末期 | W4 起就有合流冒烟测试（实际在 `test/e2e/scenarios.test.ts`） |
| **契约漂移**：做着做着 `TerminalSession` 接口改了 5 次 | Part 2 反复返工 | 契约写在本文 §2，改契约要单独 commit 并同步本文 |
| **Part 2 过度设计**：把 floor 做得比产品还复杂 | W5 还在改状态机 | floor 只做 3 个状态 + 2 个事件，够用即可 |

---

## 9. v1.0 待确认（**均已拍板，保留为决策溯源**）

| # | v1.0 问题 | 结果 |
|---|---|---|
| 1 | 两部分命名：`src/terminal` + `src/harness`，还是 `packages/`？ | **采用 `src/terminal` + `src/harness`**（另加 `src/cli`），不拆 monorepo |
| 2 | 是否 W4 就发布 `npm run term` 独立演示？ | **是**：`npm run term` 无模型可跑，一直是终端层的可行性检查点 |
| 3 | 02 文档里的旧路径（`src/broker/`、`src/agent/`、`src/ui/`）需统一改名 | **已改**：02 顶部已标「路径以 05 为准」；本文件 §1 为实际目录 |

