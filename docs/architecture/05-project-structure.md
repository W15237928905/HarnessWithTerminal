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

## 1. 目录结构（单包，两个平级目录）

> 下图是**目标**结构；当前实现以 `AGENTS.md §6` 为准（`tools.ts` 单文件、`capability/` 已落地、无 `detect.ts`/`messages.ts`/`prompt.ts`/`provider/openai.ts`）。

```
src/
├── index.ts                 # CLI 入口：装配两部分、解析参数
├── config.ts                # 配置（env + json）
│
├── terminal/                       ← Part 2 · 交互终端工具（~1,650 行）
│   ├── index.ts             # 公开 API（唯一的对外出口）
│   ├── session.ts           # TerminalSession 门面（组合下面各件）
│   ├── pty.ts               # node-pty 封装：spawn/write/resize/kill
│   ├── screen.ts            # @xterm/headless：字节流 → 屏幕快照
│   ├── osc.ts               # OSC 633 / 133 增量扫描器
│   ├── state.ts             # 会话状态机：prompt / running / done
│   ├── detect.ts            # 进程级「是否在等输入」启发式
│   ├── floor.ts             # 控制权机制：持有者 / 租约 / 抢占 / 交还
│   ├── events.ts            # 终端事件流（带 seq + screenHash）
│   └── types.ts             # TerminalSession / Snapshot / TerminalEvent
│
├── harness/                        ← Part 1 · Agent Harness（~3,400 行）
│   ├── index.ts             # 公开 API
│   ├── loop.ts              # AgentLoop（async generator）
│   ├── messages.ts          # 消息模型与序列化
│   ├── context.ts           # 上下文组装 + 分层压缩
│   ├── prompt.ts            # 系统提示分节装配
│   ├── policy.ts            # 四档模式 / 工具级与命令级策略
│   ├── guard.ts             # 命令拦截规则（实现 terminal 的钩子）
│   ├── store.ts             # append-only JSONL + resume
│   ├── subagent.ts          # 子代理
│   ├── provider/
│   │   ├── types.ts
│   │   ├── openai.ts
│   │   └── recorder.ts      # 录制 / 回放
│   ├── tools/               # 工具面见 06-tool-surface.md
│   │   ├── registry.ts
│   │   ├── read.ts
│   │   ├── write.ts
│   │   ├── edit.ts
│   │   ├── bash.ts          # 唯一与终端层交互的工具
│   │   └── task.ts          # 可选，--subagents 时注册
│   └── capability/
│       ├── mcp.ts           # MCP client → Capability
│       └── skill.ts         # SKILL.md 两级加载
│
└── cli/                            ← 胶水层（~600 行）
    ├── repl.ts              # 主循环：读行、分发、渲染
    ├── input-router.ts      # chat ⇄ passthrough，字节转发
    ├── raw.ts               # raw mode 进出、SIGINT
    ├── print.ts             # 输出块、颜色、截断
    └── prompt.ts            # readline 封装（预填命令）
                     合计 ≈ 5,650 行产品代码
```

**不做 monorepo。** 单包 + 目录边界即可；将来真要拆，把 `src/terminal` 整个搬走就行。

---

## 2. 接口契约（先定契约，两边各自开发）

> **v1.1 变更**：终端从「单例会话」改为「可创建/销毁的资源集合」——
> 对外契约是 **`TerminalManager`（生命周期）+ `TerminalSession`（单个会话）**。
> 理由与完整模型见 [08-terminal-model.md](08-terminal-model.md)。下面先是单会话的接口，Manager 见 §2.2。

Part 2 只对外暴露一个门面。Harness 只能看到这些：

```ts
// src/terminal/index.ts

export interface TerminalSession {
  readonly id: string;

  start(spec: ShellSpec): Promise<void>;
  dispose(): Promise<void>;

  /** 写入但**不回车**。src 决定事件归属（'agent' | 'human'）。 */
  write(src: Origin, text: string): void;

  /** 写入 + 回车。会先调用 beforeSubmit 钩子；钩子可 block / 改写。 */
  submit(src: Origin, text: string): Promise<SubmitResult>;

  /** 读取屏幕增量 / 等待某个条件成立。 */
  read(opts: ReadOpts): Promise<Snapshot>;

  /** 立即取屏幕快照，不等待。 */
  snapshot(opts?: { lines?: number }): Snapshot;

  /** 发送特殊键序列（'\x03' / '\x1b[A' …）。 */
  keys(seq: string): void;

  resize(cols: number, rows: number): void;
  interrupt(): void;                      // 向子进程发 SIGINT
  kill(signal?: 'SIGTERM' | 'SIGKILL'): void;

  status(): SessionStatus;
  on(type: TerminalEventType, fn: (e: TerminalEvent) => void): () => void;
}

export interface SessionStatus {
  state: 'starting' | 'prompt' | 'running' | 'done' | 'exited';
  cwd?: string;
  command?: string;          // 来自 OSC 633;E 或启发式
  exitCode?: number;         // 来自 OSC 633;D
  waitingForInput: boolean;  // 进程级启发式
  detectedBy: 'osc' | 'heuristic';   // 供 UI 显示 prompt=osc / prompt=heuristic
  holder: 'human' | 'agent' | 'none';
}

export interface ReadOpts {
  until?: 'quiet' | 'prompt' | 'exit' | RegExp;
  idleMs?: number;      // 默认 400
  maxWaitMs?: number;   // 默认 30_000
  fromSeq?: number;     // 增量起点
}

/** 由 Harness 注入：机制在这里，策略在 Harness。 */
export type BeforeSubmit = (req: {
  src: Origin; text: string; status: SessionStatus;
}) => Promise<{ action: 'allow' } | { action: 'block'; reason: string }
           | { action: 'rewrite'; text: string }>;
```

> **注意 `BeforeSubmit`**：终端侧只负责「提交前有个钩子」，**是否拦截、按什么规则拦、要不要弹给人编辑，全在 Harness**。
> 这就是「机制 vs 策略」的落地体现，也是答辩时讲分层的最好例子。

### 2.2 资源层：`TerminalManager`

```ts
class TerminalManager {
  create(opts?: { name?: string; cwd?: string; shell?: string; cols?: number; rows?: number }): Promise<TerminalSession>;
  list(): TerminalInfo[];                              // id / name / state / command / cwd / createdAt
  get(id: string): TerminalSession | undefined;
  default(): TerminalSession;                          // 懒创建
  kill(id: string, signal?: 'SIGINT' | 'SIGTERM' | 'SIGKILL'): Promise<void>;
  killAll(): Promise<void>;
  on(type: 'created' | 'closed', fn: () => void): () => void;
}
```

Harness 手里只有 Manager，**拿不到 PTY 句柄，也拿不到 pid**。这是「解耦」的可检查判据。

Harness 侧的 4 个工具是**极薄的适配器**（每个 ≈ 15 行）：

| 工具 | 实现 |
|---|---|
| `term.send(text)` | `session.write('agent', text)` |
| `term.submit()` | `session.submit('agent', '')` → 走 `BeforeSubmit` |
| `term.read(opts)` | `session.read(opts)` |
| `term.snapshot()` | `session.snapshot()` |

**能把 4 个工具写成 4 行映射，就证明边界是对的。** 如果某个工具的实现超过 30 行，说明有逻辑漏到了错误的层。

---

## 3. 依赖规则（可自动检查）

```
cli  ──►  terminal
 │   └──►  harness
 └──►  （只能同时依赖两者，不能反向）
```

**三条铁律**：

1. `src/terminal/**` 不许 import `src/harness/**`（也不许出现 `openai`、`message`、`token` 这些词）。
2. `src/harness/**` 不许 import `node-pty`、`@xterm/*`；只许 import `../terminal` 的公开 API。
3. `src/terminal/index.ts` 是唯一导出面；跨部分引用不许深入内部文件。

**检查方式**（成本 20 行，放 `test/arch.test.ts`）：

```ts
// 读 src/terminal 下所有文件，断言不含 from '../harness'
// 读 src/harness 下所有文件，断言不含 node-pty / @xterm
```

这条架构测试建议在 W1 就写——它会强制你在后面 12 周里不越界。**答辩时投这条测试，比说「我做了分层」有说服力。**

---

## 4. 两部分各自能独立跑（关键）

这是「真的分成两部分」还是「嘴上分成两部分」的唯一判据：**每一半都要能单独启动、单独演示。**

| 命令 | 依赖 API key | 依赖 PTY | 演示什么 |
|---|---|---|---|
| `npm run term -- --shell pwsh` | ❌ | ✅ | **纯终端工具**：直接给你一个共享 PTY 的 REPL，可 `/take`、可看状态机、可 dump `status()` |
| `npm run dev -- --fake-provider` | ❌（假 provider） | ✅ | **纯 Harness**：用脚本化的模型响应驱动 loop，验证工具调用与上下文 |
| `npm run dev` | ✅ | ✅ | 合流：真实 agent + 真实终端 |
| `npm run replay -- demo1.jsonl` | ❌ | ✅ | 回放，答辩兜底 |

`npm run term` 这条**非常重要**：它在 W4 就能跑，不依赖模型、不依赖选题，可以直接作为「交互终端工具」这个交付物的独立演示，也是最好的调试入口（不用每次等模型）。

---

## 5. 模块归属与工作量

| | 模块 | 行数 | 归属 |
|---|---|---|---|
| Part 2 | pty / screen / osc / state / detect / floor / events / session / types | ~1,650 | 第四 ~ 六周 |
| Part 1 | loop / messages / context / prompt / policy / guard / store / subagent | ~1,500 | 五周（含 P0 与 P4） |
| Part 1 | provider（3 个文件） | ~480 | 与 P0 并行 |
| Part 1 | tools（registry + read / write / edit / bash / task） | ~720 | 分散在 P0 / P2 / P3 |
| Part 1 | capability（mcp / skill） | ~530 | 两周 |
| CLI | 5 个文件 | ~600 | 与 P2 并行 |
| **合计** | | **≈ 5,650** | |

> Part 2 占 **29%**、Part 1 占 **60%**、胶水 **11%**。
> 论文里这个比例可以画成一张堆叠柱状图——「我做了 5,650 行，其中 1,650 行是一个可独立使用的终端库」。

---

## 6. 开发顺序（双轨，尽早合流）

| 周 | 轨道 B（终端） | 轨道 A（Harness） | 合流点 |
|---|---|---|---|
| W1 | 工程骨架 + `pty.ts` + `screen.ts` + **架构测试** | — | — |
| W2 | `osc.ts` + `state.ts` | — | 终端状态机可单测 |
| W3 | `detect.ts` + `floor.ts` + `events.ts` + `session.ts` | `provider` + `loop`（假 provider） | — |
| W4 | **`npm run term` 独立 REPL 可演示** | `tools/registry` + `fs` 工具 | **第一个可演示物** |
| W5 | `guard` 钩子 + 错误处理 | `context` + `tools/term` 适配 | — |
| W6–7 | — | `cli/` 接管 + 四档模式 + 提案预填 | — |
| W8 | 稳定与 e2e | 稳定与 e2e | **M1 里程碑 ✅（tag `m1-accepted`）** |
| W9–12 | （按需修补） | `capability`（MCP / Skill）+ `store` / `context` / `subagent` / `recorder` | **M2 ✅ / M3 ✅（tag `m2-accepted` / `m3-accepted`）** |
| W13–14 | — | 指标导出 + 案例走查 + 稳定性打磨 | **M4（未开工）** |
| W15–16 | — | 论文与答辩 | M5 |

**关键安排**：轨道 B 的 `npm run term` 在 **W4** 就必须能跑。它是整个项目的「可行性证明」——如果 W4 终端跑不通，后面的 12 周都是空谈，立刻改方案。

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
| **串行开发**：先做完终端再做 harness，W8 才第一次合流 | 集成问题全堆到末期 | W4 起就有合流冒烟测试（`test/integration/smoke.test.ts`） |
| **契约漂移**：做着做着 `TerminalSession` 接口改了 5 次 | Part 2 反复返工 | 契约写在本文 §2，改契约要单独 commit 并同步本文 |
| **Part 2 过度设计**：把 floor 做得比产品还复杂 | W5 还在改状态机 | floor 只做 3 个状态 + 2 个事件，够用即可 |

---

## 9. 待确认

1. 两部分命名：`src/terminal` + `src/harness`（我建议这个），还是你想叫 `packages/`？
2. 是否要 W4 就发布 `npm run term` 这个独立演示？（我强烈建议要）
3. 目录重构后，02 文档里的路径（`src/broker/`、`src/agent/`、`src/ui/`）需要按本文改名，我下一步统一改。
